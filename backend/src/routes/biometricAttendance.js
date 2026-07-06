/**
 * ⚠️  DEPRECATED — DO NOT LOAD THIS FILE
 * =========================================
 * FIX [C-3] / [C-7]:
 *
 * This module references the `biometric_credentials` table which was
 * permanently dropped in setup.js phase3:
 *
 *   await client.query(`DROP TABLE IF EXISTS biometric_credentials CASCADE;`);
 *
 * Additionally, the `upsertAttendanceRow` helper in this file ran:
 *
 *   ON CONFLICT (employee_id, date) DO UPDATE SET updated_at = NOW()
 *
 * against the `attendance` table — which also lacked an `updated_at` column
 * until Migration 001 (separate fix for C-1).
 *
 * This router is NOT mounted in src/index.js. Loading it would cause an
 * immediate runtime error when the first biometric route is called
 * (table "biometric_credentials" does not exist).
 *
 * ACTION REQUIRED:
 *   - This file should be DELETED once the codebase has been cleaned up.
 *   - If biometric authentication is re-introduced, build it against the
 *     current schema with a new credentials table and updated_at columns.
 *
 * Throwing here prevents accidental mounting during development.
 */

'use strict';

throw new Error(
  '[FaciliPro] biometricAttendance.js is DEPRECATED and must not be loaded. ' +
  'The biometric_credentials table has been dropped from the schema. ' +
  'Delete this file or replace it with a new implementation.'
);

module.exports = null;
