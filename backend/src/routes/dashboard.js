"use strict";
/**
 * dashboard.js — /api/dashboard
 * FIXES: consistent { success, data } envelope; safe fallbacks for empty DB
 */
const express = require("express");
const pool    = require("../db/pool");
const { authenticate }  = require("../middleware/auth");
const { asyncHandler }  = require("../middleware/error");

const router = express.Router();
router.use(authenticate);

// GET /api/dashboard/summary
router.get("/summary", asyncHandler(async (_req, res) => {
  const [
    employeesRes, serviceRes, taskRes, inventoryRes,
    invoiceRes, revenueRes, serviceBreakdownRes, taskStatusRes,
  ] = await Promise.all([
    pool.query(`
      SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status = 'Active') AS active
      FROM employees
      WHERE deleted_at IS NULL
    `),
    pool.query(`
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE status = 'Pending')     AS pending,
        COUNT(*) FILTER (WHERE status = 'In Progress') AS in_progress,
        COUNT(*) FILTER (WHERE status = 'Completed')   AS completed
      FROM service_requests
      WHERE deleted_at IS NULL
    `),
    pool.query(`
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE status = 'Pending')     AS pending,
        COUNT(*) FILTER (WHERE status = 'In Progress') AS in_progress,
        COUNT(*) FILTER (WHERE status = 'Completed')   AS completed
      FROM tasks
      WHERE deleted_at IS NULL
    `),
    pool.query(`SELECT COUNT(*) AS alerts FROM inventory WHERE quantity < min_quantity AND deleted_at IS NULL`),
    pool.query(`
      SELECT
        COALESCE(SUM(amount) FILTER (WHERE status = 'Paid'),    0) AS paid_revenue,
        COALESCE(SUM(amount) FILTER (WHERE status = 'Pending'), 0) AS pending_revenue,
        COALESCE(SUM(amount) FILTER (WHERE status = 'Overdue'), 0) AS overdue_revenue
      FROM invoices
      WHERE deleted_at IS NULL
    `),
    pool.query(`
      SELECT
        TO_CHAR(invoice_date, 'Mon') AS month,
        COALESCE(SUM(amount) FILTER (WHERE status = 'Paid'), 0) AS revenue
      FROM invoices
      WHERE invoice_date >= NOW() - INTERVAL '6 months'
        AND deleted_at IS NULL
      GROUP BY DATE_TRUNC('month', invoice_date), TO_CHAR(invoice_date, 'Mon')
      ORDER BY DATE_TRUNC('month', invoice_date)
    `),
    pool.query(`
      SELECT service_type, COUNT(*) AS count
      FROM service_requests
      WHERE deleted_at IS NULL
      GROUP BY service_type
      ORDER BY count DESC
    `),
    pool.query(`
      SELECT status, COUNT(*) AS value
      FROM tasks
      WHERE deleted_at IS NULL
      GROUP BY status
    `),
  ]);

  const emptyEmployees = { total: 0, active: 0 };
  const emptyService   = { total: 0, pending: 0, in_progress: 0, completed: 0 };
  const emptyRevenue   = { paid_revenue: 0, pending_revenue: 0, overdue_revenue: 0 };

  res.json({
    success: true,
    data: {
      employees:        employeesRes.rows[0]       || emptyEmployees,
      serviceRequests:  serviceRes.rows[0]         || emptyService,
      tasks:            taskRes.rows[0]             || emptyService,
      inventoryAlerts:  inventoryRes.rows[0]        || { alerts: 0 },
      revenue:          invoiceRes.rows[0]          || emptyRevenue,
      revenueTrend:     revenueRes.rows             || [],
      serviceBreakdown: serviceBreakdownRes.rows    || [],
      taskStatus:       taskStatusRes.rows          || [],
    },
  });
}));

// GET /api/dashboard/recent-requests
router.get("/recent-requests", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(`
    -- FIX [DASH-1][DASH-2]: deleted_at filter + LATERAL to prevent duplicate rows
    -- when a service request has been assigned to multiple tasks over its lifetime.
    SELECT
      sr.id,
      sr.service_type   AS service,
      sr.priority,
      sr.status,
      sr.requested_date AS date,
      COALESCE(c.name, 'Unknown')    AS client,
      COALESCE(e.name, 'Unassigned') AS technician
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
    WHERE sr.deleted_at IS NULL
    ORDER BY sr.requested_date DESC
    LIMIT 10
  `);
  res.json({ success: true, data: rows || [] });
}));

// GET /api/dashboard/inventory-alerts
router.get("/inventory-alerts", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT
      id, name, quantity AS stock, min_quantity AS min, unit,
      CASE WHEN quantity = 0 THEN 'Out of Stock' ELSE 'Low Stock' END AS status
    FROM inventory
    WHERE quantity < min_quantity
      AND deleted_at IS NULL
    ORDER BY (quantity::float / NULLIF(min_quantity, 0)) ASC
    LIMIT 5
  `);
  res.json({ success: true, data: rows || [] });
}));

module.exports = router;
