"use strict";
const express = require("express");
const { body } = require("express-validator");
const pool = require("../db/pool");
const { authenticate, authorize } = require("../middleware/auth");
const { validate, AppError, asyncHandler } = require("../middleware/error");

const router = express.Router();
router.use(authenticate);

// ─── GET /api/attendance ──────────────────────────────────────────────────────
router.get("/", asyncHandler(async (req, res) => {
  const { date, department = "", search = "", page = 1, limit = 50 } = req.query;
  const parsedPage  = Math.max(1, parseInt(page)  || 1);
  const parsedLimit = Math.min(200, Math.max(1, parseInt(limit) || 50));
  const offset      = (parsedPage - 1) * parsedLimit;

  const conditions = [], params = [];
  let p = 1;

  if (date)       { conditions.push(`a.date = $${p}`);            params.push(date);                         p++; }
  if (department) { conditions.push(`e.department = $${p}`);      params.push(department);                   p++; }
  if (search)     { conditions.push(`LOWER(e.name) LIKE $${p}`);  params.push(`%${search.toLowerCase()}%`);  p++; }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  const { rows } = await pool.query(
    `SELECT
       a.id, a.employee_id, a.date, a.status, a.notes,
       COALESCE(a.total_minutes, 0) AS total_minutes,
       e.name AS employee_name,
       e.department,
       (SELECT MIN(s.check_in) FROM attendance_sessions s WHERE s.attendance_id = a.id)::TIME AS check_in,
       (SELECT MAX(s.check_out) FROM attendance_sessions s WHERE s.attendance_id = a.id)::TIME AS check_out,
       COUNT(*) OVER() AS total_count
     FROM attendance a
     JOIN employees e ON e.id = a.employee_id
     ${where}
     ORDER BY a.date DESC, e.name
     LIMIT $${p} OFFSET $${p + 1}`,
    [...params, parsedLimit, offset]
  );

  const total = rows.length > 0 ? parseInt(rows[0].total_count) : 0;
  res.json({ success: true, data: rows || [], total, page: parsedPage, limit: parsedLimit });
}));

// ─── GET /api/attendance/stats ────────────────────────────────────────────────
router.get("/stats", asyncHandler(async (req, res) => {
  const { date } = req.query;
  const filter = date ? "WHERE a.date = $1" : "";
  const params = date ? [date] : [];

  const { rows } = await pool.query(`
    SELECT
      COUNT(*) AS total_marked,
      COUNT(*) FILTER (WHERE a.status = 'Present')  AS present,
      COUNT(*) FILTER (WHERE a.status = 'Absent')   AS absent,
      COUNT(*) FILTER (WHERE a.status = 'On Leave') AS on_leave,
      COUNT(*) FILTER (WHERE a.status = 'Late')     AS late,
      (SELECT COUNT(*) FROM employees WHERE status = 'Active') AS total_employees
    FROM attendance a ${filter}
  `, params);

  const empty = { total_marked: 0, present: 0, absent: 0, on_leave: 0, late: 0, total_employees: 0 };
  res.json({ success: true, data: rows[0] || empty });
}));

// ─── GET /api/attendance/monthly-summary ──────────────────────────────────────
router.get("/monthly-summary", asyncHandler(async (req, res) => {
  const { month, department = "", search = "" } = req.query;
  if (!month) throw new AppError("month parameter required (YYYY-MM)", 400);

  const conditions = [];
  const params = [`${month}-01`];
  let p = 2;

  if (department) { conditions.push(`e.department = $${p}`); params.push(department); p++; }
  if (search)     { conditions.push(`LOWER(e.name) LIKE $${p}`); params.push(`%${search.toLowerCase()}%`); p++; }

  const extraWhere = conditions.length ? `AND ${conditions.join(" AND ")}` : "";

  const { rows } = await pool.query(
    `SELECT
       e.id AS employee_id,
       e.name AS employee_name,
       e.department,
       COUNT(a.id) AS total_marked,
       COUNT(a.id) FILTER (WHERE a.status IN ('Present','Late')) AS present_days,
       COUNT(a.id) FILTER (WHERE a.status = 'Absent')   AS absent_days,
       COUNT(a.id) FILTER (WHERE a.status = 'On Leave') AS leave_days,
       COUNT(a.id) FILTER (WHERE a.status = 'Late')     AS late_days,
       COALESCE(SUM(a.total_minutes), 0) AS total_minutes
     FROM employees e
     LEFT JOIN attendance a
       ON a.employee_id = e.id
       AND DATE_TRUNC('month', a.date) = DATE_TRUNC('month', $1::date)
     WHERE e.status = 'Active' ${extraWhere}
     GROUP BY e.id, e.name, e.department
     ORDER BY e.name`,
    params
  );

  const { rows: wdRows } = await pool.query(
    `SELECT COUNT(*) AS working_days
     FROM generate_series(
       DATE_TRUNC('month', $1::date),
       DATE_TRUNC('month', $1::date) + INTERVAL '1 month' - INTERVAL '1 day',
       '1 day'::interval
     ) d(day)
     WHERE EXTRACT(DOW FROM d.day) NOT IN (0,6)`,
    [`${month}-01`]
  );

  res.json({
    success: true,
    data: {
      month,
      working_days: parseInt((wdRows[0] || {}).working_days || 0),
      employees: rows || [],
    },
  });
}));

// ─── GET /api/attendance/sessions ─────────────────────────────────────────────
router.get("/sessions", asyncHandler(async (req, res) => {
  const { employee_id, date } = req.query;
  if (!employee_id || !date) throw new AppError("employee_id and date required", 400);

  const { rows } = await pool.query(
    `SELECT s.id, s.check_in, s.check_in_lat, s.check_in_lng,
            s.check_out, s.check_out_lat, s.check_out_lng
     FROM attendance_sessions s
     JOIN attendance a ON a.id = s.attendance_id
     WHERE a.employee_id = $1 AND a.date = $2
     ORDER BY s.check_in ASC`,
    [employee_id, date]
  );
  res.json({ success: true, data: rows || [] });
}));

