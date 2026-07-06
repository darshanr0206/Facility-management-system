"use strict";
const express = require("express");
const { body } = require("express-validator");
const pool = require("../db/pool");
const { authenticate, authorize } = require("../middleware/auth");
const { validate, AppError, asyncHandler } = require("../middleware/error");

const router = express.Router();
router.use(authenticate);

// ─── GET /api/employees ───────────────────────────────────────────────────
router.get("/", asyncHandler(async (req, res) => {
  const { search = "", department = "", status = "", page = 1, limit = 50 } = req.query;
  const parsedPage  = Math.max(1, parseInt(page)  || 1);
  const parsedLimit = Math.min(200, Math.max(1, parseInt(limit) || 50));
  const offset      = (parsedPage - 1) * parsedLimit;

  const conditions = [], params = [];
  let p = 1;

  if (search)     { conditions.push(`(LOWER(e.name) LIKE $${p} OR LOWER(e.id) LIKE $${p})`); params.push(`%${search.toLowerCase()}%`); p++; }
  if (department) { conditions.push(`e.department = $${p}`); params.push(department); p++; }
  if (status)     { conditions.push(`e.status = $${p}`);     params.push(status);     p++; }

  conditions.push("e.deleted_at IS NULL");
  const where = `WHERE ${conditions.join(" AND ")}`;

  const { rows } = await pool.query(
    `SELECT e.*, COUNT(*) OVER() AS total_count
     FROM employees e ${where}
     ORDER BY e.id
     LIMIT $${p} OFFSET $${p + 1}`,
    [...params, parsedLimit, offset]
  );

  const total = rows.length > 0 ? parseInt(rows[0].total_count) : 0;
  res.json({ success: true, data: rows || [], total, page: parsedPage, limit: parsedLimit });
}));

// ─── GET /api/employees/stats ─────────────────────────────────────────────
router.get("/stats", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE status = 'Active')   AS active,
      COUNT(*) FILTER (WHERE status = 'Inactive') AS inactive,
      COUNT(*) FILTER (WHERE status = 'On Leave') AS on_leave,
      COUNT(DISTINCT department)                  AS departments
    FROM employees
    WHERE deleted_at IS NULL
  `);
  res.json({ success: true, data: rows[0] || { total: 0, active: 0, inactive: 0, on_leave: 0, departments: 0 } });
}));

// ─── GET /api/employees/:id ───────────────────────────────────────────────
router.get("/:id", asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Employee ID required", 400);
  const { rows } = await pool.query(
    `SELECT id, name, email, phone, department, role, joined_date, status,
            employee_type, designated_client_id, manager_user_id,
            contract_start, contract_end, created_at, updated_at
     FROM employees WHERE id = $1 AND deleted_at IS NULL`,
    [req.params.id]
  );
  if (!rows.length) throw new AppError("Employee not found", 404);
  res.json({ success: true, data: rows[0] });
}));

// ─── POST /api/employees ──────────────────────────────────────────────────
router.post(
  "/",
  authorize("admin", "hr"),
  [
    body("id").notEmpty().withMessage("Employee ID required"),
    body("name").notEmpty().withMessage("Name required"),
    body("department").notEmpty().withMessage("Department required"),
    body("role").notEmpty().withMessage("Role required"),
  ],
  validate,
  asyncHandler(async (req, res) => {
    const { id, name, email, phone, department, role, joined_date, status = "Active" } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO employees (id, name, email, phone, department, role, joined_date, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [id, name, email || null, phone || null, department, role, joined_date || null, status]
    );
    res.status(201).json({ success: true, data: rows[0], message: "Employee created" });
  })
);

// ─── PUT /api/employees/:id ───────────────────────────────────────────────
router.put("/:id", authorize("admin", "hr"), asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Employee ID required", 400);
  const { name, email, phone, department, role, joined_date, status } = req.body;
  const { rows } = await pool.query(
    `UPDATE employees SET
       name        = COALESCE($1, name),
       email       = COALESCE($2, email),
       phone       = COALESCE($3, phone),
       department  = COALESCE($4, department),
       role        = COALESCE($5, role),
       joined_date = COALESCE($6, joined_date),
       status      = COALESCE($7, status),
       updated_at  = NOW()
     WHERE id = $8 RETURNING *`,
    [name, email, phone, department, role, joined_date, status, req.params.id]
  );
  if (!rows.length) throw new AppError("Employee not found", 404);
  res.json({ success: true, data: rows[0], message: "Employee updated" });
}));

// ─── DELETE /api/employees/:id ────────────────────────────────────────────
router.delete("/:id", authorize("admin"), asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Employee ID required", 400);
  const { rowCount } = await pool.query(
    "UPDATE employees SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL",
    [req.params.id]
  );
  if (!rowCount) throw new AppError("Employee not found", 404);
  res.json({ success: true, data: null, message: "Employee deleted" });
}));

module.exports = router;
