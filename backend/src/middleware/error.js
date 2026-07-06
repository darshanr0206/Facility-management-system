"use strict";
/**
 * middleware/error.js — Centralised error handling for FaciliPro API.
 *
 * FIXES:
 *  - errorHandler now ALWAYS returns { success, message, data } structure
 *  - AppError now accepted for operational errors with consistent shape
 *  - All 500/4xx responses use same envelope
 */

const { validationResult } = require("express-validator");

// ─── AppError ──────────────────────────────────────────────────────────────
class AppError extends Error {
  constructor(message, statusCode = 500) {
    super(message);
    this.name       = "AppError";
    this.statusCode = statusCode;
    this.isOperational = true;
    if (Error.captureStackTrace) Error.captureStackTrace(this, AppError);
  }
}

// ─── asyncHandler ──────────────────────────────────────────────────────────
function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

// ─── validate ──────────────────────────────────────────────────────────────
function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({
      success: false,
      message: "Validation failed",
      data:    null,
      fields:  errors.array().map((e) => ({ field: e.path ?? e.param, message: e.msg })),
    });
  }
  next();
}

// ─── PostgreSQL error code map ─────────────────────────────────────────────
const PG_ERRORS = {
  "23505": { status: 409, message: "A record with that ID already exists."      },
  "23503": { status: 400, message: "Referenced record does not exist."          },
  "23502": { status: 400, message: "A required field is missing (NOT NULL)."    },
  "23514": { status: 400, message: null                                         },
  "22001": { status: 400, message: "A value exceeds the maximum field length."  },
  "22P02": { status: 400, message: "Invalid input syntax (bad UUID or number)." },
  "42P01": { status: 500, message: "Internal error: table not found."           },
  "40001": { status: 503, message: "Database conflict — please retry."          },
  "40P01": { status: 503, message: "Database deadlock detected — please retry." },
};

// ─── errorHandler ──────────────────────────────────────────────────────────
function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  // Operational / known errors
  if (err.isOperational) {
    return res.status(err.statusCode).json({
      success: false,
      message: err.message,
      data:    null,
    });
  }

  // express-validator 422
  if (err.statusCode === 422 || err.status === 422) {
    return res.status(422).json({ success: false, message: err.message, data: null });
  }

  // PostgreSQL errors
  if (err.code && PG_ERRORS[err.code]) {
    const mapped  = PG_ERRORS[err.code];
    const message = mapped.message || err.message || "Database constraint violation";
    return res.status(mapped.status).json({ success: false, message, data: null });
  }

  // JWT
  if (err.name === "JsonWebTokenError" || err.name === "TokenExpiredError") {
    return res.status(401).json({ success: false, message: "Invalid or expired token", data: null });
  }

  // Body-parser
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ success: false, message: "Invalid JSON in request body", data: null });
  }
  if (err.type === "entity.too.large") {
    return res.status(413).json({ success: false, message: "Request body too large", data: null });
  }

  // Unknown — log and return 500
  console.error(
    `[${new Date().toISOString()}] UNHANDLED ERROR  ${req.method} ${req.path}`,
    { message: err.message, code: err.code,
      stack: process.env.NODE_ENV !== "production" ? err.stack : undefined }
  );

  const status = err.status || err.statusCode || 500;
  res.status(status).json({
    success: false,
    message: process.env.NODE_ENV === "production"
      ? "An internal server error occurred"
      : (err.message || "Unexpected error"),
    data: null,
  });
}

// ─── notFound ──────────────────────────────────────────────────────────────
function notFound(req, res) {
  res.status(404).json({
    success: false,
    message: `Route ${req.method} ${req.path} not found`,
    data:    null,
  });
}

module.exports = { AppError, asyncHandler, validate, errorHandler, notFound };
