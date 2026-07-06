/**
 * Manager Portal Routes  /api/manager/*
 * Manager sees only their assigned clients & employees.
 */
const express = require("express");
const pool = require("../db/pool");
const { logAudit } = require("../services/audit");
const { notify }   = require("../services/notifications");
const { authenticate, authorize } = require("../middleware/auth");
const contractsService = require("../services/contracts.service");

// ── Helpers ────────────────────────────────────────────────────────────────
// Pick the least-loaded technician from a list (mirrors tasks.js logic)
async function pickTechnician(technicians) {
  if (!technicians?.length) return null;
  if (technicians.length === 1) return technicians[0].id;
  const ids = technicians.map((t) => t.id);
  const { rows } = await pool.query(
    `SELECT technician_id, COUNT(*) AS active_tasks
     FROM tasks
     WHERE technician_id = ANY($1) AND status NOT IN ('Completed')
     GROUP BY technician_id`,
    [ids]
  );
  const countMap = {};
  rows.forEach((r) => { countMap[r.technician_id] = parseInt(r.active_tasks, 10); });
  return [...ids].sort((a, b) => (countMap[a] || 0) - (countMap[b] || 0))[0];
}

const router = express.Router();
router.use(authenticate, authorize("manager", "admin"));

// ── GET /api/manager/overview ──────────────────────────────────────────────
router.get("/overview", async (req, res, next) => {
  try {
    const mid = req.user.id;
    const { rows: clients } = await pool.query(
      `SELECT c.id, c.name, c.building_type, c.status, c.total_units
       FROM clients c
       JOIN manager_client_assignments a ON a.client_id = c.id
       WHERE a.manager_user_id = $1`, [mid]
    );
    const clientIds = clients.map(c => c.id);
    if (!clientIds.length) return res.json({ clients: [], employees: [], pendingAttendance: 0, pendingSalaries: 0 });

    const { rows: employees } = await pool.query(
      `SELECT e.id, e.name, e.department, e.role, e.status, e.employee_type,
              e.designated_client_id, c.name AS client_name
       FROM employees e
       LEFT JOIN clients c ON c.id = e.designated_client_id
       WHERE e.manager_user_id = $1`, [mid]
    );

    const { rows: attStats } = await pool.query(
      `SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE validated_by IS NULL) AS unvalidated
       FROM attendance
       WHERE employee_id = ANY($1::varchar[]) AND date = CURRENT_DATE`,
      [employees.map(e => e.id)]
    );

    const { rows: salaryStats } = await pool.query(
      `SELECT COUNT(*) AS pending FROM salary
       WHERE employee_id = ANY($1::varchar[]) AND status = 'Pending' AND manager_approved = FALSE`,
      [employees.map(e => e.id)]
    );

    const { rows: reqs } = await pool.query(
      `SELECT id, service_type, status, priority, requested_date, client_id
       FROM service_requests WHERE client_id = ANY($1::varchar[])
         AND deleted_at IS NULL
       ORDER BY requested_date DESC LIMIT 10`,
      [clientIds]
    );

    res.json({
      clients, employees,
      pendingAttendance: parseInt(attStats[0]?.unvalidated || 0),
      pendingSalaries: parseInt(salaryStats[0]?.pending || 0),
      recentRequests: reqs,
    });
  } catch (err) { next(err); }
});

