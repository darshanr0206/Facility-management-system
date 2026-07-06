# FaciliPro — Facility Management System

Full-stack facility management platform with MyGate gate-access integration.

**Stack:** React + TypeScript (Vite) · Node.js + Express · PostgreSQL · Prisma ORM

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [Folder Structure](#folder-structure)
3. [Setup Steps](#setup-steps)
4. [Environment Variables](#environment-variables)
5. [Prisma Usage](#prisma-usage)
6. [Database Schema](#database-schema)
7. [MyGate Integration](#mygate-integration)
8. [API Reference](#api-reference)
9. [User Roles & Credentials](#user-roles--credentials)
10. [Nightly Jobs](#nightly-jobs)
11. [Changelog](#changelog)

---

## Architecture Overview

```
frontend/          React + TypeScript (Vite) — port 5173
backend/           Node.js + Express — port 5000
  config/
    prismaClient.js  Singleton Prisma client
  prisma/
    schema.prisma    Prisma schema (source of truth)
    migrations/      Prisma migration history
  src/
    index.js       Entry point — route mounting, middleware order, graceful shutdown
    controllers/   Request handlers
    routes/        Express routers
    services/      Business logic (MyGate pipeline)
    integrations/  Third-party adapters (MyGate HMAC, schema)
    middleware/    Auth (JWT), rate limiting, error handling
    jobs/          Scheduled tasks (nightly session close)
    db/
      pool.js      PostgreSQL connection pool (raw pg, used alongside Prisma)
      setup.js     Consolidated migration + seed script
  migrations/      Legacy node-pg-migrate versioned MyGate migrations
```

---

## Folder Structure

```
facilipro/
├── start.sh                     # Unified start script (requires DATABASE_URL)
├── README.md
├── backend/
│   ├── .env                     # Backend environment (copy from .env.example)
│   ├── .env.example
│   ├── package.json
│   ├── config/
│   │   └── prismaClient.js      # Singleton PrismaClient
│   ├── prisma/
│   │   ├── schema.prisma        # Database schema (Prisma)
│   │   └── migrations/          # Prisma migration history
│   └── src/
│       ├── index.js             # App entry — mounts all routes, handles SIGINT/SIGTERM
│       ├── controllers/         # Route controllers
│       ├── routes/              # Express routers (specific routes before generic /:id)
│       ├── services/            # Business logic
│       ├── middleware/          # auth.js, error.js, rateLimiter.js
│       ├── jobs/                # closeOpenSessions.js (nightly)
│       └── db/
│           ├── pool.js          # pg Pool singleton
│           └── setup.js         # DB bootstrap script
└── frontend/
    ├── .env                     # Frontend environment
    ├── package.json
    ├── vite.config.ts
    └── src/
        ├── main.tsx
        ├── app/
        │   ├── App.tsx
        │   ├── components/      # DashboardHeader, DashboardSidebar
        │   ├── layouts/         # DashboardLayout
        │   └── pages/           # Login, dashboard/*, client/*, manager/*, employee/*
        ├── context/             # AuthContext, SettingsContext
        └── services/
            └── api.ts           # Typed fetch wrapper (handles 401/403 separately)
```

---

## Setup Steps

### Prerequisites

- Node.js ≥ 18
- PostgreSQL ≥ 14
- A database created and accessible via `DATABASE_URL`

### 1. Clone & install dependencies

```bash
# Backend
cd backend
npm install

# Frontend
cd ../frontend
npm install
```

### 2. Configure environment variables

```bash
# Backend
cp backend/.env.example backend/.env
# Edit backend/.env — set DATABASE_URL, JWT_SECRET, MYGATE_WEBHOOK_SECRET, etc.

# Frontend
# Edit frontend/.env — set VITE_API_URL=http://localhost:5000/api
```

### 3. Set up the database with Prisma

```bash
cd backend

# Generate the Prisma client from schema.prisma
npm run generate

# Apply all pending migrations to the database
npm run migrate
```

### 4. (Optional) Bootstrap seed data

```bash
npm run db:seed
```

### 5. Start the application

```bash
# From the project root — starts backend + frontend concurrently
export DATABASE_URL=postgresql://user:pass@localhost:5432/facilipro
./start.sh

# Or start each separately:
cd backend && npm run dev
cd frontend && npm run dev
```

---

## Environment Variables

### Backend (`backend/.env`)

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | ✅ | PostgreSQL connection string `postgresql://user:pass@host:5432/db` |
| `JWT_SECRET` | ✅ | Min 32 chars. Signs auth tokens. |
| `MYGATE_WEBHOOK_SECRET` | ✅ | HMAC secret from MyGate dashboard. |
| `PORT` | — | API port. Default `5000`. |
| `NODE_ENV` | — | `development` or `production`. |
| `FRONTEND_URL` | — | CORS allowed origin. Default `http://localhost:5173`. |

### Frontend (`frontend/.env`)

| Variable | Required | Description |
|---|---|---|
| `VITE_API_URL` | — | Backend base URL. Default `http://localhost:5000/api`. |

---

## Prisma Usage

Prisma is used alongside the raw `pg` pool. The Prisma client is a singleton defined in `backend/config/prismaClient.js`.

```bash
# Generate Prisma client (run after any schema change)
npm run generate
# equivalent to: prisma generate

# Apply migrations in production-safe way (no data loss)
npm run migrate
# equivalent to: prisma migrate deploy

# Open Prisma Studio (GUI for inspecting data)
npm run studio
```

### Creating a new migration (development)

```bash
cd backend
npx prisma migrate dev --name describe_your_change
```

This creates a new timestamped migration file in `prisma/migrations/` and applies it.

### Production deployment

```bash
# Always run before starting the server in production
npm run generate && npm run migrate && npm start
```

The server performs graceful shutdown — on `SIGINT` or `SIGTERM` it closes the HTTP server and calls `prisma.$disconnect()` before exiting.

---

## Database Schema

### Complete Table Map

| Table | Description | Key FKs |
|-------|-------------|---------|
| `users` | Login accounts for all roles | — |
| `employees` | Staff profiles | → users, → clients (designated) |
| `clients` | Client sites / properties | → users (login + manager) |
| `attendance` | One row per employee per day | → employees, → mygate_events |
| `attendance_sessions` | Individual gate check-in/out pairs | → attendance, → employees, → mygate_events |
| `manager_client_assignments` | Manager to client site mapping | → users, → clients |
| `service_requests` | Work requests submitted by clients | → clients |
| `work_orders` | Tasks assigned to technicians | → service_requests, → employees, → clients |
| `inventory` | Consumables and equipment stock | — |
| `invoices` | Client billing | → clients |
| `salary` | Monthly payroll per employee | → employees, → users (approver) |
| `offer_letters` | Candidate offer tracking | → users (issued_by) |
| `support_contacts` | Internal contact directory | — |
| `contact_enquiries` | Public enquiry form submissions | — |
| `mygate_events` | Raw MyGate webhook audit log (never deleted) | — |
| `employee_mygate_mapping` | Employee to MyGate user ID link | → employees, → users |
| `visitor_logs` | Gate entry/exit log for visitors, vendors, technicians | → mygate_events, → clients, → work_orders |
| `technician_site_visits` | Gate-verified on-site time per work order | → employees, → visitor_logs, → attendance_sessions, → work_orders, → clients |

### Foreign Key Dependency Order (table creation order)

```
users
employees          -> users (user_id, manager_user_id)
clients            -> users (user_id, manager_user_id)
employees          -> clients (designated_client_id) [ALTER after clients created]
mygate_events      [no outbound FKs at creation]
attendance         -> employees, -> mygate_events
attendance_sessions -> attendance, -> employees, -> mygate_events
manager_client_assignments -> users, -> clients
service_requests   -> clients
work_orders        -> service_requests, -> employees, -> clients
inventory
invoices           -> clients
salary             -> employees, -> users
offer_letters      -> users
support_contacts
contact_enquiries
employee_mygate_mapping -> employees, -> users
visitor_logs       -> mygate_events, -> clients, -> work_orders
technician_site_visits  -> employees, -> visitor_logs, -> attendance_sessions,
                           -> work_orders, -> clients
```

### Key Column Notes

**attendance**
- `source` — `mygate` (gate event) or `manual` (admin entry)
- `total_minutes` — recalculated on every checkout from all closed sessions
- `first_mygate_event_id` — FK to the CHECK_IN event that opened the day

**attendance_sessions**
- `source` — `mygate` or `manual`
- `verification_method` — `face | fingerprint | card | qr | manual | unknown`
- `orphan_checkout` — TRUE when CHECK_OUT arrived before matching CHECK_IN
- `mygate_event_id` — the specific gate event that created this session row

**mygate_events**
- Append-only audit log. Never deleted.
- `duplicate_count` increments on repeated delivery of the same event_id.

**visitor_logs / technician_site_visits**
- `duration_minutes` — PostgreSQL GENERATED ALWAYS AS STORED column, auto-calculated.

---

## MyGate Integration

### Webhook Pipeline

```
POST /api/webhooks/mygate
  1. webhookLimiter        (1000/min/IP)
  2. express.raw()         capture Buffer for HMAC
  3. verifySignature       HMAC-SHA256 + timingSafeEqual
  4. JSON.parse            body becomes object
  5. validateEnvelope      event_id, event_type, occurred_at, society_id, gate_id
  6. handleMyGateEvent     ACK 200 immediately, then setImmediate:
       storeRawEvent()     DO NOTHING insert, rowCount=0 = duplicate -> stop
       processEvent()
         CHECK_IN          attendance upsert + session insert + orphan back-fill
         CHECK_OUT         close open session + recalc minutes + tech visit
         VISITOR_ENTRY     visitor_logs insert
         VISITOR_EXIT      close open visitor_log or create orphan
```

### Idempotency (3 layers)

| Layer | Mechanism |
|-------|-----------|
| DB UNIQUE | mygate_events.event_id — cannot insert twice |
| rawStore | rowCount === 0 after DO NOTHING = duplicate, stop |
| Handler | SELECT WHERE mygate_event_id = $1 at start of each handler |

### Employee Mapping

Link each employee to their MyGate user ID before events can be processed:

```
POST /api/employees/:id/link-mygate
{ "mygate_user_id": "MGUSR-8821", "society_id": "MGS-00142" }
```

Unmapped events are stored with `unmapped = TRUE` and visible at `GET /api/mygate/unmapped`.
After linking, reprocess via `POST /api/mygate/events/:event_id/reprocess`.

---

## Quick Start

### Prerequisites

| Requirement | Version | Notes |
|-------------|---------|-------|
| Node.js | v18 or higher | `node --version` to check |
| PostgreSQL | v14 or higher | Must be running locally on port 5432 |
| Redis | Any | Optional — rate limiting falls back to in-memory without it |

### Step 1 — Create the PostgreSQL database

```bash
psql -U postgres -c "CREATE DATABASE facilipro;"
```

### Step 2 — Backend setup

```bash
cd backend
npm install
cp .env.example .env
```

Open `.env` and fill in your values. The minimum required fields:

```env
DB_HOST=localhost
DB_PORT=5432
DB_NAME=facilipro
DB_USER=postgres
DB_PASSWORD=your_postgres_password
DATABASE_URL=postgres://postgres:your_postgres_password@localhost:5432/facilipro

PORT=5000
NODE_ENV=development

# Must be at least 32 characters — server refuses to start otherwise
JWT_SECRET=facilipro_dev_secret_key_change_this_in_production

FRONTEND_URL=http://localhost:5173

# Required field — any placeholder value works for local dev
MYGATE_WEBHOOK_SECRET=dev_placeholder_secret
```

```bash
# Create all tables and seed demo data (safe to re-run on existing DB)
npm run db:setup

# Start the backend
npm run dev
```

Backend runs on **http://localhost:5000**

### Step 3 — Frontend setup (open a new terminal)

```bash
cd frontend
npm install
cp .env.example .env   # default value is already correct for local dev
npm run dev
```

Frontend runs on **http://localhost:5173** — open this in your browser.

### Troubleshooting common startup errors

| Error | Fix |
|-------|-----|
| `FATAL: JWT_SECRET must be at least 32 characters` | Make `JWT_SECRET` longer in `.env` |
| `FATAL: MYGATE_WEBHOOK_SECRET is not set` | Add `MYGATE_WEBHOOK_SECRET=any_value` to `.env` |
| `syntax error at or near "$"` | You have an older `setup.js` — replace it with the latest version |
| DB connection refused | Confirm PostgreSQL is running: `psql -U postgres -c "SELECT 1;"` |
| CORS errors in browser | Set `FRONTEND_URL=http://localhost:5173` in backend `.env` |

### Reset to a clean state (dev only)

```bash
cd backend
npm run db:reset   # drops all tables then runs full setup + seed
# Blocked automatically when NODE_ENV=production
```

---

## Environment Variables

```env
# Database
DB_HOST=localhost
DB_PORT=5432
DB_NAME=facilipro
DB_USER=postgres
DB_PASSWORD=your_password_here
DATABASE_URL=postgres://postgres:your_password@localhost:5432/facilipro

# Server
PORT=5000
NODE_ENV=development

# Auth
# Must be at least 32 characters — server refuses to start if shorter
JWT_SECRET=your_super_secret_jwt_key_change_in_production
JWT_EXPIRES_IN=7d

# CORS
FRONTEND_URL=http://localhost:5173

# MyGate — server refuses to start without MYGATE_WEBHOOK_SECRET
MYGATE_WEBHOOK_SECRET=your_hmac_secret_here
MYGATE_SOCIETY_WHITELIST=MGS-00142,MGS-00143
MYGATE_API_BASE_URL=https://api.mygate.in/v1
MYGATE_API_KEY=your_api_key_here

# Logging
LOG_LEVEL=info
```

---

## Database Setup

### Commands

```bash
npm run db:setup      # full setup: migrate + seed
npm run db:migrate    # migrations only, no seed data
npm run db:seed       # seed only, tables must exist
npm run db:reset      # DROP all + full setup (dev only, blocked in production)
```

### setup.js — what it creates

All 18 tables are created in a single transaction in the correct FK dependency order.
Each table is created with `CREATE TABLE IF NOT EXISTS` so it is safe to re-run on an existing database.

**Tables created:** users, employees, clients, mygate_events, attendance, attendance_sessions, manager_client_assignments, service_requests, work_orders, inventory, invoices, salary, offer_letters, support_contacts, contact_enquiries, employee_mygate_mapping, visitor_logs, technician_site_visits

**Indexes created:** 20+ targeted indexes including GIN on mygate_events.raw_payload, partial indexes on processed=FALSE and orphan_checkout=TRUE

**Triggers:** set_updated_at on all 13 mutable tables

**Seed data:** 9 users, 12 employees, 10 clients, 10 service requests, 10 work orders, 12 inventory items, 10 invoices, 12 salary records, 5 offer letters, 5 support contacts, today's attendance records

### node-pg-migrate (incremental upgrades only)

Use these only if you have an existing database and need to add MyGate incrementally:

```bash
npm run migrate       # apply pending migrations
npm run migrate:down  # roll back most recent
```

### Legacy files (kept for reference, not used)

| File | Replaced by |
|------|-------------|
| `src/db/migrate.js` | `setup.js` |
| `src/db/migrate_v2.js` | `setup.js` |
| `src/db/migrate_attendance_sessions.js` | `setup.js` |
| `src/db/migrate_employee_user_link.js` | `setup.js` (bug removed) |
| `src/db/migrate_biometric.js` | Deprecated — biometric removed |
| `src/db/seed.js` | `setup.js` |
| `src/db/seed_v2.js` | `setup.js` |
| `src/db/fix_user_links.js` | No longer needed |
| `src/db/index.js` | `setup.js` |

---

## API Reference

All endpoints require `Authorization: Bearer <token>` except the webhook and `/health`.

### Auth
```
POST /api/auth/login              { email, password } -> { token, user }
```

### MyGate Webhook
```
POST /api/webhooks/mygate         Receive gate events (HMAC verified, no auth)
```

### MyGate Admin
```
POST   /api/employees/:id/link-mygate
DELETE /api/employees/:id/link-mygate
GET    /api/mygate/events
GET    /api/mygate/events/unprocessed
POST   /api/mygate/events/:id/reprocess
GET    /api/mygate/unmapped
GET    /api/mygate/health
POST   /api/mygate/sessions/:id/backfill-checkin
```

### Attendance
```
GET    /api/attendance                     Paginated records
GET    /api/attendance/stats               Present/absent counts
GET    /api/attendance/monthly-summary     Per-employee month breakdown
GET    /api/attendance/sessions            Session history
GET    /api/attendance/live                Who is on-site (all sites)
GET    /api/attendance/live/:client_id     Who is on-site at one client
PATCH  /api/attendance/sessions/:id/close  Manually close open session
POST   /api/attendance                     Manual entry (admin/hr/manager)
PUT    /api/attendance/:id                 Update record
```

### Visitors
```
GET    /api/visitors
GET    /api/visitors/live
GET    /api/visitors/:id
PATCH  /api/visitors/:id/link-work-order
```

### Technician Visits
```
GET    /api/technician-visits
GET    /api/technician-visits/:id
GET    /api/work-orders/:id/gate-timeline
```

### Reports
```
GET    /api/reports/work-duration
GET    /api/reports/gate-traffic
GET    /api/reports/technician-utilization
GET    /api/reports/unmapped-events
```

### Core Resources
```
GET|POST|PUT|DELETE  /api/employees
GET|POST|PUT|DELETE  /api/clients
GET|POST|PUT|DELETE  /api/service-requests
GET|POST|PUT|DELETE  /api/work-orders
GET|POST|PUT|DELETE  /api/inventory
GET|POST|PUT|DELETE  /api/invoices
GET|POST|PUT|DELETE  /api/salary
GET|POST|PUT|DELETE  /api/offer-letters
GET|POST|PUT|DELETE  /api/support-contacts
GET                  /api/dashboard/stats
GET|POST             /api/contact
GET                  /api/employee/*
GET|PATCH            /api/manager/*
GET                  /api/client/*
GET|PUT              /api/settings
```

---

## User Roles & Credentials

Password for all accounts: **FaciliPro@2026**

| Role | Email |
|------|-------|
| Admin | admin@facilipro.ae |
| HR | hr@facilipro.ae |
| Accounts | accounts@facilipro.ae |
| Manager | manager@facilipro.ae |
| Technician | ali.hassan@facilipro.ae |
| Admin (demo) | admin@facilipro.com |
| Manager (demo) | manager@facilipro.com |
| Employee (demo) | employee@facilipro.com |
| Client (demo) | client@facilipro.com |

---

## Nightly Jobs

### closeOpenSessions.js

Closes every open `attendance_sessions` row from today where `check_out IS NULL AND check_in IS NOT NULL`.
Sets `check_out` to the site's `shift_end_time` in the site's `site_timezone`.
Skips orphan rows (`check_in IS NULL`) — those require manual backfill.

```bash
npm run job:close-sessions

# Cron
55 23 * * * node /app/src/jobs/closeOpenSessions.js
```

---

## Project Structure

```
backend/src/
  db/
    setup.js                 Single DB script (migrate + seed)
    pool.js                  pg connection pool
  controllers/
    webhookController.js
    mygateController.js
    visitorController.js
    technicianVisitController.js
  routes/
    webhook.js               POST /api/webhooks/mygate
    mygate.js
    visitors.js
    technicianVisits.js
    attendance.js            + /live, /live/:id, PATCH /sessions/:id/close
    workOrders.js            + /:id/gate-timeline
  services/mygate/
    rawStore.js
    eventProcessor.js
    handlers/checkIn.js
    handlers/checkOut.js
    handlers/visitorEntry.js
    handlers/visitorExit.js
    helpers/recalcMinutes.js
    helpers/lateDetection.js
    helpers/technicianVisit.js
  integrations/mygate/
    signatureVerifier.js
    schemaValidator.js
  middleware/
    auth.js
    rateLimiter.js
    error.js
  jobs/
    closeOpenSessions.js
  logger.js
  index.js

migrations/
  20260401000001_create_mygate_events.js
  20260401000002_create_employee_mygate_mapping.js
  20260401000003_create_visitor_logs.js
  20260401000004_create_technician_site_visits.js
  20260401000005_alter_attendance_sessions_mygate_columns.js
  20260401000006_alter_attendance_add_source.js
  20260401000007_alter_clients_shift_config.js
  20260401000008_alter_attendance_sessions_add_orphan_flag.js
  20260401000009_drop_biometric_credentials.js
```

---

## Changelog

### v6 — April 2026

**Bug fixes**
- Fixed: `DO $ BEGIN` single-dollar syntax in `setup.js` — caused `syntax error at or near "$"` on `npm run db:setup`. All 14 `DO` blocks now correctly use `$$` dollar-quoting.
- Fixed: Soft-deleted records still appearing in list and stats queries across 5 routes (`serviceRequests.js`, `invoices.js`, `tasks.js`, `employees.js`, `inventory.js`). Added `WHERE deleted_at IS NULL` to all GET list, GET stats, and GET /:id queries.

**Security & hardening (Phase 4)**
- `helmet` middleware for HTTP security headers
- JWT `jti` claim + `revoked_tokens` blocklist table; `POST /api/auth/logout` revokes token server-side
- JWT_SECRET enforced ≥ 32 characters at startup
- Rate limiters upgraded to Redis-backed store with in-memory fallback (`REDIS_URL` env var)
- Soft delete system across employees, clients, tasks, inventory, invoices, service_requests
- Audit log table + fire-and-forget helper (task CRUD, salary approval)
- Notification system — full CRUD API + event hooks (task assignment, SR status, salary approval, offer letters)

### v5 — April 2026

**Database consolidation**
- Single `setup.js` replaces 8 separate legacy migration and seed files
- Correct 18-table creation order respecting all FK dependencies
- Fixed: `total_duration_minutes` (unused duplicate column) removed
- Fixed: `check_in_address` / `check_out_address` were missing from `attendance_sessions` in migrate_v2
- Fixed: `idx_employees_user_id` was defined twice across files
- Fixed: `migrate_employee_user_link.js` created a duplicate `.in` user — removed from flow
- Fixed: `offer_letters.issued_by` FK now seeded with correct admin user ID
- Fixed: consistent 12-employee dataset across all seeds

**MyGate integration**
- HMAC-SHA256 webhook verification with timing-safe comparison
- 4-event pipeline: CHECK_IN, CHECK_OUT, VISITOR_ENTRY, VISITOR_EXIT
- 3-layer idempotency guard
- v1.1 A1: DO NOTHING + rowCount=0 (not DO UPDATE)
- v1.1 A2: fresh errClient after ROLLBACK
- v1.1 B1: orphan checkout back-fill
- v1.1 B3: multiple CHECK_OUTs create orphan rows
- Nightly job auto-closes open sessions at shift end
- 4 new report endpoints

**Infrastructure**
- pino structured logging
- 3-tier rate limiting
- Startup guards for missing secrets

**Frontend**
- Biometric system fully removed (biometric/ folder deleted)
- Employee portal: Check In / Check Out buttons retained in My Attendance page
