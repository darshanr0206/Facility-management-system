-- =============================================================================
-- FaciliPro — Migration 001: Production Readiness Fixes
-- =============================================================================
-- Safe to run on any existing database. All statements are idempotent.
-- Run BEFORE deploying the updated application code.
--
-- Fixes:
--   [C-1] Add attendance.updated_at  → eliminates trigger crash
--   [C-3] Drop biometric_credentials → eliminates dead-table references
--   [C-4] Add trigger to app_settings
--   [C-5] Add trigger to contract_requests
--   [H-8] Add trigger to contracts
--   [H-1] Back-fill attendance.updated_at for existing rows
--   [M-5] Document pool SSL requirement (app-level change, see pool.js)
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- [C-1]  Add updated_at to attendance table
--        Root cause of: "record 'new' has no field 'updated_at'" trigger crash
-- ---------------------------------------------------------------------------
ALTER TABLE attendance
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Back-fill so existing rows are consistent
UPDATE attendance
  SET updated_at = created_at
  WHERE updated_at IS NULL;

-- Re-create the trigger now that the column exists
DROP TRIGGER IF EXISTS set_updated_at ON attendance;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON attendance
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- [C-4]  Add updated_at trigger to app_settings
--        (column already exists, trigger was never wired)
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS set_updated_at ON app_settings;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON app_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- [C-5]  Add updated_at trigger to contract_requests
--        (column already exists, trigger was never wired)
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS set_updated_at ON contract_requests;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON contract_requests
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- [H-8]  Add updated_at trigger to contracts
--        (column already exists, trigger was never wired)
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS set_updated_at ON contracts;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON contracts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- [C-3]  Remove biometric_credentials definitively
--        setup.js already drops it, but this ensures it's gone on any DB
--        that may have been partially migrated.
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS biometric_credentials CASCADE;

-- ---------------------------------------------------------------------------
-- [VERIFY]  Confirm attendance now has updated_at
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'attendance' AND column_name = 'updated_at'
  ) THEN
    RAISE EXCEPTION 'MIGRATION FAILED: attendance.updated_at still missing';
  END IF;
  RAISE NOTICE 'Migration 001 verified: attendance.updated_at present';
END $$;

COMMIT;

-- =============================================================================
-- Post-migration verification queries (run manually to confirm)
-- =============================================================================
-- SELECT trigger_name, event_object_table
-- FROM information_schema.triggers
-- WHERE trigger_name = 'set_updated_at'
-- ORDER BY event_object_table;
--
-- Expected tables with set_updated_at trigger after this migration:
--   attendance, app_settings, contract_requests, contracts,
--   employees, clients, service_requests, tasks, inventory,
--   invoices, salary, offer_letters, support_contacts,
--   visitor_logs, technician_site_visits
-- =============================================================================