// ── GET /api/manager/employees ─────────────────────────────────────────────
router.get("/employees", async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT e.*, c.name AS client_name
       FROM employees e
       LEFT JOIN clients c ON c.id = e.designated_client_id
       WHERE e.manager_user_id = $1
       ORDER BY e.name`, [req.user.id]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// ── GET /api/manager/attendance?date= ─────────────────────────────────────
// Returns one row per session (not per day) so manager can validate each session.
router.get("/attendance", async (req, res, next) => {
  try {
    const mid = req.user.id;
    const date = req.query.date || new Date().toISOString().split("T")[0];

    const { rows: empRows } = await pool.query(
      `SELECT id FROM employees WHERE manager_user_id = $1`, [mid]
    );
    if (!empRows.length) return res.json([]);

    const ids = empRows.map(e => e.id);
    const { rows } = await pool.query(
      `SELECT
         s.id AS session_id,
         s.attendance_id,
         TO_CHAR(s.date, 'YYYY-MM-DD') AS date,
         s.check_in,
         s.check_out,
         s.source,
         s.validated_by IS NOT NULL AS is_validated,
         uv.name AS validated_by_name,
         EXTRACT(EPOCH FROM (COALESCE(s.check_out, NOW()) - s.check_in)) / 60 AS duration_minutes,
         a.status,
         a.total_minutes,
         e.id AS employee_id,
         e.name AS employee_name,
         e.department,
         e.employee_type
       FROM attendance_sessions s
       JOIN attendance a ON a.id = s.attendance_id
       JOIN employees e ON e.id = s.employee_id
       LEFT JOIN users uv ON uv.id = s.validated_by
       WHERE s.employee_id = ANY($1::varchar[])
         AND s.date = $2::date
         AND s.check_in IS NOT NULL
       ORDER BY e.name, s.check_in`,
      [ids, date]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// ── POST /api/manager/attendance/session/:id/validate ─────────────────────
// Validates a single attendance session by session ID.
router.post("/attendance/session/:id/validate", async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `UPDATE attendance_sessions s
       SET validated_by = $1, validated_at = NOW()
       FROM employees e
       WHERE s.id = $2
         AND s.employee_id = e.id
         AND e.manager_user_id = $3
       RETURNING s.*`,
      [req.user.id, req.params.id, req.user.id]
    );
    if (!rows.length)
      return res.status(404).json({ error: "Session not found or not in your scope" });
    res.json(rows[0]);
  } catch (err) { next(err); }
});

// ── GET /api/manager/salary?month= ────────────────────────────────────────
const REQUIRED_HOURS = 160; // configurable: minimum hours for payroll eligibility

/**
 * Normalizes month input to the DB format "April 2026".
 * Accepts:
 *   "2026-04"     → "April 2026"   (frontend <input type="month"> format)
 *   "April 2026"  → "April 2026"   (already correct)
 * Returns null for anything else.
 */
function normalizeMonth(input) {
  if (!input) return null;
  // Case 1: ISO-style "YYYY-MM"
  if (/^\d{4}-\d{2}$/.test(input)) {
    const d = new Date(input + "-01");
    return d.toLocaleString("en-US", { month: "long", year: "numeric" });
  }
  // Case 2: already "Month YYYY"
  if (/^[A-Za-z]+ \d{4}$/.test(input)) {
    return input;
  }
  return null;
}

router.get("/salary", async (req, res, next) => {
  try {
    const rawMonth = req.query.month || new Date().toISOString().slice(0, 7);
    const normalizedMonth = normalizeMonth(rawMonth);

    console.log("Month received:", rawMonth);
    console.log("Normalized month:", normalizedMonth);

    if (!normalizedMonth) {
      return res.status(400).json({ error: "Invalid month format. Use YYYY-MM or 'Month YYYY'." });
    }

    // Build a YYYY-MM date string so we can use it in DATE_TRUNC for attendance filtering.
    // new Date("April 2026") parses reliably in Node.js.
    const parsedDate    = new Date(normalizedMonth);
    const attMonthStart = `${parsedDate.getFullYear()}-${String(parsedDate.getMonth() + 1).padStart(2, "0")}-01`;

    // Single query — employees is the base so every employee always appears.
    // LEFT JOIN salary   → null columns when no salary record exists for the month.
    // LEFT JOIN attendance + GROUP BY → aggregated minutes; 0 when no attendance.
    // LEFT JOIN users    → approved_by_name, null when not yet approved.
    const { rows } = await pool.query(
      `SELECT
         e.id          AS employee_id,
         e.name        AS employee_name,
         e.department,
         s.id,
         s.month,
         s.basic,
         s.allowances,
         s.overtime,
         s.deductions,
         s.net,
         s.status,
         s.manager_approved,
         s.manager_approved_by,
         u.name        AS approved_by_name,
         COALESCE(SUM(a.total_minutes), 0) AS total_minutes
       FROM employees e
       LEFT JOIN salary s
         ON s.employee_id = e.id
         AND s.month = $2
       LEFT JOIN attendance a
         ON a.employee_id = e.id
         AND DATE_TRUNC('month', a.date) = DATE_TRUNC('month', $3::date)
       LEFT JOIN users u
         ON u.id = s.manager_approved_by
       WHERE e.manager_user_id = $1
       GROUP BY
         e.id, e.name, e.department,
         s.id, s.month, s.basic, s.allowances, s.overtime, s.deductions,
         s.net, s.status, s.manager_approved, s.manager_approved_by,
         u.name
       ORDER BY e.name`,
      [req.user.id, normalizedMonth, attMonthStart]
    );

    console.log("Rows returned:", rows.length);

    // Compute payroll eligibility fields. All values are null-safe.
    const enriched = rows.map(r => {
      const totalMinutes   = Number(r.total_minutes) || 0;
      const hours          = totalMinutes / 60;
      const hours_worked   = Number(hours.toFixed(1));
      const eligible       = hours >= REQUIRED_HOURS;
      const overtime_hours = Number(Math.max(0, hours - REQUIRED_HOURS).toFixed(1));
      const has_salary     = r.id != null; // salary record exists for this month

      return {
        ...r,
        // Salary fallbacks when no record exists
        id:               r.id          ?? null,
        month:            r.month       ?? normalizedMonth,
        basic:            r.basic       != null ? Number(r.basic)       : 0,
        allowances:       r.allowances  != null ? Number(r.allowances)  : 0,
        overtime:         r.overtime    != null ? Number(r.overtime)    : 0,
        deductions:       r.deductions  != null ? Number(r.deductions)  : 0,
        net:              r.net         != null ? Number(r.net)         : 0,
        status:           r.status      ?? "Not Generated",
        manager_approved: r.manager_approved ?? false,
        approved_by_name: r.approved_by_name ?? null,
        // Computed fields
        hours_worked,
        eligible,
        overtime_hours,
        has_salary,
      };
    });

    res.json(enriched);
  } catch (err) { next(err); }
});

// ── POST /api/manager/salary/:id/approve ──────────────────────────────────
router.post("/salary/:id/approve", async (req, res, next) => {
  try {
    const { notes } = req.body;
    // Security: only approve salary for employees assigned to this manager.
    const { rows } = await pool.query(
      `UPDATE salary s
       SET manager_approved = TRUE,
           manager_approved_by = $1,
           manager_approved_at = NOW(),
           manager_notes = $2
       FROM employees e
       WHERE s.id = $3
         AND s.employee_id = e.id
         AND e.manager_user_id = $1
       RETURNING s.*`,
      [req.user.id, notes || null, req.params.id]
    );
    if (!rows.length)
      return res.status(404).json({ error: "Salary record not found or not in your scope" });
    await logAudit(req, "APPROVE", "salary", rows[0].id, null, rows[0]);
    // Notify the employee whose salary was approved
    const { rows: empUser } = await pool.query(
      "SELECT u.id FROM employees e JOIN users u ON u.id = e.user_id WHERE e.id = $1 LIMIT 1",
      [rows[0].employee_id]
    );
    if (empUser.length) {
      await notify(
        empUser[0].id, "SALARY_APPROVED",
        "Salary approved",
        `Your salary record for ${rows[0].month} has been approved by your manager.`,
        "salary", rows[0].id
      );
    }
    res.json(rows[0]);
  } catch (err) { next(err); }
});

// ── GET /api/manager/service-requests ─────────────────────────────────────
router.get("/service-requests", async (req, res, next) => {
  try {
    const { rows: clients } = await pool.query(
      `SELECT client_id FROM manager_client_assignments WHERE manager_user_id = $1`, [req.user.id]
    );
    if (!clients.length) return res.json([]);
    const ids = clients.map(c => c.client_id);

    const { rows } = await pool.query(
      `SELECT sr.*, c.name AS client_name
       FROM service_requests sr
       JOIN clients c ON c.id = sr.client_id
       WHERE sr.client_id = ANY($1::varchar[])
         AND sr.deleted_at IS NULL
       ORDER BY sr.created_at DESC LIMIT 50`,
      [ids]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// ── GET /api/manager/clients ───────────────────────────────────────────────
router.get("/clients", async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT c.*, a.is_primary
       FROM clients c
       JOIN manager_client_assignments a ON a.client_id = c.id
       WHERE a.manager_user_id = $1
       ORDER BY c.name`,
      [req.user.id]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// ── GET /api/manager/tasks ─────────────────────────────────────────────────
// Tasks for all clients managed by this manager
router.get("/tasks", async (req, res, next) => {
  try {
    const { status = "", limit = 100 } = req.query;
    const parsedLimit = Math.min(500, Math.max(1, parseInt(limit) || 100));

    const { rows: clientRows } = await pool.query(
      `SELECT client_id FROM manager_client_assignments WHERE manager_user_id = $1`,
      [req.user.id]
    );
    if (!clientRows.length) return res.json([]);

    const clientIds = clientRows.map(c => c.client_id);
    const conditions = ["t.client_id = ANY($1::varchar[])"];
    const params = [clientIds];
    let p = 2;

    if (status) { conditions.push(`t.status = $${p}`); params.push(status); p++; }

    const { rows } = await pool.query(
      `SELECT
         t.*,
         c.name  AS client_name,
         e.name  AS technician_name,
         e.department AS technician_department
       FROM tasks t
       LEFT JOIN clients   c ON c.id = t.client_id
       LEFT JOIN employees e ON e.id = t.technician_id
       WHERE ${conditions.join(" AND ")}
         AND t.deleted_at IS NULL
       ORDER BY
         CASE t.status
           WHEN 'In Progress' THEN 1
           WHEN 'Assigned'    THEN 2
           WHEN 'Pending'     THEN 3
           ELSE 4
         END,
         t.created_at DESC
       LIMIT $${p}`,
      [...params, parsedLimit]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// ── POST /api/manager/tasks ────────────────────────────────────────────────
// Create a new task and optionally assign a technician immediately.
// contract_id links the task to a contract; technician is auto-assigned
// from contract roster (lowest workload) if not explicitly supplied.
router.post("/tasks", async (req, res, next) => {
  try {
    const {
      client_id, service_type, technician_id = null,
      contract_id = null,
      start_date = null, completion_date = null,
      notes = null,
    } = req.body;

    if (!client_id)    return res.status(400).json({ error: "client_id is required" });
    if (!service_type) return res.status(400).json({ error: "service_type is required" });

    // Verify this client belongs to this manager
    const { rows: clientCheck } = await pool.query(
      `SELECT 1 FROM manager_client_assignments
       WHERE manager_user_id = $1 AND client_id = $2`,
      [req.user.id, client_id]
    );
    if (!clientCheck.length)
      return res.status(403).json({ error: "You are not assigned to this client" });

    // Validate contract_id if supplied — must belong to the same client
    if (contract_id) {
      const { rowCount } = await pool.query(
        `SELECT 1 FROM contracts WHERE id = $1 AND client_id = $2`,
        [contract_id, client_id]
      );
      if (!rowCount)
        return res.status(400).json({ error: `Contract '${contract_id}' does not exist or does not belong to this client` });
    }

    // Determine source
    const source = contract_id ? "contract" : "manual";

    // Auto-assign technician from contract roster if not supplied
    let resolvedTechId = technician_id || null;
    if (source === "contract" && contract_id && !resolvedTechId) {
      const technicians = await contractsService.getTechnicians(contract_id);
      if (!technicians.length)
        return res.status(422).json({
          error: `Contract '${contract_id}' has no assigned technicians. Add technicians to the contract or supply a technician_id manually.`,
        });
      resolvedTechId = await pickTechnician(technicians);
    }

    // Generate task ID using a PostgreSQL sequence (race-condition-safe)
    const { rows: seqRow } = await pool.query(`SELECT nextval('seq_task_id') AS n`);
    const newId = `WO-${seqRow[0].n}`;

    const status = resolvedTechId ? "Assigned" : "Pending";
    const actor  = req.user?.id?.toString() || null;

    const { rows } = await pool.query(
      `INSERT INTO tasks
         (id, client_id, contract_id, service_type, technician_id, start_date,
          completion_date, notes, status, source, assigned_by, updated_by, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,NOW())
       RETURNING *`,
      [newId, client_id, contract_id, service_type, resolvedTechId, start_date,
       completion_date, notes, status, source, actor]
    );

    // Fetch with joins for response
    const { rows: full } = await pool.query(
      `SELECT t.*, c.name AS client_name, e.name AS technician_name,
              con.id AS contract_ref
       FROM tasks t
       LEFT JOIN clients   c   ON c.id   = t.client_id
       LEFT JOIN employees e   ON e.id   = t.technician_id
       LEFT JOIN contracts con ON con.id = t.contract_id
       WHERE t.id = $1`,
      [newId]
    );
    res.status(201).json(full[0]);
  } catch (err) { next(err); }
});

// ── PATCH /api/manager/tasks/:id/assign ───────────────────────────────────
// Assign (or reassign) a technician to a task
router.patch("/tasks/:id/assign", async (req, res, next) => {
  try {
    const { technician_id } = req.body;
    if (!technician_id)
      return res.status(400).json({ error: "technician_id is required" });

    // Verify the task belongs to one of this manager's clients
    const { rows: clientRows } = await pool.query(
      `SELECT client_id FROM manager_client_assignments WHERE manager_user_id = $1`,
      [req.user.id]
    );
    const clientIds = clientRows.map(c => c.client_id);

    const { rows: taskCheck } = await pool.query(
      `SELECT id, status FROM tasks WHERE id = $1 AND client_id = ANY($2::varchar[]) AND deleted_at IS NULL`,
      [req.params.id, clientIds]
    );
    if (!taskCheck.length)
      return res.status(404).json({ error: "Task not found or not in your scope" });

    const currentStatus = taskCheck[0].status;
    // Move Pending → Assigned; leave In Progress / Completed unchanged
    const newStatus = currentStatus === "Pending" ? "Assigned" : currentStatus;

    const { rows } = await pool.query(
      `UPDATE tasks SET
         technician_id = $1,
         status        = $2,
         assigned_by   = $3,
         updated_at    = NOW()
       WHERE id = $4
       RETURNING *`,
      [technician_id, newStatus, req.user.id.toString(), req.params.id]
    );

    const { rows: full } = await pool.query(
      `SELECT t.*, c.name AS client_name, e.name AS technician_name,
              e.department AS technician_department
       FROM tasks t
       LEFT JOIN clients   c ON c.id = t.client_id
       LEFT JOIN employees e ON e.id = t.technician_id
       WHERE t.id = $1`,
      [req.params.id]
    );
    res.json(full[0]);
  } catch (err) { next(err); }
});

// ── GET /api/manager/contracts ─────────────────────────────────────────────
// Active contracts for the manager's assigned clients (used by task creation)
router.get("/contracts", async (req, res, next) => {
  try {
    const { client_id } = req.query;

    // Verify the requested client belongs to this manager (if filtering)
    if (client_id) {
      const { rowCount } = await pool.query(
        `SELECT 1 FROM manager_client_assignments WHERE manager_user_id = $1 AND client_id = $2`,
        [req.user.id, client_id]
      );
      if (!rowCount)
        return res.status(403).json({ error: "You are not assigned to this client" });
    }

    const { rows: clientRows } = await pool.query(
      `SELECT client_id FROM manager_client_assignments WHERE manager_user_id = $1`,
      [req.user.id]
    );
    if (!clientRows.length) return res.json([]);

    const clientIds = client_id ? [client_id] : clientRows.map(c => c.client_id);

    const { rows } = await pool.query(
      `SELECT c.id, c.client_id, cl.name AS client_name,
              c.start_date, c.end_date, c.service_scope, c.status,
              CASE
                WHEN NOW()::DATE BETWEEN c.start_date AND c.end_date THEN 'Active'
                WHEN NOW()::DATE < c.start_date THEN 'Upcoming'
                ELSE 'Expired'
              END AS computed_status
       FROM contracts c
       JOIN clients cl ON cl.id = c.client_id
       WHERE c.client_id = ANY($1::varchar[])
         AND c.status = 'active'
       ORDER BY cl.name, c.end_date DESC`,
      [clientIds]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

module.exports = router;
