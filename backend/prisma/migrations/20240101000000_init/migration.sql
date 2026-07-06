-- ─────────────────────────────────────────────────────────────────────────────
-- FaciliPro — Initial Prisma Migration
-- Migration: 20240101000000_init
-- Strategy: Additive only. No DROP TABLE / DROP COLUMN statements.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── Enums ────────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE "UserRole" AS ENUM ('admin','hr','accounts','manager','technician','client');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "EmployeeStatus" AS ENUM ('Active','Inactive','On Leave');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "EmployeeType" AS ENUM ('designated','non-designated');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ClientStatus" AS ENUM ('Active','Inactive','Pending','Expiring','Expired');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "MygateEventType" AS ENUM ('CHECK_IN','CHECK_OUT','VISITOR_ENTRY','VISITOR_EXIT');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "AttendanceStatus" AS ENUM ('Present','Absent','On Leave','Late');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "AttendanceSource" AS ENUM ('mygate','manual');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "SessionSource" AS ENUM ('mygate','manual');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "VerificationMethod" AS ENUM ('face','fingerprint','card','qr','manual','unknown');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ServiceRequestPriority" AS ENUM ('High','Medium','Low');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ServiceRequestStatus" AS ENUM ('Pending','Assigned','In Progress','Completed','Cancelled');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ContractStatus" AS ENUM ('active','expired');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "TaskStatus" AS ENUM ('Pending','Assigned','In Progress','Completed');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "TaskOutcome" AS ENUM ('Success','Failure');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "TaskSource" AS ENUM ('contract','service_request','manual');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "InvoiceStatus" AS ENUM ('Paid','Pending','Overdue','Cancelled');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "SalaryStatus" AS ENUM ('Paid','Pending');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "OfferLetterStatus" AS ENUM ('Drafted','Sent','Accepted','Rejected','Expired');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ContactEnquiryStatus" AS ENUM ('New','Read','Replied','Closed');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ContractRequestStatus" AS ENUM ('Pending','Approved','Rejected');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "VisitorType" AS ENUM ('visitor','vendor','technician','delivery','contractor');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "VisitorStatus" AS ENUM ('inside','exited','overstay');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "VisitSource" AS ENUM ('attendance','visitor_log');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ── Trigger function ──────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $func$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$func$ LANGUAGE plpgsql;

-- ── Sequences ─────────────────────────────────────────────────────────────────

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'seq_task_id') THEN
    CREATE SEQUENCE seq_task_id START 1025 INCREMENT 1 MINVALUE 1 NO MAXVALUE CACHE 1;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'seq_sr_id') THEN
    CREATE SEQUENCE seq_sr_id START 2025 INCREMENT 1 MINVALUE 1 NO MAXVALUE CACHE 1;
  END IF;
END $$;

-- ── users ─────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "users" (
  "id"            SERIAL          PRIMARY KEY,
  "name"          VARCHAR(150)    NOT NULL,
  "email"         VARCHAR(255)    NOT NULL,
  "password_hash" VARCHAR(255)    NOT NULL,
  "role"          "UserRole"      NOT NULL,
  "is_active"     BOOLEAN         NOT NULL DEFAULT TRUE,
  "created_at"    TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
  "updated_at"    TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "is_active" BOOLEAN NOT NULL DEFAULT TRUE;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='users' AND indexname='users_email_key') THEN
    CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
  END IF;
END $$;

-- ── employees ─────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "employees" (
  "id"                   VARCHAR(20)       PRIMARY KEY,
  "name"                 VARCHAR(150)      NOT NULL,
  "email"                VARCHAR(255),
  "phone"                VARCHAR(50),
  "department"           VARCHAR(100)      NOT NULL,
  "role"                 VARCHAR(100)      NOT NULL,
  "joined_date"          DATE,
  "status"               "EmployeeStatus"  NOT NULL DEFAULT 'Active',
  "created_at"           TIMESTAMPTZ       NOT NULL DEFAULT NOW(),
  "updated_at"           TIMESTAMPTZ       NOT NULL DEFAULT NOW(),
  "deleted_at"           TIMESTAMPTZ
);

ALTER TABLE "employees"
  ADD COLUMN IF NOT EXISTS "user_id"              INT,
  ADD COLUMN IF NOT EXISTS "employee_type"        "EmployeeType" NOT NULL DEFAULT 'non-designated',
  ADD COLUMN IF NOT EXISTS "designated_client_id" VARCHAR(20),
  ADD COLUMN IF NOT EXISTS "manager_user_id"      INT,
  ADD COLUMN IF NOT EXISTS "contract_start"       DATE,
  ADD COLUMN IF NOT EXISTS "contract_end"         DATE;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='employees' AND indexname='idx_employees_user_id') THEN
    CREATE INDEX "idx_employees_user_id" ON "employees"("user_id");
  END IF;
