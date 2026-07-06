"use strict";
/**
 * tasks.js — /api/tasks  (backward alias: /api/work-orders)
 *
 * DB table: tasks  (renamed from work_orders via migration 004)
 * Behaviour:
 *   - Full pagination  (page / limit query params, total in response)
 *   - source-badge     (contract | service_request | manual)
 *   - Strict one-step status flow enforced in both application + DB trigger
 *   - Workload-based auto-assign from contract_technicians
 *   - Blocks contract-tasks when contract has no technicians (and no manual tech given)
 *   - Audit fields:  assigned_by, updated_by, updated_at
 *   - FK validation:  contract_id, service_request_id
 *   - Single-source enforcement: cannot have both contract_id + service_request_id
 */
const express = require("express");
const { body, query } = require("express-validator");
const pool = require("../db/pool");
const { authenticate, authorize } = require("../middleware/auth");
const { validate, AppError, asyncHandler } = require("../middleware/error");
const contractsService = require("../services/contracts.service");
const { logAudit }       = require("../services/audit");
const { notify }         = require("../services/notifications");

const router = express.Router();
router.use(authenticate);

// ── Constants ────────────────────────────────────────────────────────────────
const FLOW_ORDER  = ["Pending", "Assigned", "In Progress", "Completed"];
const DEFAULT_LIMIT = 50;
const MAX_LIMIT     = 200;

// ── Helpers ──────────────────────────────────────────────────────────────────
function parsePagination(rawPage, rawLimit) {
  const page  = Math.max(1, parseInt(rawPage)  || 1);
  const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(rawLimit) || DEFAULT_LIMIT));
  return { page, limit, offset: (page - 1) * limit };
}

function validateTransition(current, next) {
  if (next === current) return null;
  const ci = FLOW_ORDER.indexOf(current);
  const ni = FLOW_ORDER.indexOf(next);
  if (ni === -1)      return `Invalid status '${next}'. Allowed: ${FLOW_ORDER.join(", ")}`;
  if (ni < ci)        return `Cannot move status backward: '${current}' → '${next}'`;
  if (ni !== ci + 1)  return `Cannot skip steps: '${current}' → '${next}'. Next: '${FLOW_ORDER[ci + 1]}'`;
  return null;
}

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

async function assertContractExists(id) {
  if (!id) return;
  const { rowCount } = await pool.query("SELECT 1 FROM contracts WHERE id = $1", [id]);
  if (!rowCount) throw new AppError(`Contract '${id}' does not exist`, 400);
}

async function assertSRExists(id) {
  if (!id) return;
  const { rowCount } = await pool.query("SELECT 1 FROM service_requests WHERE id = $1", [id]);
  if (!rowCount) throw new AppError(`Service Request '${id}' does not exist`, 400);
}

// ── LIST  GET /api/tasks ─────────────────────────────────────────────────────
router.get(
  "/",
  [
    query("page").optional().isInt({ min: 1 }).toInt(),
    query("limit").optional().isInt({ min: 1, max: MAX_LIMIT }).toInt(),
  ],
  validate,
  asyncHandler(async (req, res) => {
    const { search = "", status = "", contract_id = "", source = "" } = req.query;
    const { page, limit, offset } = parsePagination(req.query.page, req.query.limit);

    const conditions = [];
    const params     = [];
    let p = 1;

    if (search) {
      conditions.push(
        `(LOWER(t.id) LIKE $${p} OR LOWER(c.name) LIKE $${p} OR LOWER(e.name) LIKE $${p} OR LOWER(con.id) LIKE $${p})`
      );
      params.push(`%${search.toLowerCase()}%`);
      p++;
    }
    if (status)      { conditions.push(`t.status = $${p}`);      params.push(status);      p++; }
    if (contract_id) { conditions.push(`t.contract_id = $${p}`); params.push(contract_id); p++; }
    if (source)      { conditions.push(`t.source = $${p}`);      params.push(source);      p++; }

    conditions.push("t.deleted_at IS NULL");
  const where = `WHERE ${conditions.join(" AND ")}`;

    const { rows } = await pool.query(
      `SELECT
         t.*,
         c.name   AS client_name,
         e.name   AS technician_name,
         con.id   AS contract_ref,
         con.service_scope AS contract_name,
         sr.id    AS service_request_ref,
         COUNT(*) OVER() AS total_count
       FROM tasks t
       LEFT JOIN clients          c   ON c.id   = t.client_id
       LEFT JOIN employees        e   ON e.id   = t.technician_id
       LEFT JOIN contracts        con ON con.id = t.contract_id
       LEFT JOIN service_requests sr  ON sr.id  = t.service_request_id
       ${where}
       ORDER BY t.created_at DESC
       LIMIT $${p} OFFSET $${p + 1}`,
      [...params, limit, offset]
    );

    const total = rows.length > 0 ? parseInt(rows[0].total_count) : 0;
    res.json({ success: true, data: rows || [], total, page, limit, pages: Math.ceil(total / limit) });
  })
);

