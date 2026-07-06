/**
 * src/services/audit.js
 * Lightweight audit-log helper. Fire-and-forget — a logging failure
 * must never break the primary operation.
 *
 * Usage:
 *   const { logAudit } = require('../services/audit');
 *   await logAudit(req, 'CREATE', 'task', newTask.id, null, newTask);
 *   await logAudit(req, 'UPDATE', 'task', task.id, { status: 'Pending' }, { status: 'In Progress' });
 *   await logAudit(req, 'APPROVE', 'salary', salaryId);
 */
const pool   = require('../db/pool');
const logger = require('../logger');

/**
 * @param {import('express').Request} req
 * @param {string} action      – e.g. CREATE | UPDATE | DELETE | APPROVE | ASSIGN
 * @param {string} entityType  – e.g. task | salary | service_request
 * @param {number|string} entityId
 * @param {object|null}   before  – state before change (or null for creates)
 * @param {object|null}   after   – state after change  (or null for deletes)
 */
async function logAudit(req, action, entityType, entityId, before = null, after = null) {
  try {
    const userId    = req?.user?.id ?? null;
    const ipAddress = req?.ip ?? req?.connection?.remoteAddress ?? null;
    const changes   = (before || after) ? { before, after } : null;

    await pool.query(
      `INSERT INTO audit_logs (action, entity_type, entity_id, user_id, changes, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [action, entityType, entityId ?? null, userId, changes ? JSON.stringify(changes) : null, ipAddress]
    );
  } catch (err) {
    // Never let audit failure crash the request
    logger.warn({ err: err.message, action, entityType, entityId }, 'audit log write failed');
  }
}

module.exports = { logAudit };
