"use strict";
const express = require("express");
const { body } = require("express-validator");
const pool = require("../db/pool");
const { authenticate, authorize } = require("../middleware/auth");
const { validate, AppError, asyncHandler } = require("../middleware/error");
const { logAudit } = require("../services/audit");

const router = express.Router();
router.use(authenticate);

// ─── GET /api/salary ──────────────────────────────────────────────────────
router.get("/", asyncHandler(async (req, res) => {
  const { month = "", department = "", search = "", status = "", page = 1, limit = 50 } = req.query;
  const parsedPage  = Math.max(1, parseInt(page)  || 1);
  const parsedLimit = Math.min(200, Math.max(1, parseInt(limit) || 50));
  const offset      = (parsedPage - 1) * parsedLimit;

  const conditions = [], params = [];
  let p = 1;

  if (month)      { conditions.push(`s.month = $${p}`);           params.push(month);                        p++; }
  if (department) { conditions.push(`e.department = $${p}`);      params.push(department);                   p++; }
  if (search)     { conditions.push(`LOWER(e.name) LIKE $${p}`);  params.push(`%${search.toLowerCase()}%`);  p++; }
  if (status)     { conditions.push(`s.status = $${p}`);          params.push(status);                       p++; }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  const { rows } = await pool.query(
    `SELECT s.*, e.name AS employee_name, e.department,
            e.role AS employee_role, COUNT(*) OVER() AS total_count
     FROM salary s
     JOIN employees e ON e.id = s.employee_id
     ${where}
     ORDER BY e.department, e.name
     LIMIT $${p} OFFSET $${p + 1}`,
    [...params, parsedLimit, offset]
  );

  const total = rows.length > 0 ? parseInt(rows[0].total_count) : 0;
  res.json({ success: true, data: rows || [], total, page: parsedPage, limit: parsedLimit });
}));

// ─── GET /api/salary/stats ────────────────────────────────────────────────
router.get("/stats", asyncHandler(async (req, res) => {
  const { month } = req.query;
  const filter = month ? "WHERE s.month = $1" : "";
  const params = month ? [month] : [];

  const { rows } = await pool.query(`
    SELECT
      COALESCE(SUM(s.net), 0) AS total_payroll,
      COUNT(*) AS total_employees,
      COUNT(*) FILTER (WHERE s.status = 'Paid')    AS paid_count,
      COUNT(*) FILTER (WHERE s.status = 'Pending') AS pending_count,
      COALESCE(SUM(s.net) FILTER (WHERE s.status = 'Paid'), 0) AS paid_amount
    FROM salary s ${filter}
  `, params);

  const empty = { total_payroll: 0, total_employees: 0, paid_count: 0, pending_count: 0, paid_amount: 0 };
  res.json({ success: true, data: rows[0] || empty });
}));

// ─── GET /api/salary/:employeeId/:month ───────────────────────────────────
router.get("/:employeeId/:month", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT s.*, e.name AS employee_name, e.department, e.role AS employee_role
     FROM salary s
     JOIN employees e ON e.id = s.employee_id
     WHERE s.employee_id = $1 AND s.month = $2`,
    [req.params.employeeId, decodeURIComponent(req.params.month)]
  );
  if (!rows.length) throw new AppError("Salary record not found", 404);
  res.json({ success: true, data: rows[0] });
}));

// ─── POST /api/salary ─────────────────────────────────────────────────────
router.post(
  "/",
  authorize("admin", "accounts", "hr"),
  [
    body("employee_id").notEmpty().withMessage("Employee ID required"),
    body("month").notEmpty().withMessage("Month required"),
    body("basic").isFloat({ min: 0 }).withMessage("Basic salary required"),
  ],
  validate,
  asyncHandler(async (req, res) => {
    const { employee_id, month, basic, allowances = 0, overtime = 0, deductions = 0, pay_date, status = "Pending" } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO salary (employee_id, month, basic, allowances, overtime, deductions, pay_date, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (employee_id, month) DO UPDATE SET
         basic      = EXCLUDED.basic,
         allowances = EXCLUDED.allowances,
         overtime   = EXCLUDED.overtime,
         deductions = EXCLUDED.deductions,
         pay_date   = EXCLUDED.pay_date,
         status     = EXCLUDED.status
       RETURNING *`,
      [employee_id, month, basic, allowances, overtime, deductions, pay_date || null, status]
    );
    res.status(201).json({ success: true, data: rows[0], message: "Salary record saved" });
  })
);

// ─── PUT /api/salary/:id ──────────────────────────────────────────────────
router.put("/:id", authorize("admin", "accounts", "hr"), asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Salary ID required", 400);
  const { basic, allowances, overtime, deductions, pay_date, status } = req.body;

  // Enforcement: salary cannot be marked Paid without prior manager approval.
  if (status === "Paid") {
    const { rows: check } = await pool.query(
      "SELECT manager_approved FROM salary WHERE id = $1",
      [req.params.id]
    );
    if (!check.length) throw new AppError("Salary record not found", 404);
    if (!check[0].manager_approved)
      throw new AppError(
        "Cannot mark salary as Paid: manager approval is required first.",
        403
      );
  }

  const { rows } = await pool.query(
    `UPDATE salary SET
       basic      = COALESCE($1, basic),
       allowances = COALESCE($2, allowances),
       overtime   = COALESCE($3, overtime),
       deductions = COALESCE($4, deductions),
       pay_date   = COALESCE($5, pay_date),
       status     = COALESCE($6, status)
     WHERE id = $7 RETURNING *`,
    [basic, allowances, overtime, deductions, pay_date, status, req.params.id]
  );
  if (!rows.length) throw new AppError("Salary record not found", 404);
  res.json({ success: true, data: rows[0], message: "Salary updated" });
}));

// ─── PATCH /api/salary/:id/mark-paid ─────────────────────────────────────
router.patch("/:id/mark-paid", authorize("admin", "accounts"), asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Salary ID required", 400);

  // Enforcement: only allow payment if the record exists AND manager has approved.
  // First confirm the record exists at all so we can give a precise error.
  const { rows: check } = await pool.query(
    "SELECT id, manager_approved FROM salary WHERE id = $1",
    [req.params.id]
  );
  if (!check.length) throw new AppError("Salary record not found", 404);
  if (!check[0].manager_approved)
    throw new AppError(
      "Cannot mark salary as Paid: manager approval is required first.",
      403
    );

  const { rows } = await pool.query(
    `UPDATE salary SET status = 'Paid', pay_date = CURRENT_DATE
     WHERE id = $1 RETURNING *`,
    [req.params.id]
  );
  if (!rows.length) throw new AppError("Salary record not found", 404);
  await logAudit(req, "MARK_PAID", "salary", rows[0].id, null, rows[0]);
  res.json({ success: true, data: rows[0], message: "Marked as paid" });
}));

module.exports = router;