// ── STATS  GET /api/tasks/stats ──────────────────────────────────────────────
router.get("/stats", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT
      COUNT(*)                                         AS total,
      COUNT(*) FILTER (WHERE status='Pending')         AS pending,
      COUNT(*) FILTER (WHERE status='Assigned')        AS assigned,
      COUNT(*) FILTER (WHERE status='In Progress')     AS in_progress,
      COUNT(*) FILTER (WHERE status='Completed')       AS completed,
      COUNT(*) FILTER (WHERE source='contract')        AS from_contract,
      COUNT(*) FILTER (WHERE source='service_request') AS from_service_request,
      COUNT(*) FILTER (WHERE source='manual')          AS manual
    FROM tasks
    WHERE deleted_at IS NULL
  `);
  const emptyStats = { total:0, pending:0, assigned:0, in_progress:0, completed:0, from_contract:0, from_service_request:0, manual:0 };
  res.json({ success: true, data: rows[0] || emptyStats });
}));

// ── GET ONE  GET /api/tasks/:id ──────────────────────────────────────────────
router.get("/:id", asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       t.*,
       c.name  AS client_name,
       e.name  AS technician_name,
       con.id  AS contract_ref,
       con.service_scope AS contract_name,
       sr.id   AS service_request_ref
     FROM tasks t
     LEFT JOIN clients          c   ON c.id   = t.client_id
     LEFT JOIN employees        e   ON e.id   = t.technician_id
     LEFT JOIN contracts        con ON con.id = t.contract_id
     LEFT JOIN service_requests sr  ON sr.id  = t.service_request_id
     WHERE t.id = $1 AND t.deleted_at IS NULL`,
    [req.params.id]
  );
  if (!rows.length) throw new AppError("Task not found", 404);
  res.json({ success: true, data: rows[0] });
}));

