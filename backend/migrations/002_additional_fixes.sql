-- =============================================================================
-- FaciliPro — Migration 002: Additional Schema & Index Fixes
-- =============================================================================
-- Run AFTER migration 001. All statements are idempotent.
--
-- Fixes:
--   [DASH-1] Dashboard queries now respect deleted_at — no schema change needed
--            (query-layer fix only; schema already has deleted_at columns)
--   [IDX-1]  Add composite index on attendance (employee_id, date DESC) for
--            the most common query pattern in attendance routes
--   [IDX-2]  Add index on tasks(deleted_at) to accelerate soft-delete filters
--   [IDX-3]  Add index on service_requests(deleted_at)
--   [IDX-4]  Add index on notifications(user_id, is_read, created_at DESC)
--            to accelerate the unread notification count sub-query
--   [IDX-5]  Add index on revoked_tokens(expires_at) for cleanup query
--   [CLEAN]  Purge already-expired revoked tokens to keep the table lean
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- [IDX-1]  Composite attendance lookup index
--          Pattern: WHERE employee_id = $1 AND date = $2  (most common)
--          Pattern: WHERE employee_id = $1 ORDER BY date DESC (history)
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_attendance_emp_date_desc
  ON attendance(employee_id, date DESC);

-- ---------------------------------------------------------------------------
-- [IDX-2]  Partial index: active (non-deleted) tasks
--          All task list queries now filter deleted_at IS NULL
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_tasks_active
  ON tasks(client_id, status, created_at DESC)
  WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- [IDX-3]  Partial index: active service requests
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_sr_active
  ON service_requests(client_id, status, requested_date DESC)
  WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- [IDX-4]  Notifications: unread count + paginated list
--          Pattern: WHERE user_id = $1 AND is_read = FALSE
--          Pattern: WHERE user_id = $1 ORDER BY created_at DESC
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON notifications(user_id, is_read, created_at DESC);

-- ---------------------------------------------------------------------------
-- [IDX-5]  Revoked tokens cleanup: WHERE expires_at < NOW()
--          Already exists from setup.js but ensure it's present
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires
  ON revoked_tokens(expires_at);

-- ---------------------------------------------------------------------------
-- [CLEAN]  Purge expired revoked tokens
--          These tokens cannot be replayed anyway (JWT expiry check fires first).
--          Keeps the blocklist table small after long uptime periods.
-- ---------------------------------------------------------------------------
DELETE FROM revoked_tokens WHERE expires_at < NOW();

-- ---------------------------------------------------------------------------
-- [IDX-6]  Manager/employee assignment lookups
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_employees_manager
  ON employees(manager_user_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_employees_client
  ON employees(designated_client_id)
  WHERE deleted_at IS NULL AND designated_client_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- [IDX-7]  Contract technicians — often queried by technician to find contracts
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_ct_technician_contract
  ON contract_technicians(technician_id, contract_id);

COMMIT;