END $$;

-- ── clients ───────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "clients" (
  "id"             VARCHAR(20)    PRIMARY KEY,
  "name"           VARCHAR(200)   NOT NULL,
  "contact_person" VARCHAR(150),
  "email"          VARCHAR(255),
  "phone"          VARCHAR(50),
  "location"       VARCHAR(300),
  "contract_type"  VARCHAR(200),
  "services"       TEXT[],
  "contract_start" DATE,
  "contract_end"   DATE,
  "status"         "ClientStatus" NOT NULL DEFAULT 'Active',
  "created_at"     TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  "updated_at"     TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  "deleted_at"     TIMESTAMPTZ
);

ALTER TABLE "clients"
  ADD COLUMN IF NOT EXISTS "user_id"           INT,
  ADD COLUMN IF NOT EXISTS "manager_user_id"   INT,
  ADD COLUMN IF NOT EXISTS "site_address"      TEXT,
  ADD COLUMN IF NOT EXISTS "building_type"     VARCHAR(100) DEFAULT 'Residential',
  ADD COLUMN IF NOT EXISTS "total_units"       INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "shift_start_time"  VARCHAR(8) DEFAULT '09:00:00',
  ADD COLUMN IF NOT EXISTS "shift_end_time"    VARCHAR(8) DEFAULT '18:00:00',
  ADD COLUMN IF NOT EXISTS "site_timezone"     VARCHAR(60) DEFAULT 'Asia/Dubai',
  ADD COLUMN IF NOT EXISTS "mygate_society_id" VARCHAR(50);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='clients' AND indexname='idx_clients_society_id') THEN
    CREATE UNIQUE INDEX "idx_clients_society_id" ON "clients"("mygate_society_id")
      WHERE "mygate_society_id" IS NOT NULL;
  END IF;
END $$;

-- ── Foreign key: employees → clients ─────────────────────────────────────────

ALTER TABLE "employees"
  ADD COLUMN IF NOT EXISTS "designated_client_id" VARCHAR(20);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'fk_emp_designated_client' AND table_name = 'employees'
  ) THEN
    ALTER TABLE "employees" ADD CONSTRAINT "fk_emp_designated_client"
      FOREIGN KEY ("designated_client_id") REFERENCES "clients"("id") ON DELETE SET NULL;
  END IF;
END $$;

-- FK employees → users
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_user_id_fkey') THEN
    ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_manager_user_id_fkey') THEN
    ALTER TABLE "employees" ADD CONSTRAINT "employees_manager_user_id_fkey"
      FOREIGN KEY ("manager_user_id") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;

-- FK clients → users
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clients_user_id_fkey') THEN
    ALTER TABLE "clients" ADD CONSTRAINT "clients_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clients_manager_user_id_fkey') THEN
    ALTER TABLE "clients" ADD CONSTRAINT "clients_manager_user_id_fkey"
      FOREIGN KEY ("manager_user_id") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;

-- ── mygate_events ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "mygate_events" (
  "id"               SERIAL             PRIMARY KEY,
  "event_id"         VARCHAR(100)       NOT NULL,
  "event_type"       "MygateEventType"  NOT NULL,
  "occurred_at"      TIMESTAMPTZ        NOT NULL,
  "society_id"       VARCHAR(50)        NOT NULL,
  "gate_id"          VARCHAR(100)       NOT NULL,
  "gate_name"        VARCHAR(200),
  "raw_payload"      JSONB              NOT NULL,
  "processed"        BOOLEAN            NOT NULL DEFAULT FALSE,
  "processed_at"     TIMESTAMPTZ,
  "processing_error" TEXT,
  "unmapped"         BOOLEAN            NOT NULL DEFAULT FALSE,
  "duplicate_count"  INT                NOT NULL DEFAULT 0,
  "received_at"      TIMESTAMPTZ        NOT NULL DEFAULT NOW(),
  CONSTRAINT "uq_mygate_event_id" UNIQUE ("event_id")
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='mygate_events' AND indexname='idx_mge_event_type') THEN
    CREATE INDEX "idx_mge_event_type"  ON "mygate_events"("event_type");
    CREATE INDEX "idx_mge_occurred_at" ON "mygate_events"("occurred_at");
    CREATE INDEX "idx_mge_society"     ON "mygate_events"("society_id");
    CREATE INDEX "idx_mge_processed"   ON "mygate_events"("processed") WHERE "processed" = FALSE;
    CREATE INDEX "idx_mge_raw_payload" ON "mygate_events" USING GIN ("raw_payload");
  END IF;
