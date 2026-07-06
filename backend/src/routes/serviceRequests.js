"use strict";
const express = require("express");
const { body, query } = require("express-validator");
const pool = require("../db/pool");
const { authenticate, authorize } = require("../middleware/auth");
const { validate, AppError, asyncHandler } = require("../middleware/error");
const { notify } = require("../services/notifications");

const router = express.Router();
router.use(authenticate);

router.get("/", [
  query("page").optional().isInt({ min: 1 }).toInt(),
  query("limit").optional().isInt({ min: 1, max: 200 }).toInt(),
], validate, asyncHandler(async (req, res) => {
  const { search = "", service_type = "", status = "", priority = "" } = req.query;
  const page   = Math.max(1, parseInt(req.query.page)  || 1);
  const limit  = Math.min(200, Math.max(1, parseInt(req.query.limit) || 50));
  const offset = (page - 1) * limit;

  const conditions = ["sr.deleted_at IS NULL"], params = [];
  let p = 1;
  if (search)       { conditions.push(`(LOWER(sr.id) LIKE $${p} OR LOWER(c.name) LIKE $${p})`); params.push(`%${search.toLowerCase()}%`); p++; }
  if (service_type) { conditions.push(`sr.service_type = $${p}`); params.push(service_type); p++; }
  if (status)       { conditions.push(`sr.status = $${p}`);       params.push(status);       p++; }
  if (priority)     { conditions.push(`sr.priority = $${p}`);     params.push(priority);     p++; }
  const where = `WHERE ${conditions.join(" AND ")}`;

  // FIX [H-4]: A service request can have multiple tasks (one per technician
  // re-assignment). The previous LEFT JOIN tasks returned one row per task,
  // inflating the result set and the COUNT(*) OVER() total.
  // Fix: use LATERAL to select only the most recently created task per SR.
  const { rows } = await pool.query(
    `SELECT sr.*, COALESCE(c.name, '') AS client_name,
            latest_task.technician_id,
            COALESCE(e.name, 'Unassigned') AS technician_name,
            COUNT(*) OVER() AS total_count
     FROM service_requests sr
     LEFT JOIN clients c ON c.id = sr.client_id
     LEFT JOIN LATERAL (
       SELECT technician_id
       FROM tasks
       WHERE service_request_id = sr.id
       ORDER BY created_at DESC
       LIMIT 1
     ) latest_task ON true
     LEFT JOIN employees e ON e.id = latest_task.technician_id
     ${where}
     ORDER BY sr.requested_date DESC
     LIMIT $${p} OFFSET $${p + 1}`,
    [...params, limit, offset]
  );
  const total = rows.length > 0 ? parseInt(rows[0].total_count) : 0;
  res.json({ success: true, data: rows || [], total, page, limit, pages: Math.ceil(total / limit) });
}));

router.get("/stats", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE status='Pending')     AS pending,
      COUNT(*) FILTER (WHERE status='Assigned')    AS assigned,
      COUNT(*) FILTER (WHERE status='In Progress') AS in_progress,
      COUNT(*) FILTER (WHERE status='Completed')   AS completed
    FROM service_requests
    WHERE deleted_at IS NULL
  `);
  res.json({ success: true, data: rows[0] || { total: 0, pending: 0, assigned: 0, in_progress: 0, completed: 0 } });
}));

router.get("/:id", asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Service request ID required", 400);
  const { rows } = await pool.query(
    `SELECT sr.*, COALESCE(c.name, '') AS client_name
     FROM service_requests sr
     LEFT JOIN clients c ON c.id = sr.client_id
     WHERE sr.id = $1 AND sr.deleted_at IS NULL`,
    [req.params.id]
  );
  if (!rows.length) throw new AppError("Service request not found", 404);
  res.json({ success: true, data: rows[0] });
}));

router.post("/", authorize("admin", "manager"), [
  body("id").notEmpty().withMessage("ID required"),
  body("client_id").notEmpty().withMessage("Client ID required"),
  body("service_type").notEmpty().withMessage("Service type required"),
], validate, asyncHandler(async (req, res) => {
  const { id, client_id, service_type, description, priority = "Medium", status = "Pending" } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO service_requests (id, client_id, service_type, description, priority, status)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [id, client_id, service_type, description || null, priority, status]
  );
  res.status(201).json({ success: true, data: rows[0], message: "Service request created" });
}));

router.put("/:id", authorize("admin", "manager"), asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Service request ID required", 400);
  const { service_type, description, priority, status, outcome } = req.body;
  const { rows } = await pool.query(
    `UPDATE service_requests SET
       service_type = COALESCE($1, service_type),
       description  = COALESCE($2, description),
       priority     = COALESCE($3, priority),
       status       = COALESCE($4, status),
       outcome      = COALESCE($5, outcome)
     WHERE id = $6 RETURNING *`,
    [service_type, description, priority, status, outcome || null, req.params.id]
  );
  if (!rows.length) throw new AppError("Service request not found", 404);
  // Notify the client's user account when status changes
  if (status && rows[0].client_id) {
    const { rows: clientUser } = await pool.query(
      "SELECT user_id FROM clients WHERE id = $1 LIMIT 1", [rows[0].client_id]
    );
    if (clientUser.length && clientUser[0].user_id) {
      await notify(
        clientUser[0].user_id, "SR_STATUS",
        "Service request status updated",
        `Your service request ${rows[0].id} status is now: ${rows[0].status}`,
        "service_request", rows[0].id
      );
    }
  }
  res.json({ success: true, data: rows[0], message: "Service request updated" });
}));

router.delete("/:id", authorize("admin"), asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Service request ID required", 400);
  const { rowCount } = await pool.query(
    "UPDATE service_requests SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL",
    [req.params.id]
  );
  if (!rowCount) throw new AppError("Service request not found", 404);
  res.json({ success: true, data: null, message: "Deleted" });
}));

module.exports = router;
