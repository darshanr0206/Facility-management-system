"use strict";
/**
 * contracts.controller.js
 * Thin controller — all business logic lives in contracts.service.js.
 * computed_status is ALWAYS returned from the backend, never derived on the client.
 */
const contractsService = require("../services/contracts.service");
const { AppError, asyncHandler } = require("../middleware/error");

// GET /contracts
exports.list = asyncHandler(async (req, res) => {
  const { search, status, page, limit } = req.query;
  const result = await contractsService.list({ search, status, page, limit });
  res.json({ success: true, ...result, data: result.data || [] });
});

// GET /contracts/:id
exports.getOne = asyncHandler(async (req, res) => {
  const contract = await contractsService.getById(req.params.id);
  if (!contract) throw new AppError("Contract not found", 404);
  res.json({ success: true, data: contract });
});

// POST /contracts
exports.create = asyncHandler(async (req, res) => {
  const contract = await contractsService.create(req.body);
  res.status(201).json({ success: true, data: contract, message: "Contract created" });
});

// PUT /contracts/:id
exports.update = asyncHandler(async (req, res) => {
  const contract = await contractsService.update(req.params.id, req.body);
  if (!contract) throw new AppError("Contract not found", 404);
  res.json({ success: true, data: contract });
});

// DELETE /contracts/:id
exports.remove = asyncHandler(async (req, res) => {
  const deleted = await contractsService.remove(req.params.id);
  if (!deleted) throw new AppError("Contract not found", 404);
  res.json({ success: true, data: null, message: "Contract deleted" });
});

// GET /contracts/:id/tasks
exports.getLinkedTasks = asyncHandler(async (req, res) => {
  const { page, limit } = req.query;
  const result = await contractsService.getLinkedTasks(req.params.id, { page, limit });
  res.json({ success: true, ...result, data: Array.isArray(result.data) ? result.data : [] });
});

// POST /contracts/:id/technicians
exports.addTechnician = asyncHandler(async (req, res) => {
  const { technician_id } = req.body;
  if (!technician_id) throw new AppError("technician_id required", 400);
  const contract = await contractsService.addTechnician(req.params.id, technician_id);
  if (!contract) throw new AppError("Contract not found", 404);
  res.json({ success: true, data: contract });
});

// DELETE /contracts/:id/technicians/:techId
exports.removeTechnician = asyncHandler(async (req, res) => {
  const contract = await contractsService.removeTechnician(req.params.id, req.params.techId);
  if (!contract) throw new AppError("Contract not found", 404);
  res.json({ success: true, data: contract });
});

// GET /contracts/requests
exports.listRequests = asyncHandler(async (req, res) => {
  const { status } = req.query;
  const result = await contractsService.listRequests({ status });
  res.json({ success: true, data: result });
});

// POST /contracts/requests/:id/review
exports.reviewRequest = asyncHandler(async (req, res) => {
  const { action, review_notes } = req.body;
  const result = await contractsService.reviewRequest(
    parseInt(req.params.id),
    action,
    req.user.id,
    review_notes || null
  );
  if (!result) throw new AppError("Contract request not found", 404);
  res.json({ success: true, data: result });
});