END $$;

-- ── employee_mygate_mapping ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "employee_mygate_mapping" (
  "id"             SERIAL      PRIMARY KEY,
  "employee_id"    VARCHAR(20) NOT NULL,
  "mygate_user_id" VARCHAR(100) NOT NULL,
  "society_id"     VARCHAR(50) NOT NULL,
  "linked_at"      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "linked_by"      INT,
  "is_active"      BOOLEAN     NOT NULL DEFAULT TRUE,
  "notes"          TEXT,
  CONSTRAINT "uq_emp_mygate_employee" UNIQUE ("employee_id"),
  CONSTRAINT "uq_emp_mygate_user_id"  UNIQUE ("mygate_user_id")
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='employee_mygate_mapping_employee_id_fkey') THEN
    ALTER TABLE "employee_mygate_mapping"
      ADD CONSTRAINT "employee_mygate_mapping_employee_id_fkey"
        FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='employee_mygate_mapping_linked_by_fkey') THEN
    ALTER TABLE "employee_mygate_mapping"
      ADD CONSTRAINT "employee_mygate_mapping_linked_by_fkey"
        FOREIGN KEY ("linked_by") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='employee_mygate_mapping' AND indexname='idx_emm_employee_id') THEN
    CREATE INDEX "idx_emm_employee_id"    ON "employee_mygate_mapping"("employee_id");
    CREATE INDEX "idx_emm_mygate_user_id" ON "employee_mygate_mapping"("mygate_user_id");
    CREATE INDEX "idx_emm_society"        ON "employee_mygate_mapping"("society_id");
  END IF;
END $$;

-- ── attendance ────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "attendance" (
  "id"          SERIAL             PRIMARY KEY,
  "employee_id" VARCHAR(20),
  "date"        DATE               NOT NULL,
  "check_in"    VARCHAR(8),
  "check_out"   VARCHAR(8),
  "status"      "AttendanceStatus" NOT NULL DEFAULT 'Present',
  "notes"       TEXT,
  "created_at"  TIMESTAMPTZ        NOT NULL DEFAULT NOW(),
  "updated_at"  TIMESTAMPTZ        NOT NULL DEFAULT NOW(),
  UNIQUE ("employee_id", "date")
);

ALTER TABLE "attendance"
  ADD COLUMN IF NOT EXISTS "total_minutes"          INT,
  ADD COLUMN IF NOT EXISTS "total_duration_minutes" INT,
  ADD COLUMN IF NOT EXISTS "source"                 "AttendanceSource" NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS "first_mygate_event_id"  VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "validated_by"           INT,
  ADD COLUMN IF NOT EXISTS "validated_at"           TIMESTAMPTZ;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='attendance_employee_id_fkey') THEN
    ALTER TABLE "attendance" ADD CONSTRAINT "attendance_employee_id_fkey"
      FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='attendance_first_mygate_event_id_fkey') THEN
    ALTER TABLE "attendance" ADD CONSTRAINT "attendance_first_mygate_event_id_fkey"
      FOREIGN KEY ("first_mygate_event_id") REFERENCES "mygate_events"("event_id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='attendance_validated_by_fkey') THEN
    ALTER TABLE "attendance" ADD CONSTRAINT "attendance_validated_by_fkey"
      FOREIGN KEY ("validated_by") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='attendance' AND indexname='idx_att_source') THEN
    CREATE INDEX "idx_att_source" ON "attendance"("source");
    CREATE INDEX "idx_att_date"   ON "attendance"("date");
  END IF;
END $$;