// ─── POST /api/attendance ─────────────────────────────────────────────────────
router.post(
  "/",
  authorize("admin", "hr", "manager"),
  [
    body("employee_id").notEmpty().withMessage("Employee ID required"),
    body("date").isDate().withMessage("Valid date required"),
    body("status").isIn(["Present", "Absent", "On Leave", "Late"]).withMessage("Invalid status"),
  ],
  validate,
  asyncHandler(async (req, res) => {
    const { employee_id, date, check_in, check_out, status, notes } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO attendance (employee_id, date, check_in, check_out, status, notes)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (employee_id, date) DO UPDATE SET
         check_in  = EXCLUDED.check_in,
         check_out = EXCLUDED.check_out,
         status    = EXCLUDED.status,
         notes     = EXCLUDED.notes
       RETURNING *`,
      [employee_id, date, check_in || null, check_out || null, status, notes || null]
    );
    res.status(201).json({ success: true, data: rows[0], message: "Attendance saved" });
  })
);

// ─── GET /api/attendance/live ─────────────────────────────────────────────────
// MUST come before /:id to prevent "live" being captured as a dynamic segment.
router.get("/live", authorize("admin", "manager", "hr"), asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT
       s.id AS session_id, s.employee_id,
       s.check_in AS checked_in_at,
       s.gate_name, s.gate_id,
       e.name AS employee_name, e.department,
       COALESCE(c.name, 'Unassigned') AS designated_client,
       EXTRACT(EPOCH FROM (NOW() - s.check_in))::INT / 60 AS duration_so_far_minutes
     FROM attendance_sessions s
     JOIN attendance a   ON a.id  = s.attendance_id
     JOIN employees e    ON e.id  = s.employee_id
     LEFT JOIN clients c ON c.id  = e.designated_client_id
     WHERE s.check_out IS NULL
       AND s.check_in IS NOT NULL
       AND s.orphan_checkout IS NOT TRUE
     ORDER BY s.check_in ASC`
  );
  res.json({ success: true, data: { count: rows.length, employees_on_site: rows || [] } });
}));

// ─── GET /api/attendance/live/:client_id ──────────────────────────────────────
router.get("/live/:client_id", authorize("admin", "manager"), asyncHandler(async (req, res) => {
  const { client_id } = req.params;
  if (!client_id) throw new AppError("client_id required", 400);
  const { rows } = await pool.query(
    `SELECT
       s.id AS session_id, s.employee_id,
       s.check_in AS checked_in_at,
       s.gate_name, s.gate_id,
       e.name AS employee_name, e.department,
       EXTRACT(EPOCH FROM (NOW() - s.check_in))::INT / 60 AS duration_so_far_minutes
     FROM attendance_sessions s
     JOIN attendance a ON a.id  = s.attendance_id
     JOIN employees e  ON e.id  = s.employee_id
     WHERE s.check_out IS NULL
       AND s.check_in IS NOT NULL
       AND s.orphan_checkout IS NOT TRUE
       AND e.designated_client_id = $1
     ORDER BY s.check_in ASC`,
    [client_id]
  );
  res.json({ success: true, data: { client_id, count: rows.length, employees_on_site: rows || [] } });
}));

// ─── PUT /api/attendance/:id ──────────────────────────────────────────────────
// Kept after all specific routes so /:id does not shadow /live, /live/:client_id, etc.
router.put("/:id", authorize("admin", "hr", "manager"), asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Attendance ID required", 400);
  const { check_in, check_out, status, notes } = req.body;
  const { rows } = await pool.query(
    `UPDATE attendance SET
       check_in  = COALESCE($1, check_in),
       check_out = COALESCE($2, check_out),
       status    = COALESCE($3, status),
       notes     = COALESCE($4, notes)
     WHERE id = $5 RETURNING *`,
    [check_in, check_out, status, notes, req.params.id]
  );
  if (!rows.length) throw new AppError("Attendance record not found", 404);
  res.json({ success: true, data: rows[0], message: "Attendance updated" });
}));

// ─── PATCH /api/attendance/sessions/:id/close ─────────────────────────────────
router.patch("/sessions/:id/close", authorize("admin", "manager"), asyncHandler(async (req, res) => {
  const client = await pool.connect();
  try {
    const { id } = req.params;
    const { check_out } = req.body;

    const closeTs = check_out ? new Date(check_out) : new Date();
    if (isNaN(closeTs.getTime())) throw new AppError("check_out must be a valid ISO-8601 timestamp", 400);

    await client.query("BEGIN");

    const { rows } = await client.query(
      `UPDATE attendance_sessions
       SET check_out = $1
       WHERE id = $2 AND check_out IS NULL
       RETURNING id, attendance_id`,
      [closeTs.toISOString(), id]
    );

    if (!rows.length) {
      await client.query("ROLLBACK");
      throw new AppError("Session not found or already closed", 404);
    }

    await client.query(
      `UPDATE attendance SET
         total_minutes = (
           SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (check_out - check_in)) / 60)::INTEGER, 0)
           FROM attendance_sessions
           WHERE attendance_id = $1
             AND check_in  IS NOT NULL
             AND check_out IS NOT NULL
         )
       WHERE id = $1`,
      [rows[0].attendance_id]
    );

    await client.query("COMMIT");
    res.json({ success: true, data: { session_id: id, check_out: closeTs.toISOString() }, message: "Session closed" });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}));

module.exports = router;