// ── CREATE  POST /api/tasks ──────────────────────────────────────────────────
router.post(
  "/",
  authorize("admin", "manager"),
  [
    body("client_id").notEmpty().withMessage("Client ID required"),
    body("service_type").notEmpty().withMessage("Service type required"),
    body("progress").optional().isInt({ min: 0, max: 100 }).withMessage("progress must be 0–100"),
  ],
  validate,
  asyncHandler(async (req, res) => {
    const {
      request_id,
      service_request_id,
      contract_id,
      technician_id,
      client_id,
      service_type,
      start_date,
      completion_date,
      status = "Pending",
      progress = 0,
      notes,
    } = req.body;

    // ── Generate task ID using a PostgreSQL sequence (race-condition-safe) ────
    const { rows: seqRow } = await pool.query(`SELECT nextval('seq_task_id') AS n`);
    const id = `WO-${seqRow[0].n}`;

    // ── Single-source enforcement ─────────────────────────────────────────────
    const srId = service_request_id || request_id || null;
    if (contract_id && srId) {
      throw new AppError(
        "A task cannot have both contract_id and service_request_id. Set only one.", 400
      );
    }

    // ── FK validation ─────────────────────────────────────────────────────────
    await assertContractExists(contract_id);
    await assertSRExists(srId);

    // ── Determine source ──────────────────────────────────────────────────────
    let source = "manual";
    if (contract_id) source = "contract";
    else if (srId)   source = "service_request";

    // ── Auto-assign technician for contract tasks ─────────────────────────────
    let resolvedTechId = technician_id || null;

    if (source === "contract" && contract_id && !resolvedTechId) {
      const technicians = await contractsService.getTechnicians(contract_id);

      // ── Block creation if contract has no technicians (and none supplied) ────
      if (!technicians.length) {
        throw new AppError(
          `Contract '${contract_id}' has no assigned technicians. Add technicians to the contract before creating tasks, or supply a technician_id manually.`,
          422
        );
      }

      resolvedTechId = await pickTechnician(technicians);
    }

    // ── Initial status ────────────────────────────────────────────────────────
    let resolvedStatus = status;
    if (source === "contract" && resolvedTechId && status === "Pending") {
      resolvedStatus = "Assigned";
    }

    // ── Audit ─────────────────────────────────────────────────────────────────
    const actor     = req.user?.id || req.user?.email || null;
    const assignedBy = resolvedTechId ? actor : null;

    const { rows } = await pool.query(
      `INSERT INTO tasks
         (id, request_id, service_request_id, contract_id,
          technician_id, client_id, service_type,
          start_date, completion_date, status, source, progress, notes,
          assigned_by, updated_by, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW())
       RETURNING *`,
      [
        id,
        request_id || srId || null,
        srId,
        contract_id || null,
        resolvedTechId,
        client_id,
        service_type,
        start_date       || null,
        completion_date  || null,
        resolvedStatus,
        source,
        progress,
        notes            || null,
        assignedBy,
        actor,
      ]
    );

    await logAudit(req, "CREATE", "task", rows[0].id, null, rows[0]);
    // Notify the assigned technician (if any) via their linked user account
    if (rows[0].technician_id) {
      const { rows: techUser } = await pool.query(
        "SELECT user_id FROM employees WHERE id = $1 LIMIT 1", [rows[0].technician_id]
      );
      if (techUser.length && techUser[0].user_id) {
        await notify(
          techUser[0].user_id, "TASK_ASSIGNED",
          "New task assigned",
          `You have been assigned task ${rows[0].id}: ${rows[0].title || rows[0].service_type || ""}`,
          "task", rows[0].id
        );
      }
    }
    res.status(201).json({ success: true, data: rows[0], message: "Task created" });
  })
);