-- ── attendance_sessions ───────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "attendance_sessions" (
  "id"            SERIAL      PRIMARY KEY,
  "attendance_id" INT,
  "employee_id"   VARCHAR(20),
  "date"          DATE        NOT NULL,
  "check_in"      TIMESTAMPTZ,
  "check_out"     TIMESTAMPTZ,
  "created_at"    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE "attendance_sessions"
  ADD COLUMN IF NOT EXISTS "check_in_lat"        DECIMAL(10,8),
  ADD COLUMN IF NOT EXISTS "check_in_lng"        DECIMAL(11,8),
  ADD COLUMN IF NOT EXISTS "check_in_address"    TEXT,
  ADD COLUMN IF NOT EXISTS "check_out_lat"       DECIMAL(10,8),
  ADD COLUMN IF NOT EXISTS "check_out_lng"       DECIMAL(11,8),
  ADD COLUMN IF NOT EXISTS "check_out_address"   TEXT,
  ADD COLUMN IF NOT EXISTS "mygate_event_id"     VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "gate_id"             VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "gate_name"           VARCHAR(200),
  ADD COLUMN IF NOT EXISTS "verification_method" "VerificationMethod",
  ADD COLUMN IF NOT EXISTS "verified"            BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS "source"              "SessionSource" NOT NULL DEFAULT 'mygate',
  ADD COLUMN IF NOT EXISTS "orphan_checkout"     BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "validated_by"        INT,
  ADD COLUMN IF NOT EXISTS "validated_at"        TIMESTAMPTZ;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='attendance_sessions_attendance_id_fkey') THEN
    ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_attendance_id_fkey"
      FOREIGN KEY ("attendance_id") REFERENCES "attendance"("id") ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='attendance_sessions_employee_id_fkey') THEN
    ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_employee_id_fkey"
      FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='attendance_sessions_mygate_event_id_fkey') THEN
    ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_mygate_event_id_fkey"
      FOREIGN KEY ("mygate_event_id") REFERENCES "mygate_events"("event_id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='attendance_sessions_validated_by_fkey') THEN
    ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_validated_by_fkey"
      FOREIGN KEY ("validated_by") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='attendance_sessions' AND indexname='idx_att_sessions_emp_date') THEN
    CREATE INDEX "idx_att_sessions_emp_date"     ON "attendance_sessions"("employee_id", "date");
    CREATE INDEX "idx_att_sessions_mygate_event" ON "attendance_sessions"("mygate_event_id");
    CREATE INDEX "idx_att_sessions_gate_id"      ON "attendance_sessions"("gate_id");
    CREATE INDEX "idx_att_sessions_source"       ON "attendance_sessions"("source");
    CREATE INDEX "idx_att_sess_orphan"           ON "attendance_sessions"("orphan_checkout")
      WHERE "orphan_checkout" = TRUE;
  END IF;
END $$;

-- ── manager_client_assignments ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "manager_client_assignments" (
  "manager_user_id" INT         NOT NULL,
  "client_id"       VARCHAR(20) NOT NULL,
  "assigned_date"   DATE        NOT NULL DEFAULT CURRENT_DATE,
  "is_primary"      BOOLEAN     NOT NULL DEFAULT TRUE,
  PRIMARY KEY ("manager_user_id", "client_id")
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='manager_client_assignments_manager_user_id_fkey') THEN
    ALTER TABLE "manager_client_assignments"
      ADD CONSTRAINT "manager_client_assignments_manager_user_id_fkey"
        FOREIGN KEY ("manager_user_id") REFERENCES "users"("id") ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='manager_client_assignments_client_id_fkey') THEN
    ALTER TABLE "manager_client_assignments"
      ADD CONSTRAINT "manager_client_assignments_client_id_fkey"
        FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE;
  END IF;
END $$;

-- ── service_requests ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "service_requests" (
  "id"             VARCHAR(20)               PRIMARY KEY,
  "client_id"      VARCHAR(20),
  "service_type"   VARCHAR(100)              NOT NULL,
  "description"    TEXT,
  "priority"       "ServiceRequestPriority"  NOT NULL DEFAULT 'Medium',
  "status"         "ServiceRequestStatus"    NOT NULL DEFAULT 'Pending',
  "outcome"        "TaskOutcome",
  "requested_date" TIMESTAMPTZ               NOT NULL DEFAULT NOW(),
  "created_at"     TIMESTAMPTZ               NOT NULL DEFAULT NOW(),
  "updated_at"     TIMESTAMPTZ               NOT NULL DEFAULT NOW(),
  "deleted_at"     TIMESTAMPTZ
);

ALTER TABLE "service_requests"
  ADD COLUMN IF NOT EXISTS "submitted_by_client"  BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "client_rating"        INT,
  ADD COLUMN IF NOT EXISTS "client_feedback"      TEXT,
  ADD COLUMN IF NOT EXISTS "estimated_completion" DATE,
  ADD COLUMN IF NOT EXISTS "manager_validated_at" TIMESTAMPTZ;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='service_requests_client_id_fkey') THEN
    ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_client_id_fkey"
      FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL;
  END IF;
END $$;

-- ── contracts ─────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "contracts" (
  "id"            VARCHAR(30)      PRIMARY KEY,
  "client_id"     VARCHAR(20),
  "start_date"    DATE             NOT NULL,
  "end_date"      DATE             NOT NULL,
  "service_scope" TEXT,
  "sla_terms"     TEXT,
  "status"        "ContractStatus" NOT NULL DEFAULT 'active',
  "created_at"    TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  "updated_at"    TIMESTAMPTZ      NOT NULL DEFAULT NOW()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='contracts_client_id_fkey') THEN
    ALTER TABLE "contracts" ADD CONSTRAINT "contracts_client_id_fkey"
      FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='contracts' AND indexname='idx_contracts_client_id') THEN
    CREATE INDEX "idx_contracts_client_id" ON "contracts"("client_id");
    CREATE INDEX "idx_contracts_status"    ON "contracts"("status");
  END IF;
