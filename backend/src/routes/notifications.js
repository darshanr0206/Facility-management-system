/**
 * notifications.js — /api/notifications
 * Each authenticated user can read and dismiss their own notifications.
 * Admins can also query notifications for any user.
 */
"use strict";
const express = require("express");
const pool    = require("../db/pool");
const { authenticate, authorize } = require("../middleware/auth");
const { AppError, asyncHandler }  = require("../middleware/error");

const router = express.Router();
router.use(authenticate);

// ── GET /api/notifications ───────────────────────────────────────────────────
// Returns the current user's notifications (newest first).
// Query params: unread_only=true, limit (default 50, max 200), page (default 1)
router.get("/", asyncHandler(async (req, res) => {
  const { unread_only, page = 1, limit = 50 } = req.query;
  const parsedPage  = Math.max(1, parseInt(page)  || 1);
  const parsedLimit = Math.min(200, Math.max(1, parseInt(limit) || 50));
  const offset      = (parsedPage - 1) * parsedLimit;

  const conditions = ["user_id = $1"];
  const params     = [req.user.id];
  let p = 2;

  if (unread_only === "true") {
    conditions.push(`is_read = FALSE`);
  }

  const where = `WHERE ${conditions.join(" AND ")}`;

  const { rows } = await pool.query(
    `SELECT id, type, title, message, entity_type, entity_id, is_read, created_at,
            COUNT(*) OVER() AS total_count
     FROM notifications
     ${where}
     ORDER BY created_at DESC
     LIMIT $${p} OFFSET $${p + 1}`,
    [...params, parsedLimit, offset]
  );

  const total  = rows.length > 0 ? parseInt(rows[0].total_count) : 0;
  const unread = await pool.query(
    "SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = $1 AND is_read = FALSE",
    [req.user.id]
  );

  res.json({
    success: true,
    data:    rows,
    total,
    unread_count: parseInt(unread.rows[0].cnt),
    page:    parsedPage,
    limit:   parsedLimit,
  });
}));

// ── PATCH /api/notifications/read-all ───────────────────────────────────────
// FIX [NOTIF-1]: /read-all MUST be registered BEFORE /:id/read.
// Express matches routes in registration order. If /:id/read comes first,
// PATCH /read-all is matched with id="read-all", the DB lookup finds nothing,
// and the endpoint silently returns 404 instead of marking all as read.
router.patch("/read-all", asyncHandler(async (req, res) => {
  const { rowCount } = await pool.query(
    "UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND is_read = FALSE",
    [req.user.id]
  );
  res.json({ success: true, message: `${rowCount} notification(s) marked as read` });
}));

// ── PATCH /api/notifications/:id/read ───────────────────────────────────────
// Mark a single notification as read. Users can only mark their own.
router.patch("/:id/read", asyncHandler(async (req, res) => {
  const { rowCount } = await pool.query(
    "UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2",
    [req.params.id, req.user.id]
  );
  if (!rowCount) throw new AppError("Notification not found", 404);
  res.json({ success: true, message: "Notification marked as read" });
}));

// ── DELETE /api/notifications/:id ───────────────────────────────────────────
// Users can delete their own notifications.
router.delete("/:id", asyncHandler(async (req, res) => {
  const { rowCount } = await pool.query(
    "DELETE FROM notifications WHERE id = $1 AND user_id = $2",
    [req.params.id, req.user.id]
  );
  if (!rowCount) throw new AppError("Notification not found", 404);
  res.json({ success: true, message: "Notification deleted" });
}));

module.exports = router;
