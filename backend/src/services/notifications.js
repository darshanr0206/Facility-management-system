/**
 * src/services/notifications.js
 * Fire-and-forget notification helper.
 * A notification failure must never break the primary operation.
 *
 * Usage:
 *   const { notify } = require('../services/notifications');
 *   await notify(userId, 'TASK_ASSIGNED', 'New task assigned', 'You have been assigned WO-1025', 'task', taskId);
 */
const pool   = require('../db/pool');
const logger = require('../logger');

/**
 * @param {number}      userId     – recipient user id
 * @param {string}      type       – TASK_ASSIGNED | TASK_UPDATED | SR_STATUS | SALARY_APPROVED | OFFER_LETTER
 * @param {string}      title      – short title (≤255 chars)
 * @param {string}      message    – full message body
 * @param {string|null} entityType – e.g. 'task', 'service_request', 'salary', 'offer_letter'
 * @param {number|null} entityId
 */
async function notify(userId, type, title, message, entityType = null, entityId = null) {
  if (!userId) return;
  try {
    await pool.query(
      `INSERT INTO notifications (user_id, type, title, message, entity_type, entity_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [userId, type, title, message, entityType, entityId ?? null]
    );
  } catch (err) {
    logger.warn({ err: err.message, userId, type }, 'notification write failed');
  }
}

module.exports = { notify };