END $$;

-- ── contract_technicians ──────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "contract_technicians" (
  "id"            SERIAL      PRIMARY KEY,
  "contract_id"   VARCHAR(30) NOT NULL,
  "technician_id" VARCHAR(20) NOT NULL,
  "assigned_at"   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE ("contract_id", "technician_id")
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='contract_technicians_contract_id_fkey') THEN
    ALTER TABLE "contract_technicians" ADD CONSTRAINT "contract_technicians_contract_id_fkey"
      FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='contract_technicians_technician_id_fkey') THEN
    ALTER TABLE "contract_technicians" ADD CONSTRAINT "contract_technicians_technician_id_fkey"
      FOREIGN KEY ("technician_id") REFERENCES "employees"("id") ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='contract_technicians' AND indexname='idx_ct_contract_id') THEN
    CREATE INDEX "idx_ct_contract_id"   ON "contract_technicians"("contract_id");
    CREATE INDEX "idx_ct_technician_id" ON "contract_technicians"("technician_id");
  END IF;
END $$;

-- ── tasks ─────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "tasks" (
  "id"                 VARCHAR(20)  PRIMARY KEY,
  "request_id"         VARCHAR(20),
  "technician_id"      VARCHAR(20),
  "client_id"          VARCHAR(20),
  "contract_id"        VARCHAR(30),
  "service_request_id" VARCHAR(20),
  "service_type"       VARCHAR(100),
  "start_date"         DATE,
  "completion_date"    DATE,
  "status"             "TaskStatus"  NOT NULL DEFAULT 'Pending',
  "outcome"            "TaskOutcome",
  "progress"           INT           NOT NULL DEFAULT 0,
  "notes"              TEXT,
  "assigned_by"        VARCHAR(50),
  "updated_by"         VARCHAR(50),
  "proof_url"          TEXT,
  "proof_notes"        TEXT,
  "source"             "TaskSource"  NOT NULL DEFAULT 'manual',
  "created_at"         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  "updated_at"         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  "deleted_at"         TIMESTAMPTZ
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='tasks_technician_id_fkey') THEN
    ALTER TABLE "tasks" ADD CONSTRAINT "tasks_technician_id_fkey"
      FOREIGN KEY ("technician_id") REFERENCES "employees"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='tasks_client_id_fkey') THEN
    ALTER TABLE "tasks" ADD CONSTRAINT "tasks_client_id_fkey"
      FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='tasks_contract_id_fkey') THEN
    ALTER TABLE "tasks" ADD CONSTRAINT "tasks_contract_id_fkey"
      FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='tasks_service_request_id_fkey') THEN
    ALTER TABLE "tasks" ADD CONSTRAINT "tasks_service_request_id_fkey"
      FOREIGN KEY ("service_request_id") REFERENCES "service_requests"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='tasks_request_id_fkey') THEN
    ALTER TABLE "tasks" ADD CONSTRAINT "tasks_request_id_fkey"
      FOREIGN KEY ("request_id") REFERENCES "service_requests"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='tasks' AND indexname='idx_tasks_contract_id') THEN
    CREATE INDEX "idx_tasks_contract_id"        ON "tasks"("contract_id");
    CREATE INDEX "idx_tasks_service_request_id" ON "tasks"("service_request_id");
    CREATE INDEX "idx_tasks_source"             ON "tasks"("source");
    CREATE INDEX "idx_tasks_status"             ON "tasks"("status");
    CREATE INDEX "idx_tasks_technician_id"      ON "tasks"("technician_id");
    CREATE INDEX "idx_tasks_created_at"         ON "tasks"("created_at" DESC);
  END IF;
END $$;

-- ── inventory ─────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "inventory" (
  "id"           VARCHAR(20)  PRIMARY KEY,
  "name"         VARCHAR(200) NOT NULL,
  "category"     VARCHAR(100) NOT NULL,
  "quantity"     INT          NOT NULL DEFAULT 0,
  "min_quantity" INT          NOT NULL DEFAULT 0,
  "supplier"     VARCHAR(200),
  "unit"         VARCHAR(50)  NOT NULL DEFAULT 'pcs',
  "last_updated" DATE         NOT NULL DEFAULT CURRENT_DATE,
  "created_at"   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  "updated_at"   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  "deleted_at"   TIMESTAMPTZ
);

