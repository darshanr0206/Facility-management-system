"use strict";
const express = require("express");
const { body } = require("express-validator");
const pool = require("../db/pool");
const { authenticate, authorize } = require("../middleware/auth");
const { validate, AppError, asyncHandler } = require("../middleware/error");

const router = express.Router();
router.use(authenticate);

// ─── GET /api/clients ─────────────────────────────────────────────────────
router.get("/", asyncHandler(async (req, res) => {
  const { search = "", status = "", page = 1, limit = 50 } = req.query;
  const parsedPage  = Math.max(1, parseInt(page)  || 1);
  const parsedLimit = Math.min(200, Math.max(1, parseInt(limit) || 50));
  const offset = (parsedPage - 1) * parsedLimit;

  const conditions = [], params = [];
  let p = 1;

  if (search) {
    conditions.push(`(LOWER(name) LIKE $${p} OR LOWER(contact_person) LIKE $${p})`);
    params.push(`%${search.toLowerCase()}%`); p++;
  }
  if (status) { conditions.push(`status = $${p}`); params.push(status); p++; }

  conditions.push("deleted_at IS NULL");
  const where = `WHERE ${conditions.join(" AND ")}`;

  const { rows } = await pool.query(
    `SELECT id, name, contact_person, email, phone, location, contract_type,
            services, contract_start, contract_end, status,
            site_address, building_type, total_units,
            shift_start_time, shift_end_time, site_timezone,
            manager_user_id, created_at, updated_at,
            COUNT(*) OVER() AS total_count
     FROM clients ${where}
     ORDER BY name
     LIMIT $${p} OFFSET $${p + 1}`,
    [...params, parsedLimit, offset]
  );

  const total = rows.length > 0 ? parseInt(rows[0].total_count) : 0;
  res.json({ success: true, data: rows || [], total, page: parsedPage, limit: parsedLimit });
}));

// ─── GET /api/clients/stats ───────────────────────────────────────────────
router.get("/stats", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE status = 'Active')   AS active,
      COUNT(*) FILTER (WHERE status = 'Inactive') AS inactive,
      COUNT(*) FILTER (WHERE status = 'Pending')  AS pending
    FROM clients WHERE deleted_at IS NULL
  `);
  res.json({ success: true, data: rows[0] || { total: 0, active: 0, inactive: 0, pending: 0 } });
}));

// ─── GET /api/clients/:id ─────────────────────────────────────────────────
router.get("/:id", asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Client ID required", 400);
  const { rows } = await pool.query(
    `SELECT id, name, contact_person, email, phone, location, contract_type,
            services, contract_start, contract_end, status,
            site_address, building_type, total_units,
            shift_start_time, shift_end_time, site_timezone,
            manager_user_id, created_at, updated_at
     FROM clients WHERE id = $1 AND deleted_at IS NULL`,
    [req.params.id]
  );
  if (!rows.length) throw new AppError("Client not found", 404);
  res.json({ success: true, data: rows[0] });
}));

// ─── POST /api/clients ────────────────────────────────────────────────────
router.post(
  "/",
  authorize("admin", "manager"),
  [
    body("id").notEmpty().withMessage("Client ID required"),
    body("name").notEmpty().withMessage("Client name required"),
  ],
  validate,
  asyncHandler(async (req, res) => {
    const { id, name, contact_person, email, phone, location, services, contract_start, contract_end, status = "Active" } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO clients (id, name, contact_person, email, phone, location, services, contract_start, contract_end, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [id, name, contact_person || null, email || null, phone || null, location || null,
       services || [], contract_start || null, contract_end || null, status]
    );
    res.status(201).json({ success: true, data: rows[0], message: "Client created" });
  })
);

// ─── PUT /api/clients/:id ─────────────────────────────────────────────────
router.put("/:id", authorize("admin", "manager"), asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Client ID required", 400);
  const { name, contact_person, email, phone, location, services, contract_start, contract_end, status } = req.body;
  const { rows } = await pool.query(
    `UPDATE clients SET
       name           = COALESCE($1, name),
       contact_person = COALESCE($2, contact_person),
       email          = COALESCE($3, email),
       phone          = COALESCE($4, phone),
       location       = COALESCE($5, location),
       services       = COALESCE($6, services),
       contract_start = COALESCE($7, contract_start),
       contract_end   = COALESCE($8, contract_end),
       status         = COALESCE($9, status),
       updated_at     = NOW()
     WHERE id = $10 RETURNING *`,
    [name, contact_person, email, phone, location, services, contract_start, contract_end, status, req.params.id]
  );
  if (!rows.length) throw new AppError("Client not found", 404);
  res.json({ success: true, data: rows[0], message: "Client updated" });
}));

// ─── DELETE /api/clients/:id ──────────────────────────────────────────────
router.delete("/:id", authorize("admin"), asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Client ID required", 400);
  const { rowCount } = await pool.query(
    "UPDATE clients SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL",
    [req.params.id]
  );
  if (!rowCount) throw new AppError("Client not found", 404);
  res.json({ success: true, data: null, message: "Client deleted" });
}));

module.exports = router;
