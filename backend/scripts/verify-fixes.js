#!/usr/bin/env node
/**
 * FaciliPro — Post-Migration Verification Script
 * ================================================
 * Run this AFTER deploying migrations 001 and 002 to confirm every fix
 * is correctly in place. Connects to the DB using the same pool config.
 *
 * Usage:
 *   node scripts/verify-fixes.js
 *
 * Exit codes:
 *   0  — all checks passed
 *   1  — one or more checks failed (details printed to stderr)
 */

'use strict';
require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  host:     process.env.DB_HOST     || 'localhost',
  port:     parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME     || 'facilipro',
  user:     process.env.DB_USER     || 'postgres',
  password: process.env.DB_PASSWORD,
});

let passed = 0;
let failed = 0;

async function check(label, fn) {
  try {
    const result = await fn(pool);
    if (result === true || result === undefined) {
      console.log(`  ✅  ${label}`);
      passed++;
    } else {
      console.error(`  ❌  ${label}: ${result}`);
      failed++;
    }
  } catch (err) {
    console.error(`  ❌  ${label}: ${err.message}`);
    failed++;
  }
}

async function main() {
  console.log('\n🔍  FaciliPro Fix Verification\n');

  // ── SCHEMA CHECKS ────────────────────────────────────────────────────────

  await check('[C-1] attendance.updated_at column exists', async (db) => {
    const { rows } = await db.query(`
      SELECT 1 FROM information_schema.columns
      WHERE table_name = 'attendance' AND column_name = 'updated_at'
    `);
    return rows.length > 0 ? true : 'attendance.updated_at is MISSING';
  });

  await check('[C-1] set_updated_at trigger wired on attendance', async (db) => {
    const { rows } = await db.query(`
      SELECT 1 FROM information_schema.triggers
      WHERE trigger_name = 'set_updated_at'
        AND event_object_table = 'attendance'
    `);
    return rows.length > 0 ? true : 'trigger set_updated_at on attendance is MISSING';
  });

  await check('[C-3] biometric_credentials table is gone', async (db) => {
    const { rows } = await db.query(`
      SELECT 1 FROM information_schema.tables
      WHERE table_name = 'biometric_credentials'
    `);
    return rows.length === 0 ? true : 'biometric_credentials table still EXISTS — drop it';
  });

  await check('[C-4] set_updated_at trigger on app_settings', async (db) => {
    const { rows } = await db.query(`
      SELECT 1 FROM information_schema.triggers
      WHERE trigger_name = 'set_updated_at'
        AND event_object_table = 'app_settings'
    `);
    return rows.length > 0 ? true : 'trigger set_updated_at on app_settings is MISSING';
  });

  await check('[C-5] set_updated_at trigger on contract_requests', async (db) => {
    const { rows } = await db.query(`
      SELECT 1 FROM information_schema.triggers
      WHERE trigger_name = 'set_updated_at'
        AND event_object_table = 'contract_requests'
    `);
    return rows.length > 0 ? true : 'trigger set_updated_at on contract_requests is MISSING';
  });

  await check('[H-8] set_updated_at trigger on contracts', async (db) => {
    const { rows } = await db.query(`
      SELECT 1 FROM information_schema.triggers
      WHERE trigger_name = 'set_updated_at'
        AND event_object_table = 'contracts'
    `);
    return rows.length > 0 ? true : 'trigger set_updated_at on contracts is MISSING';
  });

  // ── TRIGGER FUNCTION SANITY ───────────────────────────────────────────────

  await check('[C-1] attendance UPDATE does not crash trigger', async (db) => {
    // Updating attendance.notes should fire the trigger which sets updated_at.
    // If the column is missing the trigger crashes with "record new has no field updated_at".
    const { rows: emp } = await db.query(
      `SELECT id FROM employees WHERE deleted_at IS NULL LIMIT 1`
    );
    if (!emp.length) return true; // no employees seeded — skip

    // Upsert a test attendance row
    const today = new Date().toISOString().split('T')[0];
    const { rows: att } = await db.query(`
      INSERT INTO attendance (employee_id, date, status)
      VALUES ($1, $2, 'Present')
      ON CONFLICT (employee_id, date) DO UPDATE SET status = attendance.status
      RETURNING id
    `, [emp[0].id, today]);

    const attId = att[0].id;
    const before = new Date();

    // Trigger the UPDATE — this is the exact operation that was crashing
    await db.query(
      `UPDATE attendance SET notes = 'verify-trigger-test' WHERE id = $1`,
      [attId]
    );

    const { rows: updated } = await db.query(
      `SELECT updated_at FROM attendance WHERE id = $1`,
      [attId]
    );
    const after = new Date(updated[0].updated_at);

    // Clean up test note
    await db.query(`UPDATE attendance SET notes = NULL WHERE id = $1 AND notes = 'verify-trigger-test'`, [attId]);

    return after >= before
      ? true
      : `updated_at (${after.toISOString()}) was not updated by trigger (before: ${before.toISOString()})`;
  });

  // ── QUERY SANITY — GROUP BY FIX ──────────────────────────────────────────

  await check('[C-2] contracts GROUP BY query executes without error', async (db) => {
    // This was the query that crashed with DISTINCT + aggregate.
    // If no employees exist, the WHERE clause returns 0 rows — that's fine.
    // We just need it to not throw an error.
    const { rows: emp } = await db.query(
      `SELECT id FROM employees WHERE deleted_at IS NULL LIMIT 1`
    );
    const empId = emp[0]?.id || 'EMP-001'; // fallback ID returns 0 rows, not error

    await db.query(`
      SELECT
        con.id, con.client_id, con.start_date, con.end_date,
        con.service_scope, con.sla_terms, con.status,
        cl.name  AS client_name,
        cl.site_address,
        CASE
          WHEN CURRENT_DATE BETWEEN con.start_date AND con.end_date THEN 'Active'
          WHEN CURRENT_DATE > con.end_date                          THEN 'Expired'
          WHEN CURRENT_DATE < con.start_date                        THEN 'Upcoming'
          ELSE con.status
        END AS computed_status,
        COUNT(DISTINCT t.id) FILTER (WHERE t.technician_id = $1) AS my_task_count,
        COUNT(DISTINCT t.id)                                       AS total_task_count
      FROM contracts con
      JOIN clients cl ON cl.id = con.client_id
      LEFT JOIN tasks t ON t.contract_id = con.id
      WHERE con.id IN (SELECT contract_id FROM contract_technicians WHERE technician_id = $1)
         OR cl.id = (SELECT designated_client_id FROM employees WHERE id = $1)
      GROUP BY
        con.id, con.client_id, con.start_date, con.end_date,
        con.service_scope, con.sla_terms, con.status,
        cl.name, cl.site_address
      ORDER BY con.end_date DESC
    `, [empId]);

    return true; // if we got here, no PG error
  });

  // ── INDEX CHECKS ─────────────────────────────────────────────────────────

  const indexes = [
    ['idx_attendance_emp_date_desc', 'attendance'],
    ['idx_tasks_active',             'tasks'],
    ['idx_sr_active',                'service_requests'],
    ['idx_notifications_user_unread','notifications'],
    ['idx_revoked_tokens_expires',   'revoked_tokens'],
    ['idx_employees_manager',        'employees'],
    ['idx_ct_technician_contract',   'contract_technicians'],
  ];

  for (const [idxName, tableName] of indexes) {
    await check(`[IDX] index ${idxName} on ${tableName}`, async (db) => {
      const { rows } = await db.query(`
        SELECT 1 FROM pg_indexes
        WHERE tablename = $1 AND indexname = $2
      `, [tableName, idxName]);
      return rows.length > 0 ? true : `index ${idxName} is MISSING — run migration 002`;
    });
  }

  // ── ROUTE LOGIC CHECKS ───────────────────────────────────────────────────

  await check('[H-4] SR list LATERAL query executes without error', async (db) => {
    await db.query(`
      SELECT sr.id, COALESCE(c.name, '') AS client_name,
             latest_task.technician_id,
             COALESCE(e.name, 'Unassigned') AS technician_name
      FROM service_requests sr
      LEFT JOIN clients c ON c.id = sr.client_id
      LEFT JOIN LATERAL (
        SELECT technician_id FROM tasks
        WHERE service_request_id = sr.id
        ORDER BY created_at DESC LIMIT 1
      ) latest_task ON true
      LEFT JOIN employees e ON e.id = latest_task.technician_id
      WHERE sr.deleted_at IS NULL
      ORDER BY sr.requested_date DESC
      LIMIT 1
    `);
    return true;
  });

  await check('[ENV] JWT_SECRET is set and not the default placeholder', async () => {
    const secret = process.env.JWT_SECRET || '';
    if (!secret) return 'JWT_SECRET is not set';
    if (secret === 'your_super_secret_jwt_key_change_in_production')
      return 'JWT_SECRET is still the default placeholder — rotate it NOW';
    if (secret.length < 32) return `JWT_SECRET is too short (${secret.length} chars, need ≥ 32)`;
    return true;
  });

  await check('[ENV] MYGATE_WEBHOOK_SECRET is set', async () => {
    const secret = process.env.MYGATE_WEBHOOK_SECRET || '';
    if (!secret || secret === 'your_hmac_secret_here')
      return 'MYGATE_WEBHOOK_SECRET is not configured';
    return true;
  });

  // ── SUMMARY ──────────────────────────────────────────────────────────────

  console.log(`\n${'─'.repeat(50)}`);
  console.log(`  ${passed} passed   ${failed} failed`);
  console.log(`${'─'.repeat(50)}\n`);

  if (failed > 0) {
    console.error(`❌  ${failed} check(s) failed. Review the output above and re-run migrations.\n`);
    process.exit(1);
  } else {
    console.log(`✅  All checks passed. FaciliPro is ready for production.\n`);
    process.exit(0);
  }
}

main()
  .catch((err) => {
    console.error('Fatal error in verification script:', err.message);
    process.exit(1);
  })
  .finally(() => pool.end());