-- ── invoices ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "invoices" (
  "id"                  VARCHAR(20)    PRIMARY KEY,
  "client_id"           VARCHAR(20),
  "service_description" TEXT,
  "amount"              DECIMAL(12,2)  NOT NULL,
  "status"              "InvoiceStatus" NOT NULL DEFAULT 'Pending',
  "invoice_date"        DATE           NOT NULL DEFAULT CURRENT_DATE,
  "due_date"            DATE,
  "paid_date"           DATE,
  "created_at"          TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  "updated_at"          TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  "deleted_at"          TIMESTAMPTZ
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='invoices_client_id_fkey') THEN
    ALTER TABLE "invoices" ADD CONSTRAINT "invoices_client_id_fkey"
      FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL;
  END IF;
END $$;

-- ── salary ────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "salary" (
  "id"          SERIAL         PRIMARY KEY,
  "employee_id" VARCHAR(20),
  "month"       VARCHAR(20)    NOT NULL,
  "basic"       DECIMAL(10,2)  NOT NULL DEFAULT 0,
  "allowances"  DECIMAL(10,2)  NOT NULL DEFAULT 0,
  "overtime"    DECIMAL(10,2)  NOT NULL DEFAULT 0,
  "deductions"  DECIMAL(10,2)  NOT NULL DEFAULT 0,
  "pay_date"    DATE,
  "status"      "SalaryStatus" NOT NULL DEFAULT 'Pending',
  "created_at"  TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  "updated_at"  TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  UNIQUE ("employee_id", "month")
);

ALTER TABLE "salary"
  ADD COLUMN IF NOT EXISTS "manager_approved"    BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "manager_approved_by" INT,
  ADD COLUMN IF NOT EXISTS "manager_approved_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "manager_notes"       TEXT;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='salary_employee_id_fkey') THEN
    ALTER TABLE "salary" ADD CONSTRAINT "salary_employee_id_fkey"
      FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='salary_manager_approved_by_fkey') THEN
    ALTER TABLE "salary" ADD CONSTRAINT "salary_manager_approved_by_fkey"
      FOREIGN KEY ("manager_approved_by") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;

-- ── offer_letters ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "offer_letters" (
  "id"             VARCHAR(20)        PRIMARY KEY,
  "candidate_name" VARCHAR(150)       NOT NULL,
  "position"       VARCHAR(150)       NOT NULL,
  "department"     VARCHAR(100),
  "salary_offered" DECIMAL(10,2),
  "joining_date"   DATE,
  "issued_date"    DATE               NOT NULL DEFAULT CURRENT_DATE,
  "status"         "OfferLetterStatus" NOT NULL DEFAULT 'Drafted',
  "valid_till"     DATE,
  "notes"          TEXT,
  "issued_by"      INT,
  "created_at"     TIMESTAMPTZ        NOT NULL DEFAULT NOW(),
  "updated_at"     TIMESTAMPTZ        NOT NULL DEFAULT NOW()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='offer_letters_issued_by_fkey') THEN
    ALTER TABLE "offer_letters" ADD CONSTRAINT "offer_letters_issued_by_fkey"
      FOREIGN KEY ("issued_by") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;

-- ── support_contacts ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "support_contacts" (
  "id"           SERIAL      PRIMARY KEY,
  "name"         VARCHAR(150) NOT NULL,
  "role"         VARCHAR(100),
  "department"   VARCHAR(100),
  "phone"        VARCHAR(50),
  "email"        VARCHAR(255),
  "availability" VARCHAR(100),
  "is_active"    BOOLEAN     NOT NULL DEFAULT TRUE,
  "created_at"   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at"   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── contact_enquiries ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "contact_enquiries" (
  "id"         SERIAL                  PRIMARY KEY,
  "name"       VARCHAR(150)            NOT NULL,
  "phone"      VARCHAR(50),
  "email"      VARCHAR(255),
  "service"    VARCHAR(150),
  "message"    TEXT,
  "status"     "ContactEnquiryStatus"  NOT NULL DEFAULT 'New',
  "created_at" TIMESTAMPTZ             NOT NULL DEFAULT NOW()
);

