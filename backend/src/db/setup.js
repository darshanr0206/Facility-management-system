/**
 * FaciliPro — Single Setup Script
 * ════════════════════════════════
 * One file. One command. Does everything.
 * Fully idempotent — safe to re-run on any existing database.
 *
 * Run modes:
 *   node src/db/setup.js            → migrate + seed (default)
 *   node src/db/setup.js --migrate  → schema only, no seed data
 *   node src/db/setup.js --seed     → seed only (schema must exist)
 *   node src/db/setup.js --reset    → DROP all + full setup (dev only)
 *
 * Demo credentials (all passwords: FaciliPro@2026)
 *   admin@facilipro.com    → Admin
 *   manager@facilipro.com  → Manager
 *   employee@facilipro.com → Employee
 *   client@facilipro.com   → Client
 */

'use strict';
require('dotenv').config();
const pool   = require('./pool');
const bcrypt = require('bcryptjs');

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 1 — Foundation tables (users, employees, clients)
// ─────────────────────────────────────────────────────────────────────────────
async function phase1_foundation(client) {
  console.log('  [1/4] Foundation tables…');

  await client.query(`
    CREATE OR REPLACE FUNCTION update_updated_at_column()
    RETURNS TRIGGER AS $func$
    BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
    $func$ LANGUAGE plpgsql;
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS users (
      id            SERIAL       PRIMARY KEY,
      name          VARCHAR(150) NOT NULL,
      email         VARCHAR(255) UNIQUE NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      role          VARCHAR(50)  NOT NULL,
      is_active     BOOLEAN      DEFAULT TRUE,
      created_at    TIMESTAMPTZ  DEFAULT NOW(),
      updated_at    TIMESTAMPTZ  DEFAULT NOW()
    );
  `);
  await client.query(`
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check
      CHECK (role IN ('admin','hr','accounts','manager','technician','client'));
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS employees (
      id           VARCHAR(20)  PRIMARY KEY,
      name         VARCHAR(150) NOT NULL,
      email        VARCHAR(255),
      phone        VARCHAR(50),
      department   VARCHAR(100) NOT NULL,
      role         VARCHAR(100) NOT NULL,
      joined_date  DATE,
      status       VARCHAR(30)  DEFAULT 'Active'
                   CHECK (status IN ('Active','Inactive','On Leave')),
      created_at   TIMESTAMPTZ  DEFAULT NOW(),
      updated_at   TIMESTAMPTZ  DEFAULT NOW()
    );
  `);
  await client.query(`
    ALTER TABLE employees
      ADD COLUMN IF NOT EXISTS user_id              INT         REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS employee_type        VARCHAR(20) DEFAULT 'non-designated'
                                                    CHECK (employee_type IN ('designated','non-designated')),
      ADD COLUMN IF NOT EXISTS designated_client_id VARCHAR(20),
      ADD COLUMN IF NOT EXISTS manager_user_id      INT         REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS contract_start       DATE,
      ADD COLUMN IF NOT EXISTS contract_end         DATE;
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_employees_user_id ON employees(user_id);`);

  await client.query(`
    CREATE TABLE IF NOT EXISTS clients (
      id             VARCHAR(20)  PRIMARY KEY,
      name           VARCHAR(200) NOT NULL,
      contact_person VARCHAR(150),
      email          VARCHAR(255),
      phone          VARCHAR(50),
      location       VARCHAR(300),
      contract_type  VARCHAR(200),
      services       TEXT[],
      contract_start DATE,
      contract_end   DATE,
      status         VARCHAR(20)  DEFAULT 'Active'
                     CHECK (status IN ('Active','Inactive','Pending','Expiring','Expired')),
      created_at     TIMESTAMPTZ  DEFAULT NOW(),
      updated_at     TIMESTAMPTZ  DEFAULT NOW()
    );
  `);
  await client.query(`
    ALTER TABLE clients
      ADD COLUMN IF NOT EXISTS user_id           INT          REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS manager_user_id   INT          REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS site_address      TEXT,
      ADD COLUMN IF NOT EXISTS building_type     VARCHAR(100) DEFAULT 'Residential',
      ADD COLUMN IF NOT EXISTS total_units       INT          DEFAULT 0,
      ADD COLUMN IF NOT EXISTS shift_start_time  TIME         DEFAULT '09:00:00',
      ADD COLUMN IF NOT EXISTS shift_end_time    TIME         DEFAULT '18:00:00',
      ADD COLUMN IF NOT EXISTS site_timezone     VARCHAR(60)  DEFAULT 'Asia/Dubai',
      ADD COLUMN IF NOT EXISTS mygate_society_id VARCHAR(50);
  `);
  await client.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_society_id
      ON clients(mygate_society_id) WHERE mygate_society_id IS NOT NULL;
  `);
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_name = 'fk_emp_designated_client' AND table_name = 'employees'
      ) THEN
        ALTER TABLE employees ADD CONSTRAINT fk_emp_designated_client
          FOREIGN KEY (designated_client_id) REFERENCES clients(id) ON DELETE SET NULL;
      END IF;
    END $$;
  `);
  console.log('    ✓ users, employees, clients');
}

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 2 — MyGate tables
// ─────────────────────────────────────────────────────────────────────────────
async function phase2_mygate(client) {
  console.log('  [2/4] MyGate tables…');

  await client.query(`
    CREATE TABLE IF NOT EXISTS mygate_events (
      id               SERIAL       PRIMARY KEY,
      event_id         VARCHAR(100) NOT NULL,
      event_type       VARCHAR(30)  NOT NULL
                       CHECK (event_type IN ('CHECK_IN','CHECK_OUT','VISITOR_ENTRY','VISITOR_EXIT')),
      occurred_at      TIMESTAMPTZ  NOT NULL,
      society_id       VARCHAR(50)  NOT NULL,
      gate_id          VARCHAR(100) NOT NULL,
      gate_name        VARCHAR(200),
      raw_payload      JSONB        NOT NULL,
      processed        BOOLEAN      DEFAULT FALSE,
      processed_at     TIMESTAMPTZ,
      processing_error TEXT,
      unmapped         BOOLEAN      DEFAULT FALSE,
      duplicate_count  INT          DEFAULT 0,
      received_at      TIMESTAMPTZ  DEFAULT NOW(),
      CONSTRAINT uq_mygate_event_id UNIQUE (event_id)
    );
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_mge_event_type  ON mygate_events(event_type);
    CREATE INDEX IF NOT EXISTS idx_mge_occurred_at ON mygate_events(occurred_at);
    CREATE INDEX IF NOT EXISTS idx_mge_society     ON mygate_events(society_id);
    CREATE INDEX IF NOT EXISTS idx_mge_processed   ON mygate_events(processed) WHERE processed = FALSE;
    CREATE INDEX IF NOT EXISTS idx_mge_raw_payload ON mygate_events USING GIN (raw_payload);
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS employee_mygate_mapping (
      id             SERIAL       PRIMARY KEY,
      employee_id    VARCHAR(20)  NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      mygate_user_id VARCHAR(100) NOT NULL,
      society_id     VARCHAR(50)  NOT NULL,
      linked_at      TIMESTAMPTZ  DEFAULT NOW(),
      linked_by      INT          REFERENCES users(id) ON DELETE SET NULL,
      is_active      BOOLEAN      DEFAULT TRUE,
      notes          TEXT,
      CONSTRAINT uq_emp_mygate_employee UNIQUE (employee_id),
      CONSTRAINT uq_emp_mygate_user_id  UNIQUE (mygate_user_id)
    );
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_emm_employee_id    ON employee_mygate_mapping(employee_id);
    CREATE INDEX IF NOT EXISTS idx_emm_mygate_user_id ON employee_mygate_mapping(mygate_user_id);
    CREATE INDEX IF NOT EXISTS idx_emm_society        ON employee_mygate_mapping(society_id);
  `);
  // Idempotent constraint guards — ensure both UNIQUE constraints exist on
  // databases created before they were added to the CREATE TABLE statement.
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_emp_mygate_user_id' AND conrelid = 'employee_mygate_mapping'::regclass
      ) THEN
        ALTER TABLE employee_mygate_mapping ADD CONSTRAINT uq_emp_mygate_user_id UNIQUE (mygate_user_id);
      END IF;
    END $$;
  `);
  console.log('    ✓ mygate_events, employee_mygate_mapping');
}

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 3 — All operational tables + contracts + tasks
// ─────────────────────────────────────────────────────────────────────────────
async function phase3_operational(client) {
  console.log('  [3/4] Operational tables…');

  // ── ID sequences — created first so they exist even if later steps fail ───────────
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'seq_task_id') THEN
        CREATE SEQUENCE seq_task_id START 1025 INCREMENT 1 MINVALUE 1 NO MAXVALUE CACHE 1;
      END IF;
    END $$;
  `);
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'seq_sr_id') THEN
        CREATE SEQUENCE seq_sr_id START 2025 INCREMENT 1 MINVALUE 1 NO MAXVALUE CACHE 1;
      END IF;
    END $$;
  `);

  // attendance
  await client.query(`
    CREATE TABLE IF NOT EXISTS attendance (
      id          SERIAL      PRIMARY KEY,
      employee_id VARCHAR(20) REFERENCES employees(id) ON DELETE CASCADE,
      date        DATE        NOT NULL,
      check_in    TIME,
      check_out   TIME,
      status      VARCHAR(20) DEFAULT 'Present'
                  CHECK (status IN ('Present','Absent','On Leave','Late')),
      notes       TEXT,
      created_at  TIMESTAMPTZ DEFAULT NOW(),
      updated_at  TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(employee_id, date)
    );
    -- Back-fill updated_at for any rows created before this column existed
    UPDATE attendance SET updated_at = created_at WHERE updated_at IS NULL;
  `);
  await client.query(`
    ALTER TABLE attendance
      ADD COLUMN IF NOT EXISTS total_minutes          INT         DEFAULT 0,
      ADD COLUMN IF NOT EXISTS total_duration_minutes INT         DEFAULT 0,
      ADD COLUMN IF NOT EXISTS source                 VARCHAR(20) DEFAULT 'manual'
                                                      CHECK (source IN ('mygate','manual')),
      ADD COLUMN IF NOT EXISTS first_mygate_event_id  VARCHAR(100)
                                                      REFERENCES mygate_events(event_id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS validated_by           INT         REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS validated_at           TIMESTAMPTZ;
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_att_source ON attendance(source);
    CREATE INDEX IF NOT EXISTS idx_att_date   ON attendance(date);
  `);

  // attendance_sessions
  await client.query(`
    CREATE TABLE IF NOT EXISTS attendance_sessions (
      id            SERIAL      PRIMARY KEY,
      attendance_id INT         REFERENCES attendance(id) ON DELETE CASCADE,
      employee_id   VARCHAR(20) REFERENCES employees(id) ON DELETE CASCADE,
      date          DATE        NOT NULL,
      check_in      TIMESTAMPTZ,
      check_out     TIMESTAMPTZ,
      created_at    TIMESTAMPTZ DEFAULT NOW()
    );
  `);
  await client.query(`
    ALTER TABLE attendance_sessions
      ADD COLUMN IF NOT EXISTS check_in_lat        DECIMAL(10,8),
      ADD COLUMN IF NOT EXISTS check_in_lng        DECIMAL(11,8),
      ADD COLUMN IF NOT EXISTS check_in_address    TEXT,
      ADD COLUMN IF NOT EXISTS check_out_lat       DECIMAL(10,8),
      ADD COLUMN IF NOT EXISTS check_out_lng       DECIMAL(11,8),
      ADD COLUMN IF NOT EXISTS check_out_address   TEXT,
      ADD COLUMN IF NOT EXISTS mygate_event_id     VARCHAR(100)
                                                   REFERENCES mygate_events(event_id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS gate_id             VARCHAR(100),
      ADD COLUMN IF NOT EXISTS gate_name           VARCHAR(200),
      ADD COLUMN IF NOT EXISTS verification_method VARCHAR(30)
                                                   CHECK (verification_method IN ('face','fingerprint','card','qr','manual','unknown')),
      ADD COLUMN IF NOT EXISTS verified            BOOLEAN     DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS source              VARCHAR(20) DEFAULT 'mygate'
                                                   CHECK (source IN ('mygate','manual')),
      ADD COLUMN IF NOT EXISTS orphan_checkout     BOOLEAN     DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS validated_by        INT         REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS validated_at        TIMESTAMPTZ;
  `);
  // Drop legacy biometric 'method' column
  await client.query(`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name = 'attendance_sessions' AND column_name = 'method') THEN
        UPDATE attendance_sessions SET source = 'manual' WHERE method = 'manual';
        UPDATE attendance_sessions SET source = 'mygate' WHERE method IN ('biometric','mock');
        ALTER TABLE attendance_sessions DROP COLUMN method;
      END IF;
    END $$;
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_att_sessions_emp_date     ON attendance_sessions(employee_id, date);
    CREATE INDEX IF NOT EXISTS idx_att_sessions_mygate_event ON attendance_sessions(mygate_event_id);
    CREATE INDEX IF NOT EXISTS idx_att_sessions_gate_id      ON attendance_sessions(gate_id);
    CREATE INDEX IF NOT EXISTS idx_att_sessions_source       ON attendance_sessions(source);
    CREATE INDEX IF NOT EXISTS idx_att_sess_orphan           ON attendance_sessions(orphan_checkout) WHERE orphan_checkout = TRUE;
  `);

  // manager_client_assignments
  await client.query(`
    CREATE TABLE IF NOT EXISTS manager_client_assignments (
      manager_user_id INT         REFERENCES users(id)   ON DELETE CASCADE,
      client_id       VARCHAR(20) REFERENCES clients(id) ON DELETE CASCADE,
      assigned_date   DATE        DEFAULT CURRENT_DATE,
      is_primary      BOOLEAN     DEFAULT TRUE,
      PRIMARY KEY (manager_user_id, client_id)
    );
  `);

  // service_requests
  await client.query(`
    CREATE TABLE IF NOT EXISTS service_requests (
      id             VARCHAR(20)  PRIMARY KEY,
      client_id      VARCHAR(20)  REFERENCES clients(id) ON DELETE SET NULL,
      service_type   VARCHAR(100) NOT NULL,
      description    TEXT,
      priority       VARCHAR(20)  DEFAULT 'Medium'
                     CHECK (priority IN ('High','Medium','Low')),
      status         VARCHAR(30)  DEFAULT 'Pending'
                     CHECK (status IN ('Pending','Assigned','In Progress','Completed','Cancelled')),
      outcome        VARCHAR(20)  CHECK (outcome IN ('Success','Failure')),
      requested_date TIMESTAMPTZ  DEFAULT NOW(),
      created_at     TIMESTAMPTZ  DEFAULT NOW(),
      updated_at     TIMESTAMPTZ  DEFAULT NOW()
    );
  `);
  await client.query(`
    ALTER TABLE service_requests
      ADD COLUMN IF NOT EXISTS submitted_by_client  BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS client_rating        INT     CHECK (client_rating BETWEEN 1 AND 5),
      ADD COLUMN IF NOT EXISTS client_feedback      TEXT,
      ADD COLUMN IF NOT EXISTS estimated_completion DATE,
      ADD COLUMN IF NOT EXISTS manager_validated_at TIMESTAMPTZ;
  `);

  // contracts
  await client.query(`
    CREATE TABLE IF NOT EXISTS contracts (
      id            VARCHAR(30)  PRIMARY KEY,
      client_id     VARCHAR(20)  REFERENCES clients(id) ON DELETE SET NULL,
      start_date    DATE         NOT NULL,
      end_date      DATE         NOT NULL,
      service_scope TEXT,
      sla_terms     TEXT,
      status        VARCHAR(20)  NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active','expired')),
      created_at    TIMESTAMPTZ  DEFAULT NOW(),
      updated_at    TIMESTAMPTZ  DEFAULT NOW()
    );
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_contracts_client_id ON contracts(client_id);
    CREATE INDEX IF NOT EXISTS idx_contracts_status    ON contracts(status);
  `);

  // contract_technicians
  await client.query(`
    CREATE TABLE IF NOT EXISTS contract_technicians (
      id            SERIAL      PRIMARY KEY,
      contract_id   VARCHAR(30) NOT NULL REFERENCES contracts(id)  ON DELETE CASCADE,
      technician_id VARCHAR(20) NOT NULL REFERENCES employees(id)  ON DELETE CASCADE,
      assigned_at   TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (contract_id, technician_id)
    );
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_ct_contract_id   ON contract_technicians(contract_id);
    CREATE INDEX IF NOT EXISTS idx_ct_technician_id ON contract_technicians(technician_id);
  `);
  // Idempotent guard — ensure UNIQUE(contract_id, technician_id) exists on
  // databases created before the constraint was added to the CREATE TABLE.
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'contract_technicians'::regclass
          AND contype  = 'u'
          AND conname  LIKE '%contract_id%technician%'
      ) THEN
        ALTER TABLE contract_technicians
          ADD CONSTRAINT uq_contract_technician UNIQUE (contract_id, technician_id);
      END IF;
    END $$;
  `);

  // tasks (rename from work_orders on old installs, create fresh on new)
  await client.query(`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'work_orders')
         AND NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'tasks') THEN
        ALTER TABLE work_orders RENAME TO tasks;
      END IF;
    END $$;
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS tasks (
      id                 VARCHAR(20)  PRIMARY KEY,
      request_id         VARCHAR(20)  REFERENCES service_requests(id) ON DELETE SET NULL,
      technician_id      VARCHAR(20)  REFERENCES employees(id)         ON DELETE SET NULL,
      client_id          VARCHAR(20)  REFERENCES clients(id)           ON DELETE SET NULL,
      contract_id        VARCHAR(30)  REFERENCES contracts(id)         ON DELETE SET NULL,
      service_request_id VARCHAR(20)  REFERENCES service_requests(id)  ON DELETE SET NULL,
      service_type       VARCHAR(100),
      start_date         DATE,
      completion_date    DATE,
      status             VARCHAR(30)  DEFAULT 'Pending'
                         CHECK (status IN ('Pending','Assigned','In Progress','Completed')),
      outcome            VARCHAR(20)  CHECK (outcome IN ('Success','Failure')),
      progress           INT          DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
      notes              TEXT,
      assigned_by        VARCHAR(50),
      updated_by         VARCHAR(50),
      proof_url          TEXT,
      proof_notes        TEXT,
      created_at         TIMESTAMPTZ  DEFAULT NOW(),
      updated_at         TIMESTAMPTZ  DEFAULT NOW()
    );
  `);
  // Add columns that may be missing on old installs after rename
  await client.query(`
    ALTER TABLE tasks
      ADD COLUMN IF NOT EXISTS contract_id        VARCHAR(30) REFERENCES contracts(id)        ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS service_request_id VARCHAR(20) REFERENCES service_requests(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS assigned_by        VARCHAR(50),
      ADD COLUMN IF NOT EXISTS updated_by         VARCHAR(50),
      ADD COLUMN IF NOT EXISTS proof_url          TEXT,
      ADD COLUMN IF NOT EXISTS proof_notes        TEXT;
  `);
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_name = 'chk_single_source' AND table_name = 'tasks'
      ) THEN
        ALTER TABLE tasks ADD CONSTRAINT chk_single_source
          CHECK (NOT (contract_id IS NOT NULL AND service_request_id IS NOT NULL));
      END IF;
    END $$;
  `);
  await client.query(`
    DO $$ BEGIN
      CREATE TYPE task_source AS ENUM ('contract','service_request','manual');
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);
  await client.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS source task_source NOT NULL DEFAULT 'manual';`);
  await client.query(`
    UPDATE tasks SET source = 'contract'        WHERE contract_id        IS NOT NULL AND source = 'manual';
    UPDATE tasks SET source = 'service_request' WHERE service_request_id IS NOT NULL AND source = 'manual' AND contract_id IS NULL;
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_tasks_contract_id        ON tasks(contract_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_service_request_id ON tasks(service_request_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_source             ON tasks(source);
    CREATE INDEX IF NOT EXISTS idx_tasks_status             ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_technician_id      ON tasks(technician_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_created_at         ON tasks(created_at DESC);
  `);

  // ── ID sequences (prevent race conditions on manual ID generation) ──────────
  // seq_task_id: used for WO-XXXX task IDs
  // seq_sr_id:   used for SR-XXXX service request IDs
  // We use setval to start above the highest existing seeded value.
  // IF NOT EXISTS ensures idempotency on repeated setup runs.
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'seq_task_id') THEN
        CREATE SEQUENCE seq_task_id START 1025 INCREMENT 1 MINVALUE 1 NO MAXVALUE CACHE 1;
      END IF;
    END $$;
  `);
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'seq_sr_id') THEN
        CREATE SEQUENCE seq_sr_id START 2025 INCREMENT 1 MINVALUE 1 NO MAXVALUE CACHE 1;
      END IF;
    END $$;
  `);
  // Advance sequences past any existing IDs to avoid conflicts on existing databases
  await client.query(`
    DO $$ DECLARE max_task_num INT; max_sr_num INT; BEGIN
      SELECT COALESCE(MAX(NULLIF(regexp_replace(id, '[^0-9]', '', 'g'), '')::INT), 1024)
        INTO max_task_num FROM tasks;
      IF max_task_num >= nextval('seq_task_id') - 1 THEN
        PERFORM setval('seq_task_id', max_task_num + 1, false);
      END IF;

      SELECT COALESCE(MAX(NULLIF(regexp_replace(id, '[^0-9]', '', 'g'), '')::INT), 2024)
        INTO max_sr_num FROM service_requests;
      IF max_sr_num >= nextval('seq_sr_id') - 1 THEN
        PERFORM setval('seq_sr_id', max_sr_num + 1, false);
      END IF;
    END $$;
  `);

  // inventory
  await client.query(`
    CREATE TABLE IF NOT EXISTS inventory (
      id           VARCHAR(20)  PRIMARY KEY,
      name         VARCHAR(200) NOT NULL,
      category     VARCHAR(100) NOT NULL,
      quantity     INT          DEFAULT 0,
      min_quantity INT          DEFAULT 0,
      supplier     VARCHAR(200),
      unit         VARCHAR(50)  DEFAULT 'pcs',
      last_updated DATE         DEFAULT CURRENT_DATE,
      created_at   TIMESTAMPTZ  DEFAULT NOW(),
      updated_at   TIMESTAMPTZ  DEFAULT NOW()
    );
  `);

  // invoices
  await client.query(`
    CREATE TABLE IF NOT EXISTS invoices (
      id                  VARCHAR(20)   PRIMARY KEY,
      client_id           VARCHAR(20)   REFERENCES clients(id) ON DELETE SET NULL,
      service_description TEXT,
      amount              NUMERIC(12,2) NOT NULL,
      status              VARCHAR(20)   DEFAULT 'Pending'
                          CHECK (status IN ('Paid','Pending','Overdue','Cancelled')),
      invoice_date        DATE          DEFAULT CURRENT_DATE,
      due_date            DATE,
      paid_date           DATE,
      created_at          TIMESTAMPTZ   DEFAULT NOW(),
      updated_at          TIMESTAMPTZ   DEFAULT NOW()
    );
  `);

  // salary
  await client.query(`
    CREATE TABLE IF NOT EXISTS salary (
      id          SERIAL        PRIMARY KEY,
      employee_id VARCHAR(20)   REFERENCES employees(id) ON DELETE CASCADE,
      month       VARCHAR(20)   NOT NULL,
      basic       NUMERIC(10,2) DEFAULT 0,
      allowances  NUMERIC(10,2) DEFAULT 0,
      overtime    NUMERIC(10,2) DEFAULT 0,
      deductions  NUMERIC(10,2) DEFAULT 0,
      net         NUMERIC(10,2) GENERATED ALWAYS AS (basic + allowances + overtime - deductions) STORED,
      pay_date    DATE,
      status      VARCHAR(20)   DEFAULT 'Pending' CHECK (status IN ('Paid','Pending')),
      created_at  TIMESTAMPTZ   DEFAULT NOW(),
      updated_at  TIMESTAMPTZ   DEFAULT NOW(),
      UNIQUE(employee_id, month)
    );
  `);
  await client.query(`
    ALTER TABLE salary
      ADD COLUMN IF NOT EXISTS manager_approved    BOOLEAN     DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS manager_approved_by INT         REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS manager_approved_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS manager_notes       TEXT;
  `);

  // offer_letters
  await client.query(`
    CREATE TABLE IF NOT EXISTS offer_letters (
      id             VARCHAR(20)   PRIMARY KEY,
      candidate_name VARCHAR(150)  NOT NULL,
      position       VARCHAR(150)  NOT NULL,
      department     VARCHAR(100),
      salary_offered NUMERIC(10,2),
      joining_date   DATE,
      issued_date    DATE          DEFAULT CURRENT_DATE,
      status         VARCHAR(20)   DEFAULT 'Drafted'
                     CHECK (status IN ('Drafted','Sent','Accepted','Rejected','Expired')),
      valid_till     DATE,
      notes          TEXT,
      issued_by      INT           REFERENCES users(id) ON DELETE SET NULL,
      created_at     TIMESTAMPTZ   DEFAULT NOW(),
      updated_at     TIMESTAMPTZ   DEFAULT NOW()
    );
  `);

  // support_contacts
  await client.query(`
    CREATE TABLE IF NOT EXISTS support_contacts (
      id           SERIAL       PRIMARY KEY,
      name         VARCHAR(150) NOT NULL,
      role         VARCHAR(100),
      department   VARCHAR(100),
      phone        VARCHAR(50),
      email        VARCHAR(255),
      availability VARCHAR(100),
      is_active    BOOLEAN      DEFAULT TRUE,
      created_at   TIMESTAMPTZ  DEFAULT NOW(),
      updated_at   TIMESTAMPTZ  DEFAULT NOW()
    );
  `);

  // contact_enquiries
  await client.query(`
    CREATE TABLE IF NOT EXISTS contact_enquiries (
      id         SERIAL       PRIMARY KEY,
      name       VARCHAR(150) NOT NULL,
      phone      VARCHAR(50),
      email      VARCHAR(255),
      service    VARCHAR(150),
      message    TEXT,
      status     VARCHAR(20)  DEFAULT 'New'
                 CHECK (status IN ('New','Read','Replied','Closed')),
      created_at TIMESTAMPTZ  DEFAULT NOW()
    );
  `);

  // contract_requests — clients request a new contract; admin approves/rejects
  await client.query(`
    CREATE TABLE IF NOT EXISTS contract_requests (
      id             SERIAL       PRIMARY KEY,
      client_id      VARCHAR(20)  NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      services       TEXT[]       NOT NULL,
      message        TEXT,
      status         VARCHAR(20)  NOT NULL DEFAULT 'Pending'
                     CHECK (status IN ('Pending','Approved','Rejected')),
      reviewed_by    INT          REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at    TIMESTAMPTZ,
      review_notes   TEXT,
      created_at     TIMESTAMPTZ  DEFAULT NOW(),
      updated_at     TIMESTAMPTZ  DEFAULT NOW()
    );
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_cr_client_id ON contract_requests(client_id);
    CREATE INDEX IF NOT EXISTS idx_cr_status    ON contract_requests(status);
  `);

  // visitor_logs (references tasks — must come after tasks)
  await client.query(`
    CREATE TABLE IF NOT EXISTS visitor_logs (
      id             SERIAL       PRIMARY KEY,
      entry_event_id VARCHAR(100) REFERENCES mygate_events(event_id) ON DELETE SET NULL,
      exit_event_id  VARCHAR(100) REFERENCES mygate_events(event_id) ON DELETE SET NULL,
      client_id      VARCHAR(20)  REFERENCES clients(id)             ON DELETE SET NULL,
      task_id        VARCHAR(20)  REFERENCES tasks(id)               ON DELETE SET NULL,
      visitor_name   VARCHAR(200) NOT NULL,
      visitor_phone  VARCHAR(50),
      visitor_type   VARCHAR(30)  NOT NULL
                     CHECK (visitor_type IN ('visitor','vendor','technician','delivery','contractor')),
      society_id     VARCHAR(50)  NOT NULL,
      gate_id        VARCHAR(100) NOT NULL,
      gate_name      VARCHAR(200),
      host_flat_id   VARCHAR(100),
      host_name      VARCHAR(200),
      purpose        TEXT,
      vehicle_number VARCHAR(30),
      photo_url      TEXT,
      mygate_pass_id VARCHAR(100),
      approved_by    VARCHAR(100),
      entry_at       TIMESTAMPTZ,
      exit_at        TIMESTAMPTZ,
      status         VARCHAR(20)  DEFAULT 'inside'
                     CHECK (status IN ('inside','exited','overstay')),
      created_at     TIMESTAMPTZ  DEFAULT NOW(),
      updated_at     TIMESTAMPTZ  DEFAULT NOW()
    );
  `);
  // Rename legacy work_order_id → task_id if old column exists
  await client.query(`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name = 'visitor_logs' AND column_name = 'work_order_id') THEN
        ALTER TABLE visitor_logs RENAME COLUMN work_order_id TO task_id;
      END IF;
    END $$;
  `);
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_name = 'visitor_logs' AND column_name = 'duration_minutes') THEN
        ALTER TABLE visitor_logs ADD COLUMN duration_minutes INT GENERATED ALWAYS AS (
          CASE WHEN exit_at IS NOT NULL AND entry_at IS NOT NULL
            THEN EXTRACT(EPOCH FROM (exit_at - entry_at))::INT / 60 ELSE NULL END
        ) STORED;
      END IF;
    END $$;
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_vl_client_id    ON visitor_logs(client_id);
    CREATE INDEX IF NOT EXISTS idx_vl_entry_at     ON visitor_logs(entry_at);
    CREATE INDEX IF NOT EXISTS idx_vl_visitor_type ON visitor_logs(visitor_type);
    CREATE INDEX IF NOT EXISTS idx_vl_status       ON visitor_logs(status);
    CREATE INDEX IF NOT EXISTS idx_vl_mygate_pass  ON visitor_logs(mygate_pass_id) WHERE mygate_pass_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_vl_task_id      ON visitor_logs(task_id)        WHERE task_id        IS NOT NULL;
  `);

  // technician_site_visits
  await client.query(`
    CREATE TABLE IF NOT EXISTS technician_site_visits (
      id                    SERIAL       PRIMARY KEY,
      employee_id           VARCHAR(20)  REFERENCES employees(id)          ON DELETE CASCADE,
      visitor_log_id        INT          REFERENCES visitor_logs(id)        ON DELETE SET NULL,
      attendance_session_id INT          REFERENCES attendance_sessions(id) ON DELETE SET NULL,
      task_id               VARCHAR(20)  REFERENCES tasks(id)               ON DELETE SET NULL,
      client_id             VARCHAR(20)  REFERENCES clients(id)             ON DELETE SET NULL,
      society_id            VARCHAR(50)  NOT NULL,
      gate_id               VARCHAR(100) NOT NULL,
      gate_name             VARCHAR(200),
      arrived_at            TIMESTAMPTZ  NOT NULL,
      departed_at           TIMESTAMPTZ,
      visit_source          VARCHAR(20)  NOT NULL
                            CHECK (visit_source IN ('attendance','visitor_log')),
      created_at            TIMESTAMPTZ  DEFAULT NOW(),
      updated_at            TIMESTAMPTZ  DEFAULT NOW()
    );
  `);
  await client.query(`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name = 'technician_site_visits' AND column_name = 'work_order_id') THEN
        ALTER TABLE technician_site_visits RENAME COLUMN work_order_id TO task_id;
      END IF;
    END $$;
  `);
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_name = 'technician_site_visits' AND column_name = 'duration_minutes') THEN
        ALTER TABLE technician_site_visits ADD COLUMN duration_minutes INT GENERATED ALWAYS AS (
          CASE WHEN departed_at IS NOT NULL
            THEN EXTRACT(EPOCH FROM (departed_at - arrived_at))::INT / 60 ELSE NULL END
        ) STORED;
      END IF;
    END $$;
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_tsv_employee_id ON technician_site_visits(employee_id);
    CREATE INDEX IF NOT EXISTS idx_tsv_task_id     ON technician_site_visits(task_id);
    CREATE INDEX IF NOT EXISTS idx_tsv_client_id   ON technician_site_visits(client_id);
    CREATE INDEX IF NOT EXISTS idx_tsv_arrived_at  ON technician_site_visits(arrived_at);
  `);

  // app_settings — moved here from settings.js ensureTable() (Task 19)
  await client.query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key        VARCHAR(100) PRIMARY KEY,
      value      JSONB        NOT NULL,
      updated_at TIMESTAMPTZ  DEFAULT NOW()
    );
  `);

  await client.query(`DROP TABLE IF EXISTS biometric_credentials CASCADE;`);

  // soft delete — add deleted_at to key entity tables (Task 24)
  // ADD COLUMN IF NOT EXISTS is idempotent; safe to re-run on existing DBs
  const softDeleteTables = [
    'employees', 'clients', 'tasks', 'inventory', 'invoices', 'service_requests'
  ];
  for (const t of softDeleteTables) {
    await client.query(`
      ALTER TABLE ${t}
        ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL;
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_${t}_deleted ON ${t}(deleted_at)
        WHERE deleted_at IS NULL;
    `);
  }

    // revoked_tokens — JWT blocklist for logout/revocation (Task 22)
  await client.query(`
    CREATE TABLE IF NOT EXISTS revoked_tokens (
      jti        VARCHAR(36)  PRIMARY KEY,
      user_id    INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      revoked_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ  NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON revoked_tokens(expires_at);
  `);

  // audit_logs — task creation, updates, approvals (Task 25)
  await client.query(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id          SERIAL       PRIMARY KEY,
      action      VARCHAR(50)  NOT NULL,
      entity_type VARCHAR(50)  NOT NULL,
      entity_id   INTEGER,
      user_id     INTEGER      REFERENCES users(id) ON DELETE SET NULL,
      changes     JSONB,
      ip_address  VARCHAR(45),
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_audit_entity   ON audit_logs(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_audit_user     ON audit_logs(user_id);
    CREATE INDEX IF NOT EXISTS idx_audit_created  ON audit_logs(created_at);
  `);

  // notifications — task assignment, SR status, approvals (Task 26)
  await client.query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id          SERIAL       PRIMARY KEY,
      user_id     INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type        VARCHAR(50)  NOT NULL,
      title       VARCHAR(255) NOT NULL,
      message     TEXT         NOT NULL,
      entity_type VARCHAR(50),
      entity_id   INTEGER,
      is_read     BOOLEAN      NOT NULL DEFAULT FALSE,
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_user    ON notifications(user_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);
  `);

  console.log('    ✓ all operational tables ready');
}

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 4 — Triggers, views, seed data
// ─────────────────────────────────────────────────────────────────────────────
async function phase4_triggersAndViews(client) {
  console.log('  [4/4] Triggers and views…');

  // FIX [C-1][C-4][C-5][H-8]: attendance, contracts, contract_requests, and
  // app_settings all have an updated_at column but were missing from this list.
  // The omission caused the trigger crash on any UPDATE to the attendance table.
  const tables = [
    'users','employees','clients','attendance','service_requests',
    'tasks','inventory','invoices','salary','offer_letters',
    'support_contacts','visitor_logs','technician_site_visits',
    'contracts','contract_requests','app_settings',
  ];
  for (const t of tables) {
    await client.query(`
      DROP TRIGGER IF EXISTS set_updated_at ON ${t};
      CREATE TRIGGER set_updated_at
        BEFORE UPDATE ON ${t}
        FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
    `);
  }

  // Task status flow: one step at a time, no skipping, no reverting
  await client.query(`
    CREATE OR REPLACE FUNCTION fn_enforce_task_status_flow()
    RETURNS TRIGGER AS $$
    DECLARE
      flow_order TEXT[] := ARRAY['Pending','Assigned','In Progress','Completed'];
      old_idx INT; new_idx INT;
    BEGIN
      IF NEW.status = OLD.status THEN RETURN NEW; END IF;
      old_idx := array_position(flow_order, OLD.status);
      new_idx := array_position(flow_order, NEW.status);
      IF old_idx IS NULL THEN
        RAISE EXCEPTION 'Current status ''%'' is not valid', OLD.status USING ERRCODE = 'check_violation';
      END IF;
      IF new_idx IS NULL THEN
        RAISE EXCEPTION 'Target status ''%'' is not valid', NEW.status USING ERRCODE = 'check_violation';
      END IF;
      IF new_idx < old_idx THEN
        RAISE EXCEPTION 'Status cannot go backward: ''%'' → ''%''', OLD.status, NEW.status
          USING ERRCODE = 'check_violation';
      END IF;
      IF new_idx > old_idx + 1 THEN
        RAISE EXCEPTION 'Cannot skip steps: ''%'' → ''%''. Next: ''%''',
          OLD.status, NEW.status, flow_order[old_idx + 1]
          USING ERRCODE = 'check_violation';
      END IF;
      NEW.updated_at := NOW();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
  `);
  await client.query(`DROP TRIGGER IF EXISTS trg_task_status_flow ON tasks;`);
  await client.query(`
    CREATE TRIGGER trg_task_status_flow
      BEFORE UPDATE OF status ON tasks
      FOR EACH ROW EXECUTE FUNCTION fn_enforce_task_status_flow();
  `);

  // Source consistency: contract_id and service_request_id cannot coexist
  await client.query(`
    CREATE OR REPLACE FUNCTION fn_enforce_task_source()
    RETURNS TRIGGER AS $$
    BEGIN
      IF NEW.contract_id IS NOT NULL AND NEW.service_request_id IS NOT NULL THEN
        RAISE EXCEPTION 'A task cannot have both contract_id and service_request_id'
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.contract_id IS NOT NULL AND NEW.source != 'contract' THEN
        RAISE EXCEPTION 'source must be ''contract'' when contract_id is set'
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.service_request_id IS NOT NULL AND NEW.source != 'service_request' THEN
        RAISE EXCEPTION 'source must be ''service_request'' when service_request_id is set'
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
  `);
  await client.query(`DROP TRIGGER IF EXISTS trg_task_source_check ON tasks;`);
  await client.query(`
    CREATE TRIGGER trg_task_source_check
      BEFORE INSERT OR UPDATE ON tasks
      FOR EACH ROW EXECUTE FUNCTION fn_enforce_task_source();
  `);

  // Computed contract status view
  await client.query(`
    CREATE OR REPLACE VIEW v_contracts_with_status AS
    SELECT
      con.*,
      cl.name                           AS client_name,
      COUNT(DISTINCT ct.technician_id)  AS technician_count,
      COUNT(DISTINCT t.id)              AS task_count,
      CASE
        WHEN CURRENT_DATE BETWEEN con.start_date AND con.end_date THEN 'Active'
        WHEN CURRENT_DATE > con.end_date                          THEN 'Expired'
        WHEN CURRENT_DATE < con.start_date                        THEN 'Upcoming'
        ELSE con.status
      END AS computed_status
    FROM contracts            con
    LEFT JOIN clients              cl ON cl.id  = con.client_id
    LEFT JOIN contract_technicians ct ON ct.contract_id = con.id
    LEFT JOIN tasks                t  ON t.contract_id  = con.id
    GROUP BY con.id, cl.name;
  `);

  console.log('    ✓ triggers, v_contracts_with_status');
}

