/**
 * contracts.routes.js
 * Mounted at: /api/contracts
 */
const express = require("express");
const { body } = require("express-validator");
const { authenticate, authorize } = require("../middleware/auth");
const { validate } = require("../middleware/error");
const ctrl = require("../controllers/contracts.controller");

const router = express.Router();
router.use(authenticate);

const createValidators = [
  body("id").notEmpty().withMessage("Contract ID is required"),
  body("client_id").notEmpty().withMessage("Client ID is required"),
  body("start_date").notEmpty().isISO8601().withMessage("Valid start_date required (YYYY-MM-DD)"),
  body("end_date").notEmpty().isISO8601().withMessage("Valid end_date required (YYYY-MM-DD)"),
  body("status")
    .optional()
    .isIn(["active", "expired"])
    .withMessage("Status must be 'active' or 'expired'"),
  body("technician_ids")
    .optional()
    .isArray()
    .withMessage("technician_ids must be an array of employee IDs"),
];

// ── Contract Requests — MUST be registered before /:id routes ─────────────
// GET  /api/contracts/requests
router.get("/requests", authorize("admin", "manager"), ctrl.listRequests);

// POST /api/contracts/requests/:id/review
router.post(
  "/requests/:id/review",
  authorize("admin"),
  [
    body("action").isIn(["approve", "reject"]).withMessage("action must be 'approve' or 'reject'"),
    body("review_notes").optional().isString(),
  ],
  validate,
  ctrl.reviewRequest
);

// ── Contracts CRUD ─────────────────────────────────────────────────────────
router.get("/",           ctrl.list);
router.get("/:id/tasks",  ctrl.getLinkedTasks);  // specific sub-resource BEFORE /:id
router.get("/:id",        ctrl.getOne);

router.post("/",    authorize("admin", "manager"), createValidators, validate, ctrl.create);
router.put("/:id",  authorize("admin", "manager"), ctrl.update);
router.delete("/:id", authorize("admin"),          ctrl.remove);

// ── Technician management ──────────────────────────────────────────────────
router.post(
  "/:id/technicians",
  authorize("admin", "manager"),
  [body("technician_id").notEmpty().withMessage("technician_id required")],
  validate,
  ctrl.addTechnician
);

router.delete(
  "/:id/technicians/:techId",
  authorize("admin", "manager"),
  ctrl.removeTechnician
);

module.exports = router;