-- ── contract_requests ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "contract_requests" (
  "id"           SERIAL                  PRIMARY KEY,
  "client_id"    VARCHAR(20)             NOT NULL,
  "services"     TEXT[]                  NOT NULL,
  "message"      TEXT,
  "status"       "ContractRequestStatus" NOT NULL DEFAULT 'Pending',
  "reviewed_by"  INT,
  "reviewed_at"  TIMESTAMPTZ,
  "review_notes" TEXT,
  "created_at"   TIMESTAMPTZ             NOT NULL DEFAULT NOW(),
  "updated_at"   TIMESTAMPTZ             NOT NULL DEFAULT NOW()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='contract_requests_client_id_fkey') THEN
    ALTER TABLE "contract_requests" ADD CONSTRAINT "contract_requests_client_id_fkey"
      FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='contract_requests_reviewed_by_fkey') THEN
    ALTER TABLE "contract_requests" ADD CONSTRAINT "contract_requests_reviewed_by_fkey"
      FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='contract_requests' AND indexname='idx_cr_client_id') THEN
    CREATE INDEX "idx_cr_client_id" ON "contract_requests"("client_id");
    CREATE INDEX "idx_cr_status"    ON "contract_requests"("status");
  END IF;
END $$;

-- ── visitor_logs ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "visitor_logs" (
  "id"             SERIAL          PRIMARY KEY,
  "entry_event_id" VARCHAR(100),
  "exit_event_id"  VARCHAR(100),
  "client_id"      VARCHAR(20),
  "task_id"        VARCHAR(20),
  "visitor_name"   VARCHAR(200)    NOT NULL,
  "visitor_phone"  VARCHAR(50),
  "visitor_type"   "VisitorType"   NOT NULL,
  "society_id"     VARCHAR(50)     NOT NULL,
  "gate_id"        VARCHAR(100)    NOT NULL,
  "gate_name"      VARCHAR(200),
  "host_flat_id"   VARCHAR(100),
  "host_name"      VARCHAR(200),
  "purpose"        TEXT,
  "vehicle_number" VARCHAR(30),
  "photo_url"      TEXT,
  "mygate_pass_id" VARCHAR(100),
  "approved_by"    VARCHAR(100),
  "entry_at"       TIMESTAMPTZ,
  "exit_at"        TIMESTAMPTZ,
  "status"         "VisitorStatus" NOT NULL DEFAULT 'inside',
  "created_at"     TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
  "updated_at"     TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='visitor_logs_entry_event_id_fkey') THEN
    ALTER TABLE "visitor_logs" ADD CONSTRAINT "visitor_logs_entry_event_id_fkey"
      FOREIGN KEY ("entry_event_id") REFERENCES "mygate_events"("event_id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='visitor_logs_exit_event_id_fkey') THEN
    ALTER TABLE "visitor_logs" ADD CONSTRAINT "visitor_logs_exit_event_id_fkey"
      FOREIGN KEY ("exit_event_id") REFERENCES "mygate_events"("event_id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='visitor_logs_client_id_fkey') THEN
    ALTER TABLE "visitor_logs" ADD CONSTRAINT "visitor_logs_client_id_fkey"
      FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='visitor_logs_task_id_fkey') THEN
    ALTER TABLE "visitor_logs" ADD CONSTRAINT "visitor_logs_task_id_fkey"
      FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='visitor_logs' AND indexname='idx_vl_client_id') THEN
    CREATE INDEX "idx_vl_client_id"    ON "visitor_logs"("client_id");
    CREATE INDEX "idx_vl_entry_at"     ON "visitor_logs"("entry_at");
    CREATE INDEX "idx_vl_visitor_type" ON "visitor_logs"("visitor_type");
    CREATE INDEX "idx_vl_status"       ON "visitor_logs"("status");
    CREATE INDEX "idx_vl_mygate_pass"  ON "visitor_logs"("mygate_pass_id") WHERE "mygate_pass_id" IS NOT NULL;
    CREATE INDEX "idx_vl_task_id"      ON "visitor_logs"("task_id") WHERE "task_id" IS NOT NULL;
  END IF;
END $$;

