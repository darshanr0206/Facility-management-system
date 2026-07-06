/**
 * Client Portal Routes  /api/client/*
 *
 * Contract gatekeeping (spec rule #1):
 *   POST /service-requests  checks for an active contract first.
 *   If none exists, returns 403 with { error, code: "NO_ACTIVE_CONTRACT" }.
 *
 * New routes:
 *   GET  /contracts          — list this client's contracts
 *   POST /contract-requests  — submit a contract request to admin
 *   GET  /contract-requests  — view own contract requests + status
 */
const express = require('express');
const pool    = require('../db/pool');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();
router.use(authenticate, authorize('client', 'admin'));

// ── Helper: resolve client id from logged-in user ──────────────────────────
async function getClientId(userId) {
  const { rows } = await pool.query(
    `SELECT id FROM clients WHERE user_id = $1 LIMIT 1`, [userId]
  );
  if (!rows.length)
    throw Object.assign(new Error('Client profile not linked'), { status: 404 });
  return rows[0].id;
}

// ── Helper: check for an active contract ──────────────────────────────────
async function getActiveContract(clientId) {
  const { rows } = await pool.query(
    `SELECT id, start_date, end_date, service_scope, status
     FROM contracts
     WHERE client_id = $1
       AND status = 'active'
       AND CURRENT_DATE BETWEEN start_date AND end_date
     ORDER BY end_date DESC
     LIMIT 1`,
    [clientId]
  );
  return rows[0] || null;
}

// ── GET /api/client/me ─────────────────────────────────────────────────────
router.get('/me', async (req, res, next) => {
  try {
    const cid = await getClientId(req.user.id);
    const { rows } = await pool.query(
      `SELECT c.*, u.name AS manager_name, u.email AS manager_email
       FROM clients c
       LEFT JOIN users u ON u.id = c.manager_user_id
       WHERE c.id = $1`, [cid]
    );
    res.json(rows[0]);
  } catch (err) { next(err); }
});

// ── GET /api/client/overview ───────────────────────────────────────────────
router.get('/overview', async (req, res, next) => {
  try {
    const cid = await getClientId(req.user.id);

    const [requests, invoices, employees, contractRows] = await Promise.all([
      pool.query(
        `SELECT id, service_type, status, priority, requested_date, description,
                estimated_completion, submitted_by_client
         FROM service_requests WHERE client_id = $1
         ORDER BY requested_date DESC LIMIT 5`, [cid]
      ),
      pool.query(
        `SELECT id, amount, status, invoice_date, due_date, service_description
         FROM invoices WHERE client_id = $1
         ORDER BY invoice_date DESC LIMIT 5`, [cid]
      ),
      pool.query(
        `SELECT e.id, e.name, e.department, e.role, e.employee_type, e.status
         FROM employees e
         WHERE e.designated_client_id = $1 AND e.status = 'Active'`, [cid]
      ),
      pool.query(
        `SELECT id, start_date, end_date, service_scope, status,
                CASE
                  WHEN CURRENT_DATE BETWEEN start_date AND end_date THEN 'Active'
                  WHEN CURRENT_DATE > end_date                      THEN 'Expired'
                  ELSE 'Upcoming'
                END AS computed_status
         FROM contracts WHERE client_id = $1
         ORDER BY end_date DESC LIMIT 1`, [cid]
      ),
    ]);

    const { rows: stats } = await pool.query(
      `SELECT
         COUNT(*) AS total_requests,
         COUNT(*) FILTER (WHERE status IN ('Pending','Assigned','In Progress')) AS open_requests,
         COUNT(*) FILTER (WHERE status = 'Completed') AS completed_requests
       FROM service_requests WHERE client_id = $1`, [cid]
    );

    res.json({
      recentRequests:    requests.rows,
      recentInvoices:    invoices.rows,
      assignedEmployees: employees.rows,
      activeContract:    contractRows.rows[0] || null,
      stats:             stats[0],
    });
  } catch (err) { next(err); }
});