// ─────────────────────────────────────────────────────────────────────────────
// SEED
// ─────────────────────────────────────────────────────────────────────────────
async function seed(client) {
  console.log('\n🌱  Seeding demo data…');
  const hash = await bcrypt.hash('FaciliPro@2026', 12);

  await client.query(`
    INSERT INTO users (name, email, password_hash, role) VALUES
      ('Admin User',        'admin@facilipro.ae',       $1, 'admin'),
      ('Sarah HR',          'hr@facilipro.ae',           $1, 'hr'),
      ('Accounts Team',     'accounts@facilipro.ae',     $1, 'accounts'),
      ('Ops Manager',       'manager@facilipro.ae',      $1, 'manager'),
      ('Ali Hassan',        'ali.hassan@facilipro.ae',   $1, 'technician'),
      ('Admin User',        'admin@facilipro.com',       $1, 'admin'),
      ('Ops Manager',       'manager@facilipro.com',     $1, 'manager'),
      ('Ali Hassan',        'employee@facilipro.com',    $1, 'technician'),
      ('Marina Heights FM', 'client@facilipro.com',      $1, 'client')
    ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role
  `, [hash]);

  await client.query(`
    INSERT INTO employees (id,name,phone,department,role,joined_date,status) VALUES
      ('EMP-001','Ali Hassan',      '+971 50 111 2233','Electrical',    'Senior Technician','2021-01-12','Active'),
      ('EMP-002','Raj Patel',       '+971 55 234 5678','Plumbing',      'Lead Plumber',     '2020-03-03','Active'),
      ('EMP-003','Maria Santos',    '+971 50 345 6789','Housekeeping',  'Supervisor',       '2019-07-15','Active'),
      ('EMP-004','Khalid Mohammed', '+971 56 456 7890','STP/WTP',       'Plant Operator',   '2021-11-22','Active'),
      ('EMP-005','James Kimani',    '+971 54 567 8901','Pool',          'Pool Technician',  '2022-02-08','Active'),
      ('EMP-006','Nour Al-Zahra',   '+971 52 678 9012','Administration','HR Officer',       '2020-09-01','Active'),
      ('EMP-007','Priya Sharma',    '+971 50 789 0123','Electrical',    'Electrician',      '2022-05-20','Active'),
      ('EMP-008','Yusuf Osman',     '+971 55 890 1234','Plumbing',      'Plumber',          '2021-08-11','Active'),
      ('EMP-009','Chen Wei',        '+971 56 901 2345','STP/WTP',       'Lab Analyst',      '2023-01-09','Active'),
      ('EMP-010','Fatima Al-Sayed', '+971 52 012 3456','Administration','Accountant',       '2020-06-15','Active'),
      ('EMP-011','Daniel Okafor',   '+971 54 123 4567','Electrical',    'Technician',       '2022-11-01','Active'),
      ('EMP-012','Lena Petrova',    '+971 50 234 5679','Housekeeping',  'Cleaner',          '2021-03-22','Active')
    ON CONFLICT (id) DO NOTHING
  `);

  await client.query(`
    INSERT INTO clients (id,name,contact_person,email,phone,location,services,contract_start,contract_end,status) VALUES
      ('CLT-001','Marina Heights FM',   'Ahmed Al-Mansouri','ops@marinaheights.ae',   '+971 4 111 2233','Dubai Marina, Dubai',       ARRAY['Electrical','Plumbing','Housekeeping','Pool','STP/WTP'],'2024-01-01','2026-12-31','Active'),
      ('CLT-002','Jumeirah Living',     'Sarah Williams',   'fm@jumeirah.ae',          '+971 4 222 3344','Jumeirah Beach Road, Dubai', ARRAY['Electrical','Plumbing'],                               '2023-06-01','2026-05-31','Active'),
      ('CLT-003','Al Barsha Towers',   'Khalid Hassan',    'maintenance@albarsha.ae', '+971 4 333 4455','Al Barsha, Dubai',           ARRAY['Housekeeping','Pool'],                                 '2024-03-01','2026-02-28','Active'),
      ('CLT-004','Palm Residences',    'Monica Ferreira',  'gm@palmres.ae',           '+971 4 444 5566','Palm Jumeirah, Dubai',       ARRAY['Electrical','Plumbing','Pool','Housekeeping'],         '2025-01-01','2027-12-31','Active'),
      ('CLT-005','Business Bay Plaza', 'Tariq Al-Farsi',   'bldg@bbplaza.ae',         '+971 4 555 6677','Business Bay, Dubai',        ARRAY['STP/WTP','Electrical'],                                '2023-09-01','2025-08-31','Active'),
      ('CLT-006','Downtown Views',     'Lena Popova',      'prop@dtviews.ae',         '+971 4 666 7788','Downtown Dubai, Dubai',      ARRAY['Electrical','Housekeeping'],                           '2024-06-01','2026-05-31','Active'),
      ('CLT-007','DIFC Offices',       'James Thornton',   'fm@difc-offices.ae',      '+971 4 777 8899','DIFC, Dubai',                ARRAY['Plumbing','STP/WTP'],                                  '2025-02-01','2027-01-31','Active'),
      ('CLT-008','Green Valley Villas','Nina Popov',       'gm@gvvillas.ae',          '+971 4 888 9900','Al Barsha, Dubai',           ARRAY['Electrical','Plumbing','Housekeeping','Pool'],         '2024-01-01','2026-12-31','Active'),
      ('CLT-009','Nakheel Properties', 'Sarah Johnson',    'fm@nakheel.ae',           '+971 4 999 0011','Palm Jumeirah, Dubai',       ARRAY['STP/WTP'],                                             '2025-01-01','2026-12-31','Active'),
      ('CLT-010','Aldar Community',    'Maryam Al-Ali',    'maintenance@aldar.ae',    '+971 2 100 2020','Yas Island, Abu Dhabi',      ARRAY['Pool','Housekeeping'],                                 '2025-05-01','2026-04-30','Active')
    ON CONFLICT (id) DO NOTHING
  `);

  const { rows: demoUsers } = await client.query(
    `SELECT id, email FROM users WHERE email = ANY($1)`,
    [['manager@facilipro.ae','ali.hassan@facilipro.ae','client@facilipro.com']]
  );
  const dm        = Object.fromEntries(demoUsers.map(u => [u.email, u.id]));
  const managerId = dm['manager@facilipro.ae'];
  const empUserId = dm['ali.hassan@facilipro.ae'];
  const clientUId = dm['client@facilipro.com'];

  if (clientUId && managerId) {
    await client.query(
      `UPDATE clients SET user_id=$1, manager_user_id=$2, building_type='Residential',
         total_units=240, site_address='Marina Walk, Dubai Marina, Dubai, UAE' WHERE id='CLT-001'`,
      [clientUId, managerId]
    );
  }
  if (managerId) {
    await client.query(`
      INSERT INTO manager_client_assignments (manager_user_id,client_id,is_primary) VALUES
        ($1,'CLT-001',TRUE),($1,'CLT-002',FALSE) ON CONFLICT DO NOTHING
    `, [managerId]);
  }
  if (empUserId && managerId) {
    await client.query(
      `UPDATE employees SET user_id=$1, employee_type='designated',
         designated_client_id='CLT-001', manager_user_id=$2 WHERE id='EMP-001'`,
      [empUserId, managerId]
    );
  }
  const { rows: techUsers } = await client.query(
    `SELECT id, name FROM users WHERE role='technician' AND email LIKE '%@facilipro.ae'`
  );
  for (const u of techUsers) {
    await client.query(
      `UPDATE employees SET user_id=$1 WHERE LOWER(name)=LOWER($2) AND user_id IS NULL`,
      [u.id, u.name]
    );
  }

  await client.query(`
    INSERT INTO service_requests (id,client_id,service_type,description,priority,status,requested_date) VALUES
      ('SR-2024','CLT-001','Electrical',         'Main distribution board inspection',           'High',  'In Progress','2026-03-16 09:30:00'),
      ('SR-2023','CLT-002','Plumbing',           'Water leakage in basement parking level 2',    'Medium','Completed',  '2026-03-16 08:15:00'),
      ('SR-2022','CLT-003','Housekeeping',       'Deep clean of all common areas and lobby',     'Low',   'Pending',    '2026-03-15 14:00:00'),
      ('SR-2021','CLT-004','Pool Maintenance',   'Monthly pool chemical balancing and cleaning', 'Medium','Completed',  '2026-03-15 10:00:00'),
      ('SR-2020','CLT-005','STP Maintenance',    'STP plant monthly service and sludge disposal','High',  'In Progress','2026-03-14 11:00:00'),
      ('SR-2019','CLT-006','Electrical',         'Emergency lighting replacement in corridors',  'High',  'Assigned',   '2026-03-14 09:00:00'),
      ('SR-2018','CLT-001','Chemical Management','Pool chemical restocking and treatment',        'Low',   'Completed',  '2026-03-13 13:00:00'),
      ('SR-2017','CLT-007','Plumbing',           'Industrial pipe replacement',                  'Medium','Assigned',   '2026-03-13 10:00:00'),
      ('SR-2016','CLT-008','Housekeeping',       'Weekly villa cleaning schedule',               'Low',   'Pending',    '2026-03-12 09:00:00'),
      ('SR-2015','CLT-009','STP Maintenance',    'Quarterly STP plant performance audit',        'High',  'Completed',  '2026-03-12 08:00:00')
    ON CONFLICT (id) DO NOTHING
  `);

  await client.query(`
    INSERT INTO tasks (id,request_id,technician_id,client_id,service_type,start_date,completion_date,status,progress,source) VALUES
      ('WO-1024','SR-2024','EMP-001','CLT-001','Electrical',      '2026-03-16','2026-03-17','In Progress',60, 'service_request'),
      ('WO-1023','SR-2023','EMP-002','CLT-002','Plumbing',        '2026-03-16','2026-03-16','Completed',  100,'service_request'),
      ('WO-1022','SR-2022', NULL,    'CLT-003','Housekeeping',     NULL,        NULL,        'Pending',    0,  'service_request'),
      ('WO-1021','SR-2021','EMP-005','CLT-004','Pool Maintenance', '2026-03-15','2026-03-15','Completed',  100,'service_request'),
      ('WO-1020','SR-2020','EMP-004','CLT-005','STP Maintenance',  '2026-03-14','2026-03-18','In Progress',35, 'service_request'),
      ('WO-1019','SR-2019','EMP-011','CLT-006','Electrical',       '2026-03-14','2026-03-15','Assigned',   10, 'service_request'),
      ('WO-1018','SR-2018','EMP-012','CLT-001','Chemical Mgmt',    '2026-03-13','2026-03-13','Completed',  100,'service_request'),
      ('WO-1017','SR-2017','EMP-009','CLT-007','Plumbing',         '2026-03-13','2026-03-14','Assigned',   15, 'service_request'),
      ('WO-1016','SR-2016', NULL,    'CLT-008','Housekeeping',     NULL,        NULL,        'Pending',    0,  'service_request'),
      ('WO-1015','SR-2015','EMP-012','CLT-009','STP Maintenance',  '2026-03-12','2026-03-12','Completed',  100,'service_request')
    ON CONFLICT (id) DO NOTHING
  `);

  await client.query(`
    INSERT INTO inventory (id,name,category,quantity,min_quantity,supplier,unit,last_updated) VALUES
      ('INV-001','Chlorine Tablets (50kg)',        'Pool Chemical', 12,20,'ChemSupply UAE',   'bags', '2026-03-15'),
      ('INV-002','pH Minus Chemical (25L)',         'Pool Chemical',  5,15,'AquaChem LLC',     'drums','2026-03-14'),
      ('INV-003','Electrical Cables 2.5mm (100m)', 'Electrical',     8,25,'ElectroTech UAE',  'rolls','2026-03-13'),
      ('INV-004','PVC Pipes 4 inch (6m)',           'Plumbing',       0,30,'PipeMasters LLC',  'pcs', '2026-03-12'),
      ('INV-005','Circuit Breakers (20A)',          'Electrical',    45,20,'ElectroTech UAE',  'pcs', '2026-03-16'),
      ('INV-006','Floor Cleaning Solution (20L)',   'Housekeeping',  32,15,'CleanPro Supplies','cans','2026-03-15'),
      ('INV-007','Pipe Fittings (Set)',             'Plumbing',       0,50,'PipeMasters LLC',  'sets','2026-03-10'),
      ('INV-008','Diesel for Generator (200L)',     'Fuel',         150,100,'UAE Fuel Corp',   'L',   '2026-03-16'),
      ('INV-009','Microfiber Cloths (Pack 50)',     'Housekeeping',  18,30,'CleanPro Supplies','packs','2026-03-14'),
      ('INV-010','Bleaching Powder (25kg)',         'Housekeeping',  40,20,'CleanPro Supplies','bags','2026-03-15'),
      ('INV-011','CCTV Cables (50m)',               'Electrical',    22,15,'ElectroTech UAE',  'rolls','2026-03-13'),
      ('INV-012','Water Treatment Chemical (10L)',  'STP/WTP',        6,20,'AquaChem LLC',     'drums','2026-03-11')
    ON CONFLICT (id) DO NOTHING
  `);

  await client.query(`
    INSERT INTO invoices (id,client_id,service_description,amount,status,invoice_date,due_date) VALUES
      ('INV-5024','CLT-001','Full Facility Management – March', 18500,'Paid',   '2026-03-01','2026-03-15'),
      ('INV-5023','CLT-002','Electrical & Plumbing – March',    9200,'Paid',   '2026-03-01','2026-03-15'),
      ('INV-5022','CLT-003','Housekeeping & Pool – February',  12400,'Overdue','2026-02-01','2026-02-15'),
      ('INV-5021','CLT-004','Full Facility Management – March', 22000,'Pending','2026-03-01','2026-03-15'),
      ('INV-5020','CLT-005','STP/WTP Maintenance – March',      6800,'Paid',   '2026-03-01','2026-03-15'),
      ('INV-5019','CLT-006','Electrical – February',            4500,'Overdue','2026-02-01','2026-02-15'),
      ('INV-5018','CLT-007','Plumbing & STP/WTP – March',     11000,'Pending','2026-03-01','2026-03-20'),
      ('INV-5017','CLT-008','Full Facility Management – March', 16500,'Paid',   '2026-03-01','2026-03-15'),
      ('INV-5016','CLT-009','STP/WTP Maintenance – February',   7200,'Paid',   '2026-02-01','2026-02-15'),
      ('INV-5015','CLT-010','Pool & Housekeeping – March',      8900,'Pending','2026-03-01','2026-03-20')
    ON CONFLICT (id) DO NOTHING
  `);

  await client.query(`
    INSERT INTO salary (employee_id,month,basic,allowances,overtime,deductions,pay_date,status) VALUES
      ('EMP-001','March 2026',4500,800,350,200,'2026-03-28','Pending'),
      ('EMP-002','March 2026',4200,700,200,150,'2026-03-28','Pending'),
      ('EMP-003','March 2026',3800,600,100,120,'2026-02-28','Paid'),
      ('EMP-004','March 2026',5000,900,400,250,'2026-02-28','Paid'),
      ('EMP-005','March 2026',3600,600,  0,100,'2026-03-28','Pending'),
      ('EMP-006','March 2026',6000,1200, 0,300,'2026-02-28','Paid'),
      ('EMP-007','March 2026',4000,700,150,180,'2026-02-28','Paid'),
      ('EMP-008','March 2026',5500,1000, 0,275,'2026-03-28','Pending'),
      ('EMP-009','March 2026',3900,650,250,160,'2026-02-28','Paid'),
      ('EMP-010','March 2026',3500,600,  0,100,'2026-02-28','Paid'),
      ('EMP-011','March 2026',4100,700,200,190,'2026-03-28','Pending'),
      ('EMP-012','March 2026',5200,950,300,220,'2026-02-28','Paid')
    ON CONFLICT (employee_id,month) DO NOTHING
  `);

  const { rows: admins } = await client.query(
    `SELECT id FROM users WHERE email='admin@facilipro.ae' LIMIT 1`
  );
  await client.query(`
    INSERT INTO offer_letters (id,candidate_name,position,department,salary_offered,joining_date,issued_date,status,valid_till,issued_by) VALUES
      ('OL-2026-001','Suresh Kumar',     'Electrical Engineer',     'Electrical',    5500,'2026-04-01','2026-03-10','Sent',    '2026-03-25',$1),
      ('OL-2026-002','Diana Prince',     'Housekeeping Supervisor', 'Housekeeping',  4000,'2026-04-15','2026-03-12','Accepted','2026-03-27',$1),
      ('OL-2026-003','Tom Nguyen',       'Plumbing Technician',     'Plumbing',      4200,'2026-05-01','2026-03-14','Drafted', '2026-03-28',$1),
      ('OL-2026-004','Aisha Al-Hashimi', 'HR Coordinator',          'Administration',5800,'2026-04-01','2026-03-05','Sent',    '2026-03-20',$1),
      ('OL-2026-005','Carlos Mendes',    'Pool Operator',           'Pool',          3800,'2026-04-20','2026-03-15','Rejected','2026-03-30',$1)
    ON CONFLICT (id) DO NOTHING
  `, [admins[0]?.id || null]);

  await client.query(`
    INSERT INTO support_contacts (name,role,department,phone,email,availability) VALUES
      ('Mohammed Al-Rashid','Operations Manager','Management','+971 50 100 2020','ops@facilipro.ae',     '24/7'),
      ('Sarah Chen',        'HR Lead',           'HR',        '+971 55 200 3030','hr@facilipro.ae',      'Mon-Fri 9-6'),
      ('Bilal Akhtar',      'Accounts Head',     'Accounts',  '+971 52 300 4040','accounts@facilipro.ae','Mon-Fri 8-5'),
      ('Rania Farouk',      'Client Relations',  'Management','+971 54 400 5050','clients@facilipro.ae', 'Mon-Sat 8-6'),
      ('Deepak Nair',       'Senior Engineer',   'Technical', '+971 50 234 5678','deepak@facilipro.ae',  '24/7 On-Call')
    ON CONFLICT DO NOTHING
  `);

  await client.query(`
    INSERT INTO attendance (employee_id,date,status,source) VALUES
      ('EMP-001',CURRENT_DATE,'Present', 'manual'),
      ('EMP-002',CURRENT_DATE,'Present', 'manual'),
      ('EMP-003',CURRENT_DATE,'Present', 'manual'),
      ('EMP-004',CURRENT_DATE,'Absent',  'manual'),
      ('EMP-005',CURRENT_DATE,'Present', 'manual'),
      ('EMP-006',CURRENT_DATE,'On Leave','manual'),
      ('EMP-007',CURRENT_DATE,'Present', 'manual'),
      ('EMP-008',CURRENT_DATE,'Present', 'manual'),
      ('EMP-009',CURRENT_DATE,'Absent',  'manual'),
      ('EMP-010',CURRENT_DATE,'On Leave','manual'),
      ('EMP-011',CURRENT_DATE,'Present', 'manual'),
      ('EMP-012',CURRENT_DATE,'Present', 'manual')
    ON CONFLICT (employee_id,date) DO NOTHING
  `);

  console.log('✅  Seed complete\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// RESET
// ─────────────────────────────────────────────────────────────────────────────
async function resetDatabase(client) {
  console.log('  ⚠  Dropping all tables…');
  await client.query(`
    DROP TABLE IF EXISTS
      technician_site_visits, visitor_logs, employee_mygate_mapping,
      mygate_events, attendance_sessions, manager_client_assignments,
      attendance, contract_technicians, tasks, contracts, service_requests,
      salary, offer_letters, invoices, inventory, contact_enquiries,
      contract_requests, support_contacts, employees, clients, users,
      biometric_credentials
    CASCADE;
    DROP TYPE IF EXISTS task_source CASCADE;
    DROP VIEW IF EXISTS v_contracts_with_status;
  `);
  console.log('    ✓ all tables dropped');
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────────────────────
async function main() {
  const args        = process.argv.slice(2);
  const migrateOnly = args.includes('--migrate');
  const seedOnly    = args.includes('--seed');
  const reset       = args.includes('--reset');

  if (reset && process.env.NODE_ENV === 'production') {
    console.error('❌  --reset is not allowed in production');
    process.exit(1);
  }

  const client = await pool.connect();
  try {
    if (reset) {
      await client.query('BEGIN');
      await resetDatabase(client);
      await client.query('COMMIT');
    }

    if (!seedOnly) {
      console.log('\n🔄  Running migrations…');
      await phase1_foundation(client);
      await phase2_mygate(client);
      await phase3_operational(client);
      await phase4_triggersAndViews(client);
      console.log('✅  Migrations complete\n');
    }

    if (!migrateOnly) {
      await seed(client);
    }

    console.log('══════════════════════════════════════════════');
    console.log('  FaciliPro database ready!');
    console.log('══════════════════════════════════════════════');
    console.log('\n  All passwords: FaciliPro@2026\n');
    console.log('  admin@facilipro.com    → Admin');
    console.log('  manager@facilipro.com  → Manager');
    console.log('  employee@facilipro.com → Employee');
    console.log('  client@facilipro.com   → Client');
    console.log('\n══════════════════════════════════════════════\n');

  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('\n❌  Setup failed:', err.message);
    console.error(err.stack);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