-- ── technician_site_visits ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "technician_site_visits" (
  "id"                    SERIAL        PRIMARY KEY,
  "employee_id"           VARCHAR(20),
  "visitor_log_id"        INT,
  "attendance_session_id" INT,
  "task_id"               VARCHAR(20),
  "client_id"             VARCHAR(20),
  "society_id"            VARCHAR(50)   NOT NULL,
  "gate_id"               VARCHAR(100)  NOT NULL,
  "gate_name"             VARCHAR(200),
  "arrived_at"            TIMESTAMPTZ   NOT NULL,
  "departed_at"           TIMESTAMPTZ,
  "visit_source"          "VisitSource" NOT NULL,
  "created_at"            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  "updated_at"            TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='technician_site_visits_employee_id_fkey') THEN
    ALTER TABLE "technician_site_visits" ADD CONSTRAINT "technician_site_visits_employee_id_fkey"
      FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='technician_site_visits_visitor_log_id_fkey') THEN
    ALTER TABLE "technician_site_visits" ADD CONSTRAINT "technician_site_visits_visitor_log_id_fkey"
      FOREIGN KEY ("visitor_log_id") REFERENCES "visitor_logs"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='technician_site_visits_attendance_session_id_fkey') THEN
    ALTER TABLE "technician_site_visits" ADD CONSTRAINT "technician_site_visits_attendance_session_id_fkey"
      FOREIGN KEY ("attendance_session_id") REFERENCES "attendance_sessions"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='technician_site_visits_task_id_fkey') THEN
    ALTER TABLE "technician_site_visits" ADD CONSTRAINT "technician_site_visits_task_id_fkey"
      FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='technician_site_visits_client_id_fkey') THEN
    ALTER TABLE "technician_site_visits" ADD CONSTRAINT "technician_site_visits_client_id_fkey"
      FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SetNull;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='technician_site_visits' AND indexname='idx_tsv_employee_id') THEN
    CREATE INDEX "idx_tsv_employee_id" ON "technician_site_visits"("employee_id");
    CREATE INDEX "idx_tsv_task_id"     ON "technician_site_visits"("task_id");
    CREATE INDEX "idx_tsv_client_id"   ON "technician_site_visits"("client_id");
    CREATE INDEX "idx_tsv_arrived_at"  ON "technician_site_visits"("arrived_at");
  END IF;
END $$;

-- ── app_settings ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "app_settings" (
  "key"        VARCHAR(100) PRIMARY KEY,
  "value"      JSONB        NOT NULL,
  "updated_at" TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ── revoked_tokens ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "revoked_tokens" (
  "jti"        VARCHAR(36)  PRIMARY KEY,
  "user_id"    INT          NOT NULL,
  "revoked_at" TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  "expires_at" TIMESTAMPTZ  NOT NULL
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='revoked_tokens_user_id_fkey') THEN
    ALTER TABLE "revoked_tokens" ADD CONSTRAINT "revoked_tokens_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='revoked_tokens' AND indexname='idx_revoked_tokens_expires') THEN
    CREATE INDEX "idx_revoked_tokens_expires" ON "revoked_tokens"("expires_at");
  END IF;
END $$;

-- ── audit_logs ────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id"          SERIAL      PRIMARY KEY,
  "action"      VARCHAR(50) NOT NULL,
  "entity_type" VARCHAR(50) NOT NULL,
  "entity_id"   INT,
  "user_id"     INT,
  "changes"     JSONB,
  "ip_address"  VARCHAR(45),
  "created_at"  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='audit_logs_user_id_fkey') THEN
    ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='audit_logs' AND indexname='idx_audit_entity') THEN
    CREATE INDEX "idx_audit_entity"  ON "audit_logs"("entity_type", "entity_id");
    CREATE INDEX "idx_audit_user"    ON "audit_logs"("user_id");
    CREATE INDEX "idx_audit_created" ON "audit_logs"("created_at");
  END IF;
END $$;

-- ── notifications ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "notifications" (
  "id"          SERIAL       PRIMARY KEY,
  "user_id"     INT          NOT NULL,
  "type"        VARCHAR(50)  NOT NULL,
  "title"       VARCHAR(255) NOT NULL,
  "message"     TEXT         NOT NULL,
  "entity_type" VARCHAR(50),
  "entity_id"   INT,
  "is_read"     BOOLEAN      NOT NULL DEFAULT FALSE,
  "created_at"  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='notifications_user_id_fkey') THEN
    ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='notifications' AND indexname='idx_notifications_user') THEN
    CREATE INDEX "idx_notifications_user"    ON "notifications"("user_id", "is_read");
    CREATE INDEX "idx_notifications_created" ON "notifications"("created_at");
  END IF;
END $$;

-- ── updated_at triggers ───────────────────────────────────────────────────────

DO $$ DECLARE
  t TEXT;
  tables TEXT[] := ARRAY[
    'users','employees','clients','attendance','service_requests',
    'tasks','inventory','invoices','salary','offer_letters',
    'support_contacts','visitor_logs','technician_site_visits',
    'contracts','contract_requests','app_settings'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS set_updated_at ON %I', t);
    EXECUTE format(
      'CREATE TRIGGER set_updated_at BEFORE UPDATE ON %I
       FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()', t
    );
  END LOOP;
END $$;

-- ── Soft-delete indexes ───────────────────────────────────────────────────────

DO $$ DECLARE
  t TEXT;
  tables TEXT[] := ARRAY['employees','clients','tasks','inventory','invoices','service_requests'];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS idx_%s_deleted ON %I(deleted_at) WHERE deleted_at IS NULL', t, t
    );
  END LOOP;
END $$;