// ── GET /api/client/contracts ──────────────────────────────────────────────
router.get('/contracts', async (req, res, next) => {
  try {
    const cid = await getClientId(req.user.id);
    const { rows } = await pool.query(
      `SELECT
         c.*,
         CASE
           WHEN CURRENT_DATE BETWEEN c.start_date AND c.end_date THEN 'Active'
           WHEN CURRENT_DATE > c.end_date                        THEN 'Expired'
           ELSE 'Upcoming'
         END AS computed_status,
         COUNT(DISTINCT ct.technician_id) AS technician_count,
         COUNT(DISTINCT t.id)             AS task_count
       FROM contracts c
       LEFT JOIN contract_technicians ct ON ct.contract_id = c.id
       LEFT JOIN tasks                t  ON t.contract_id  = c.id
       WHERE c.client_id = $1
       GROUP BY c.id
       ORDER BY c.end_date DESC`,
      [cid]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// ── GET /api/client/contract-requests ─────────────────────────────────────
router.get('/contract-requests', async (req, res, next) => {
  try {
    const cid = await getClientId(req.user.id);
    const { rows } = await pool.query(
      `SELECT cr.*, u.name AS reviewed_by_name
       FROM contract_requests cr
       LEFT JOIN users u ON u.id = cr.reviewed_by
       WHERE cr.client_id = $1
       ORDER BY cr.created_at DESC`,
      [cid]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// ── POST /api/client/contract-requests ────────────────────────────────────
router.post('/contract-requests', async (req, res, next) => {
  try {
    const cid = await getClientId(req.user.id);
    const { services, message } = req.body;

    if (!services || !Array.isArray(services) || services.length === 0) {
      return res.status(400).json({ error: 'At least one service must be selected' });
    }

    // Block duplicate pending requests
    const { rows: existing } = await pool.query(
      `SELECT id FROM contract_requests WHERE client_id = $1 AND status = 'Pending' LIMIT 1`,
      [cid]
    );
    if (existing.length) {
      return res.status(409).json({
        error: 'You already have a pending contract request. Please wait for admin review.',
        code: 'DUPLICATE_CONTRACT_REQUEST',
      });
    }

    const { rows } = await pool.query(
      `INSERT INTO contract_requests (client_id, services, message)
       VALUES ($1, $2, $3) RETURNING *`,
      [cid, services, message || null]
    );
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
});

// ── GET /api/client/service-requests ──────────────────────────────────────
router.get('/service-requests', async (req, res, next) => {
  try {
    const cid = await getClientId(req.user.id);
    const { status = '' } = req.query;
    const conditions = ['sr.client_id = $1'];
    const params = [cid];
    if (status) { conditions.push(`sr.status = $2`); params.push(status); }

    // FIX [H-5]: A service request may accumulate multiple tasks (one per
    // reassignment). The previous join returned one row per task, duplicating
    // the SR. LATERAL picks only the most recently created task per SR.
    const { rows } = await pool.query(
      `SELECT sr.*,
              latest_task.id        AS task_id,
              latest_task.technician_id,
              latest_task.progress,
              latest_task.status    AS task_status,
              e.name                AS technician_name
       FROM service_requests sr
       LEFT JOIN LATERAL (
         SELECT id, technician_id, progress, status
         FROM tasks
         WHERE service_request_id = sr.id
         ORDER BY created_at DESC
         LIMIT 1
       ) latest_task ON true
       LEFT JOIN employees e ON e.id = latest_task.technician_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY sr.created_at DESC`,
      params
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// ── POST /api/client/service-requests ─────────────────────────────────────
// CONTRACT GATEKEEPING — spec rule #1
router.post('/service-requests', async (req, res, next) => {
  try {
    const cid = await getClientId(req.user.id);

    // ── Gate: active contract required ────────────────────────────────────
    const activeContract = await getActiveContract(cid);
    if (!activeContract) {
      return res.status(403).json({
        error: 'You do not have an active contract. Please request a contract before raising a service request.',
        code: 'NO_ACTIVE_CONTRACT',
      });
    }

    const { service_type, description, priority = 'Medium' } = req.body;
    if (!service_type || !description) {
      return res.status(400).json({ error: 'service_type and description are required' });
    }

    // Generate service request ID using a PostgreSQL sequence (race-condition-safe)
    const { rows: seqRow } = await pool.query(`SELECT nextval('seq_sr_id') AS n`);
    const newId = `SR-${seqRow[0].n}`;

    const { rows } = await pool.query(
      `INSERT INTO service_requests
         (id, client_id, service_type, description, priority, status, submitted_by_client)
       VALUES ($1,$2,$3,$4,$5,'Pending',TRUE) RETURNING *`,
      [newId, cid, service_type, description, priority]
    );
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
});

// ── POST /api/client/service-requests/:id/feedback ────────────────────────
router.post('/service-requests/:id/feedback', async (req, res, next) => {
  try {
    const cid = await getClientId(req.user.id);
    const { rating, feedback } = req.body;

    // FIX [CLIENT-1]: Validate rating before hitting the DB.
    // The schema has CHECK (client_rating BETWEEN 1 AND 5); without this guard
    // PostgreSQL raises a raw 23514 check_violation which surfaces as a 400
    // with a generic message. This gives a precise, user-facing error instead.
    if (rating !== undefined && rating !== null) {
      const r = parseInt(rating, 10);
      if (isNaN(r) || r < 1 || r > 5)
        return res.status(400).json({ error: 'rating must be an integer between 1 and 5' });
    }

    const { rows } = await pool.query(
      `UPDATE service_requests SET client_rating = $1, client_feedback = $2
       WHERE id = $3 AND client_id = $4 AND status = 'Completed'
       RETURNING *`,
      [rating !== undefined ? parseInt(rating, 10) : null, feedback || null, req.params.id, cid]
    );
    if (!rows.length) return res.status(404).json({ error: 'Request not found or not completed' });
    res.json(rows[0]);
  } catch (err) { next(err); }
});

// ── GET /api/client/invoices ───────────────────────────────────────────────
router.get('/invoices', async (req, res, next) => {
  try {
    const cid = await getClientId(req.user.id);
    const { rows } = await pool.query(
      `SELECT id, client_id, service_description, amount, status,
              invoice_date, due_date, paid_date, created_at, updated_at
       FROM invoices WHERE client_id = $1 ORDER BY invoice_date DESC`, [cid]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// ── GET /api/client/employees ──────────────────────────────────────────────
router.get('/employees', async (req, res, next) => {
  try {
    const cid = await getClientId(req.user.id);
    const { rows } = await pool.query(
      `SELECT id, name, department, role, employee_type, status, phone
       FROM employees WHERE designated_client_id = $1 ORDER BY name`, [cid]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

module.exports = router;
