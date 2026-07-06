"use strict";
/**
 * contracts.service.js
 *
 * All SQL references use the `tasks` table (renamed from work_orders).
 * Contract status is ALWAYS computed in the backend from dates — never
 * trusted from the client or stored as display state.
 * Pagination is returned on list().
 */
const pool = require("../db/pool");
const { AppError } = require("../middleware/error");

// Computed status SQL fragment — reused in every query that touches contracts
const COMPUTED_STATUS_SQL = `
  CASE
    WHEN CURRENT_DATE BETWEEN con.start_date AND con.end_date THEN 'Active'
    WHEN CURRENT_DATE > con.end_date                          THEN 'Expired'
    WHEN CURRENT_DATE < con.start_date                        THEN 'Upcoming'
    ELSE con.status
  END
`;

const contractsService = {
  // ── List ──────────────────────────────────────────────────────────────────
  async list({ search, status, page = 1, limit = 50 }) {
    const parsedPage  = Math.max(1, parseInt(page)  || 1);
    const parsedLimit = Math.min(200, Math.max(1, parseInt(limit) || 50));
    const offset      = (parsedPage - 1) * parsedLimit;

    const conditions = [];
    const params     = [];
    let p = 1;

    if (search) {
      conditions.push(
        `(LOWER(con.id) LIKE $${p} OR LOWER(cl.name) LIKE $${p} OR LOWER(con.service_scope) LIKE $${p})`
      );
      params.push(`%${search.toLowerCase()}%`);
      p++;
    }

    // Filter by computed status (Active/Expired/Upcoming) — never by stored status
    if (status && status !== "all") {
      switch (status.toLowerCase()) {
        case "active":
          conditions.push(`CURRENT_DATE BETWEEN con.start_date AND con.end_date`);
          break;
        case "expired":
          conditions.push(`CURRENT_DATE > con.end_date`);
          break;
        case "upcoming":
          conditions.push(`CURRENT_DATE < con.start_date`);
          break;
        // "active"/"expired" stored values also accepted for backward compat
        default:
          conditions.push(`con.status = $${p}`);
          params.push(status);
          p++;
      }
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const { rows } = await pool.query(
      `SELECT
         con.*,
         cl.name AS client_name,
         COUNT(DISTINCT ct.technician_id)  AS technician_count,
         COUNT(DISTINCT t.id)              AS task_count,
         ${COMPUTED_STATUS_SQL}            AS computed_status,
         COUNT(*) OVER()                   AS total_count
       FROM contracts con
       LEFT JOIN clients              cl  ON cl.id  = con.client_id
       LEFT JOIN contract_technicians ct  ON ct.contract_id = con.id
       LEFT JOIN tasks                t   ON t.contract_id  = con.id
       ${where}
       GROUP BY con.id, cl.name
       ORDER BY con.created_at DESC
       LIMIT $${p} OFFSET $${p + 1}`,
      [...params, parsedLimit, offset]
    );

    const total = rows.length > 0 ? parseInt(rows[0].total_count) : 0;

    // Batch-fetch technicians
    const contractIds = rows.map((r) => r.id);
    const techMap = {};
    if (contractIds.length) {
      const { rows: techRows } = await pool.query(
        `SELECT ct.contract_id, e.id AS technician_id, e.name AS technician_name, e.department
         FROM contract_technicians ct
         JOIN employees e ON e.id = ct.technician_id
         WHERE ct.contract_id = ANY($1)
         ORDER BY ct.assigned_at ASC`,
        [contractIds]
      );
      // FIX [C-8]: Removed duplicate guard line (copy-paste error — was a no-op
      // on the second check since the array was just created, but masked intent).
      techRows.forEach((tr) => {
        if (!techMap[tr.contract_id]) techMap[tr.contract_id] = [];
        techMap[tr.contract_id].push({ id: tr.technician_id, name: tr.technician_name, department: tr.department });
      });
    }

    const data = rows.map((r) => ({
      ...r,
      technicians:      techMap[r.id] || [],
      task_count:       parseInt(r.task_count)       || 0,
      technician_count: parseInt(r.technician_count) || 0,
      // Remove raw total_count from row output
      total_count: undefined,
    }));

    return { data, total, page: parsedPage, limit: parsedLimit, pages: Math.ceil(total / parsedLimit) };
  },

  // ── Get one ───────────────────────────────────────────────────────────────
  async getById(id) {
    const { rows } = await pool.query(
      `SELECT
         con.*,
         cl.name AS client_name,
         COUNT(DISTINCT t.id) AS task_count,
         ${COMPUTED_STATUS_SQL} AS computed_status
       FROM contracts con
       LEFT JOIN clients cl ON cl.id  = con.client_id
       LEFT JOIN tasks   t  ON t.contract_id = con.id
       WHERE con.id = $1
       GROUP BY con.id, cl.name`,
      [id]
    );
    if (!rows[0]) return null;

    const { rows: techRows } = await pool.query(
      `SELECT e.id AS technician_id, e.name AS technician_name, e.department
       FROM contract_technicians ct
       JOIN employees e ON e.id = ct.technician_id
       WHERE ct.contract_id = $1
       ORDER BY ct.assigned_at ASC`,
      [id]
    );

    return {
      ...rows[0],
      task_count:  parseInt(rows[0].task_count) || 0,
      technicians: techRows.map((r) => ({ id: r.technician_id, name: r.technician_name, department: r.department })),
    };
  },

  // ── Create ────────────────────────────────────────────────────────────────
  async create({ id, client_id, start_date, end_date, service_scope, technician_ids = [], sla_terms, status = "active" }) {
    const conn = await pool.connect();
    try {
      await conn.query("BEGIN");

      const { rows } = await conn.query(
        `INSERT INTO contracts (id, client_id, start_date, end_date, service_scope, sla_terms, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [id, client_id, start_date || null, end_date || null, service_scope || null, sla_terms || null, status]
      );
      const contract = rows[0];

      for (const techId of (Array.isArray(technician_ids) ? technician_ids : [])) {
        await conn.query(
          `INSERT INTO contract_technicians (contract_id, technician_id)
           VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [contract.id, techId]
        );
      }

      await conn.query("COMMIT");
      return this.getById(contract.id);
    } catch (err) {
      await conn.query("ROLLBACK");
      throw err;
    } finally {
      conn.release();
    }
  },

  // ── Update ────────────────────────────────────────────────────────────────
  async update(id, { client_id, start_date, end_date, service_scope, technician_ids, sla_terms, status }) {
    const conn = await pool.connect();
    try {
      await conn.query("BEGIN");

      const { rows } = await conn.query(
        `UPDATE contracts SET
           client_id     = COALESCE($1, client_id),
           start_date    = COALESCE($2, start_date),
           end_date      = COALESCE($3, end_date),
           service_scope = COALESCE($4, service_scope),
           sla_terms     = COALESCE($5, sla_terms),
           status        = COALESCE($6, status),
           updated_at    = NOW()
         WHERE id = $7 RETURNING *`,
        [client_id, start_date, end_date, service_scope, sla_terms, status, id]
      );
      if (!rows[0]) { await conn.query("ROLLBACK"); return null; }

      if (Array.isArray(technician_ids)) {
        await conn.query(`DELETE FROM contract_technicians WHERE contract_id = $1`, [id]);
        for (const techId of technician_ids) {
          await conn.query(
            `INSERT INTO contract_technicians (contract_id, technician_id)
             VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [id, techId]
          );
        }
      }

      await conn.query("COMMIT");
      return this.getById(id);
    } catch (err) {
      await conn.query("ROLLBACK");
      throw err;
    } finally {
      conn.release();
    }
  },

  // ── Add / remove single technician ───────────────────────────────────────
  async addTechnician(contractId, technicianId) {
    await pool.query(
      `INSERT INTO contract_technicians (contract_id, technician_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [contractId, technicianId]
    );
    return this.getById(contractId);
  },

  async removeTechnician(contractId, technicianId) {
    await pool.query(
      `DELETE FROM contract_technicians WHERE contract_id=$1 AND technician_id=$2`,
      [contractId, technicianId]
    );
    return this.getById(contractId);
  },

  // ── Delete ────────────────────────────────────────────────────────────────
  async remove(id) {
    const { rowCount } = await pool.query("DELETE FROM contracts WHERE id=$1", [id]);
    return rowCount > 0;
  },

  // ── Get technicians (used by task auto-assign) ────────────────────────────
  async getTechnicians(contractId) {
    const { rows } = await pool.query(
      `SELECT e.id, e.name, e.department
       FROM contract_technicians ct
       JOIN employees e ON e.id = ct.technician_id
       WHERE ct.contract_id = $1
       ORDER BY ct.assigned_at ASC`,
      [contractId]
    );
    return rows;
  },

  // ── Get linked tasks (for GET /contracts/:id/tasks) ───────────────────────
  async getLinkedTasks(contractId, { page = 1, limit = 50 } = {}) {
    const parsedPage  = Math.max(1, parseInt(page)  || 1);
    const parsedLimit = Math.min(200, Math.max(1, parseInt(limit) || 50));
    const offset      = (parsedPage - 1) * parsedLimit;

    const { rows } = await pool.query(
      `SELECT
         t.*,
         c.name  AS client_name,
         e.name  AS technician_name,
         con.id  AS contract_ref,
         COUNT(*) OVER() AS total_count
       FROM tasks t
       LEFT JOIN clients   c   ON c.id   = t.client_id
       LEFT JOIN employees e   ON e.id   = t.technician_id
       LEFT JOIN contracts con ON con.id = t.contract_id
       WHERE t.contract_id = $1
       ORDER BY t.created_at DESC
       LIMIT $2 OFFSET $3`,
      [contractId, parsedLimit, offset]
    );

    const total = rows.length > 0 ? parseInt(rows[0].total_count) : 0;
    return { data: rows, total, page: parsedPage, limit: parsedLimit, pages: Math.ceil(total / parsedLimit) };
  },

  // ── List contract requests (admin inbox) ──────────────────────────────────
  async listRequests({ status } = {}) {
    const conditions = [];
    const params     = [];
    let p = 1;

    if (status && status !== "all") {
      conditions.push(`cr.status = $${p}`);
      params.push(status);
      p++;
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const { rows } = await pool.query(
      `SELECT
         cr.*,
         cl.name  AS client_name,
         cl.email AS client_email,
         u.name   AS reviewed_by_name
       FROM contract_requests cr
       JOIN    clients cl ON cl.id  = cr.client_id
       LEFT JOIN users u  ON u.id   = cr.reviewed_by
       ${where}
       ORDER BY
         CASE cr.status WHEN 'Pending' THEN 0 ELSE 1 END,
         cr.created_at DESC`,
      params
    );
    return rows;
  },

  // ── Review a contract request (approve / reject) ──────────────────────────
  async reviewRequest(requestId, action, reviewedBy, reviewNotes) {
    const newStatus = action === "approve" ? "Approved" : "Rejected";

    const { rows } = await pool.query(
      `UPDATE contract_requests
       SET status       = $1,
           reviewed_by  = $2,
           reviewed_at  = NOW(),
           review_notes = $3,
           updated_at   = NOW()
       WHERE id = $4
       RETURNING *`,
      [newStatus, reviewedBy, reviewNotes, requestId]
    );

    if (!rows[0]) return null;
    return rows[0];
  },
};

module.exports = contractsService;
