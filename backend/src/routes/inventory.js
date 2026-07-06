"use strict";
const express = require("express");
const { body } = require("express-validator");
const pool = require("../db/pool");
const { authenticate, authorize } = require("../middleware/auth");
const { validate, AppError, asyncHandler } = require("../middleware/error");

const router = express.Router();
router.use(authenticate);

// ─── GET /api/inventory ───────────────────────────────────────────────────
router.get("/", asyncHandler(async (req, res) => {
  const { search = "", category = "", status = "", page = 1, limit = 50 } = req.query;
  const parsedPage  = Math.max(1, parseInt(page)  || 1);
  const parsedLimit = Math.min(200, Math.max(1, parseInt(limit) || 50));
  const offset      = (parsedPage - 1) * parsedLimit;

  const conditions = ["deleted_at IS NULL"], params = [];
  let p = 1;

  if (search)   { conditions.push(`(LOWER(name) LIKE $${p} OR LOWER(id) LIKE $${p})`); params.push(`%${search.toLowerCase()}%`); p++; }
  if (category) { conditions.push(`category = $${p}`); params.push(category); p++; }
  if (status === "In Stock")     conditions.push(`quantity >= min_quantity`);
  else if (status === "Low Stock")  conditions.push(`quantity > 0 AND quantity < min_quantity`);
  else if (status === "Out of Stock") conditions.push(`quantity = 0`);

  const where = `WHERE ${conditions.join(" AND ")}`;

  const { rows } = await pool.query(
    `SELECT id, name, category, quantity, min_quantity, supplier, unit, last_updated,
            created_at, updated_at,
       CASE
         WHEN quantity = 0            THEN 'Out of Stock'
         WHEN quantity < min_quantity THEN 'Low Stock'
         ELSE 'In Stock'
       END AS status,
       COUNT(*) OVER() AS total_count
     FROM inventory ${where}
     ORDER BY id
     LIMIT $${p} OFFSET $${p + 1}`,
    [...params, parsedLimit, offset]
  );

  const total = rows.length > 0 ? parseInt(rows[0].total_count) : 0;
  res.json({ success: true, data: rows || [], total, page: parsedPage, limit: parsedLimit });
}));

// ─── GET /api/inventory/stats ─────────────────────────────────────────────
router.get("/stats", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT
      COUNT(*) AS total_items,
      COUNT(*) FILTER (WHERE quantity >= min_quantity AND quantity > 0) AS in_stock,
      COUNT(*) FILTER (WHERE quantity > 0 AND quantity < min_quantity)  AS low_stock,
      COUNT(*) FILTER (WHERE quantity = 0)                              AS out_of_stock
    FROM inventory
    WHERE deleted_at IS NULL
  `);
  res.json({ success: true, data: rows[0] || { total_items: 0, in_stock: 0, low_stock: 0, out_of_stock: 0 } });
}));

// ─── GET /api/inventory/low-stock-alerts ─────────────────────────────────
router.get("/low-stock-alerts", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT id, name, category, quantity, min_quantity, supplier, unit, last_updated,
      CASE WHEN quantity = 0 THEN 'Out of Stock' ELSE 'Low Stock' END AS status
    FROM inventory
    WHERE quantity < min_quantity AND deleted_at IS NULL
    ORDER BY (quantity::float / NULLIF(min_quantity, 0)) ASC
  `);
  res.json({ success: true, data: rows || [] });
}));

// ─── GET /api/inventory/:id ───────────────────────────────────────────────
router.get("/:id", asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Item ID required", 400);
  const { rows } = await pool.query(
    `SELECT id, name, category, quantity, min_quantity, supplier, unit, last_updated,
            created_at, updated_at,
       CASE
         WHEN quantity = 0            THEN 'Out of Stock'
         WHEN quantity < min_quantity THEN 'Low Stock'
         ELSE 'In Stock'
       END AS status
     FROM inventory WHERE id = $1 AND deleted_at IS NULL`,
    [req.params.id]
  );
  if (!rows.length) throw new AppError("Inventory item not found", 404);
  res.json({ success: true, data: rows[0] });
}));

// ─── POST /api/inventory ──────────────────────────────────────────────────
router.post(
  "/",
  authorize("admin", "manager"),
  [
    body("id").notEmpty().withMessage("Item ID required"),
    body("name").notEmpty().withMessage("Item name required"),
    body("category").notEmpty().withMessage("Category required"),
    body("quantity").isInt({ min: 0 }).withMessage("Quantity must be a non-negative integer"),
    body("min_quantity").isInt({ min: 0 }).withMessage("Min quantity must be a non-negative integer"),
  ],
  validate,
  asyncHandler(async (req, res) => {
    const { id, name, category, quantity, min_quantity, supplier, unit = "pcs" } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO inventory (id, name, category, quantity, min_quantity, supplier, unit, last_updated)
       VALUES ($1,$2,$3,$4,$5,$6,$7,CURRENT_DATE) RETURNING *`,
      [id, name, category, quantity, min_quantity, supplier || null, unit]
    );
    res.status(201).json({ success: true, data: rows[0], message: "Item created" });
  })
);

// ─── PUT /api/inventory/:id ───────────────────────────────────────────────
router.put("/:id", authorize("admin", "manager"), asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Item ID required", 400);
  const { name, category, quantity, min_quantity, supplier, unit } = req.body;
  const { rows } = await pool.query(
    `UPDATE inventory SET
       name         = COALESCE($1, name),
       category     = COALESCE($2, category),
       quantity     = COALESCE($3, quantity),
       min_quantity = COALESCE($4, min_quantity),
       supplier     = COALESCE($5, supplier),
       unit         = COALESCE($6, unit),
       last_updated = CURRENT_DATE
     WHERE id = $7 RETURNING *`,
    [name, category, quantity, min_quantity, supplier, unit, req.params.id]
  );
  if (!rows.length) throw new AppError("Inventory item not found", 404);
  res.json({ success: true, data: rows[0], message: "Item updated" });
}));

// ─── PATCH /api/inventory/:id/adjust ─────────────────────────────────────
router.patch("/:id/adjust", authorize("admin", "manager", "technician"), asyncHandler(async (req, res) => {
  const { adjustment } = req.body;
  if (typeof adjustment !== "number") throw new AppError("adjustment must be a number", 422);
  const { rows } = await pool.query(
    `UPDATE inventory SET
       quantity     = GREATEST(0, quantity + $1),
       last_updated = CURRENT_DATE
     WHERE id = $2 RETURNING *`,
    [adjustment, req.params.id]
  );
  if (!rows.length) throw new AppError("Inventory item not found", 404);
  res.json({ success: true, data: rows[0], message: "Stock adjusted" });
}));

// ─── DELETE /api/inventory/:id ────────────────────────────────────────────
router.delete("/:id", authorize("admin"), asyncHandler(async (req, res) => {
  if (!req.params.id) throw new AppError("Item ID required", 400);
  const { rowCount } = await pool.query(
    "UPDATE inventory SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL",
    [req.params.id]
  );
  if (!rowCount) throw new AppError("Inventory item not found", 404);
  res.json({ success: true, data: null, message: "Item deleted" });
}));

module.exports = router;