// ── UPDATE  PUT /api/tasks/:id ───────────────────────────────────────────────
router.put(
  "/:id",
  authorize("admin", "manager", "technician"),
  [
    body("progress").optional().isInt({ min: 0, max: 100 }).withMessage("progress must be 0–100"),
  ],
  validate,
  asyncHandler(async (req, res) => {
    const {
      technician_id,
      contract_id,
      service_request_id,
      start_date,
      completion_date,
      status,
      outcome,
      progress,
      notes,
    } = req.body;

    // ── Fetch current task ────────────────────────────────────────────────────
    const { rows: cur } = await pool.query(
      "SELECT id, status, technician_id, contract_id, service_request_id FROM tasks WHERE id = $1 AND deleted_at IS NULL",
      [req.params.id]
    );
    if (!cur.length) throw new AppError("Task not found", 404);
    const current = cur[0];

    // ── Strict one-step status flow ───────────────────────────────────────────
    if (status && status !== current.status) {
      const err = validateTransition(current.status, status);
      if (err) throw new AppError(err, 400);
    }

    // ── FK validation (only when changing) ───────────────────────────────────
    if (contract_id && contract_id !== current.contract_id) {
      await assertContractExists(contract_id);
    }
    if (service_request_id && service_request_id !== current.service_request_id) {
      await assertSRExists(service_request_id);
    }

    // ── Prevent both FKs being set simultaneously ─────────────────────────────
    const effContract = contract_id        !== undefined ? contract_id        : current.contract_id;
    const effSR       = service_request_id !== undefined ? service_request_id : current.service_request_id;
    if (effContract && effSR) {
      throw new AppError(
        "A task cannot have both contract_id and service_request_id. Clear one first.", 400
      );
    }

    // ── Audit ─────────────────────────────────────────────────────────────────
    const actor      = req.user?.id || req.user?.email || null;
    const assignedBy = (technician_id && technician_id !== current.technician_id) ? actor : undefined;

    const { rows } = await pool.query(
      `UPDATE tasks SET
         technician_id      = COALESCE($1, technician_id),
         contract_id        = COALESCE($2, contract_id),
         service_request_id = COALESCE($3, service_request_id),
         start_date         = COALESCE($4, start_date),
         completion_date    = COALESCE($5, completion_date),
         status             = COALESCE($6, status),
         outcome            = COALESCE($7, outcome),
         progress           = COALESCE($8, progress),
         notes              = COALESCE($9, notes),
         updated_by         = $10,
         assigned_by        = CASE WHEN $11 IS NOT NULL THEN $11 ELSE assigned_by END,
         updated_at         = NOW()
       WHERE id = $12
       RETURNING *`,
      [
        technician_id    || null,
        contract_id      || null,
        service_request_id || null,
        start_date       || null,
        completion_date  || null,
        status           || null,
        outcome          || null,
        progress         !== undefined ? progress : null,
        notes            !== undefined ? notes    : null,
        actor,
        assignedBy       || null,
        req.params.id,
      ]
    );

    if (!rows.length) throw new AppError("Task not found", 404);
    await logAudit(req, "UPDATE", "task", rows[0].id, null, rows[0]);
    // Notify technician when newly assigned to a task
    if (assignedBy && rows[0].technician_id) {
      const { rows: techUser } = await pool.query(
        "SELECT user_id FROM employees WHERE id = $1 LIMIT 1", [rows[0].technician_id]
      );
      if (techUser.length && techUser[0].user_id) {
        await notify(
          techUser[0].user_id, "TASK_ASSIGNED",
          "Task assigned to you",
          `You have been assigned task ${rows[0].id}: ${rows[0].title || rows[0].service_type || ""}`,
          "task", rows[0].id
        );
      }
    }
    res.json({ success: true, data: rows[0], message: "Task updated" });
  })
);

// ── DELETE  DELETE /api/tasks/:id ────────────────────────────────────────────
router.delete("/:id", authorize("admin"), asyncHandler(async (req, res) => {
  const { rowCount } = await pool.query(
    "UPDATE tasks SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL",
    [req.params.id]
  );
  if (!rowCount) throw new AppError("Task not found", 404);
  await logAudit(req, "DELETE", "task", req.params.id);
  res.json({ success: true, data: null, message: "Task deleted" });
}));

// ── GATE TIMELINE  GET /api/tasks/:id/gate-timeline ──────────────────────────
router.get("/:id/gate-timeline", authorize("admin", "manager"), asyncHandler(async (req, res) => {
  const { id: task_id } = req.params;

  const { rows: taskRows } = await pool.query(
    `SELECT t.*, c.name AS client_name
     FROM tasks t
     LEFT JOIN clients c ON c.id = t.client_id
     WHERE t.id = $1 AND t.deleted_at IS NULL`,
    [task_id]
  );
  if (!taskRows.length) throw new AppError("Task not found", 404);

  const { rows: visits } = await pool.query(
    `SELECT
       tsv.id AS visit_id,
       e.name AS technician_name,
       tsv.arrived_at, tsv.departed_at,
       tsv.duration_minutes, tsv.gate_name
     FROM technician_site_visits tsv
     JOIN employees e ON e.id = tsv.employee_id
     WHERE tsv.task_id = $1
     ORDER BY tsv.arrived_at ASC`,
    [task_id]
  );

  const total_gate_minutes = visits.reduce((sum, v) => sum + (v.duration_minutes || 0), 0);

  res.json({ success: true, data: {
    task_id,
    client_name:          taskRows[0].client_name,
    estimated_start:      taskRows[0].start_date,
    estimated_completion: taskRows[0].completion_date,
    gate_visits:          visits,
    total_gate_minutes,
  }});
}));

module.exports = router;
