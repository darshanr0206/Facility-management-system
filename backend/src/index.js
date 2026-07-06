/**
 * src/index.js — FaciliPro API
 *
 * CRITICAL MOUNT ORDER (MyGate spec Section 5.2 + v1.1 D2):
 *   1. Rate limiters BEFORE all routes
 *   2. Webhook route BEFORE express.json() — needs raw Buffer for HMAC
 *   3. express.json() AFTER webhook route
 *   4. All remaining routes follow
 *
 * Biometric routes removed per spec Section 11.3.
 *
 * REFACTOR v2:
 *   - /api/work-orders  → /api/tasks       (backward-compat alias preserved)
 *   - /api/contracts    added (new module)
 */
require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const helmet  = require('helmet');

// ── Startup guards ────────────────────────────────────────────────────────────
if (!process.env.DATABASE_URL) {
  console.error('❌  FATAL: DATABASE_URL is not set. Refusing to start.');
  process.exit(1);
}
if (!process.env.MYGATE_WEBHOOK_SECRET) {
  console.error('❌  FATAL: MYGATE_WEBHOOK_SECRET is not set. Refusing to start.');
  process.exit(1);
}
if (!process.env.JWT_SECRET) {
  console.error('❌  FATAL: JWT_SECRET is not set. Refusing to start.');
  process.exit(1);
}
if (process.env.JWT_SECRET.length < 32) {
  console.error('❌  FATAL: JWT_SECRET must be at least 32 characters. Refusing to start.');
  process.exit(1);
}

// ── Existing routes (unchanged) ───────────────────────────────────────────────
const authRoutes           = require('./routes/auth');
const employeeRoutes       = require('./routes/employees');
const attendanceRoutes     = require('./routes/attendance');
const clientRoutes         = require('./routes/clients');
const serviceRequestRoutes = require('./routes/serviceRequests');
const inventoryRoutes      = require('./routes/inventory');
const invoiceRoutes        = require('./routes/invoices');
const salaryRoutes         = require('./routes/salary');
const offerLetterRoutes    = require('./routes/offerLetters');
const supportContactRoutes = require('./routes/supportContacts');
const contactRoutes        = require('./routes/contact');
const dashboardRoutes      = require('./routes/dashboard');
const employeeSelfRoutes   = require('./routes/employee');
const managerRoutes        = require('./routes/manager');
const clientPortalRoutes   = require('./routes/clientPortal');
const settingsRoutes       = require('./routes/settings');
const notificationRoutes   = require('./routes/notifications');

// ── Refactored / new routes ───────────────────────────────────────────────────
const taskRoutes            = require('./routes/tasks');       // ← was workOrders
const contractRoutes        = require('./routes/contracts');   // ← NEW

// ── New MyGate routes ─────────────────────────────────────────────────────────
const webhookRoutes         = require('./routes/webhook');
const mygateRoutes          = require('./routes/mygate');
const visitorRoutes         = require('./routes/visitors');
const technicianVisitRoutes = require('./routes/technicianVisits');

// ── Middleware ────────────────────────────────────────────────────────────────
const { errorHandler, notFound }                  = require('./middleware/error');
const { webhookLimiter, authLimiter, apiLimiter } = require('./middleware/rateLimiter');
const logger = require('./logger');

const app = express();

// ── Security headers ─────────────────────────────────────────────────────────
app.use(helmet({
  // Allow inline scripts in dev; tighten in production via env
  contentSecurityPolicy: process.env.NODE_ENV === 'production' ? undefined : false,
}));

// ── CORS ──────────────────────────────────────────────────────────────────────
app.use(cors({
  origin:      process.env.FRONTEND_URL || 'http://localhost:5173',
  credentials: true,
}));

// ── Rate limiters — BEFORE all routes (spec D2) ───────────────────────────────
app.use('/api/webhooks/mygate', webhookLimiter);
app.use('/api/auth',            authLimiter);
app.use('/api',                 apiLimiter);

// ── WEBHOOK — BEFORE express.json() (spec Section 5.2) ───────────────────────
app.use('/api/webhooks', webhookRoutes);

// ── Body parsers — AFTER webhook route ───────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ── Dev request logger ────────────────────────────────────────────────────────
if (process.env.NODE_ENV !== 'production') {
  app.use((req, _res, next) => {
    logger.debug({ method: req.method, path: req.path }, 'Request');
    next();
  });
}

// ── Health check ──────────────────────────────────────────────────────────────
app.get('/health', (_req, res) =>
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
);

// ── Existing API routes ───────────────────────────────────────────────────────
app.use('/api/auth',             authRoutes);
app.use('/api/dashboard',        dashboardRoutes);
app.use('/api/employees',        employeeRoutes);
app.use('/api/attendance',       attendanceRoutes);
app.use('/api/clients',          clientRoutes);
app.use('/api/service-requests', serviceRequestRoutes);
app.use('/api/inventory',        inventoryRoutes);
app.use('/api/invoices',         invoiceRoutes);
app.use('/api/salary',           salaryRoutes);
app.use('/api/offer-letters',    offerLetterRoutes);
app.use('/api/support-contacts', supportContactRoutes);
app.use('/api/contact',          contactRoutes);
app.use('/api/employee',         employeeSelfRoutes);
app.use('/api/manager',          managerRoutes);
app.use('/api/client',           clientPortalRoutes);
app.use('/api/settings',         settingsRoutes);
app.use('/api/notifications',     notificationRoutes);

// ── Refactored routes ─────────────────────────────────────────────────────────
app.use('/api/tasks',            taskRoutes);          // ← PRIMARY (new URL)
app.use('/api/work-orders',      taskRoutes);          // ← BACKWARD-COMPAT alias
app.use('/api/contracts',        contractRoutes);      // ← NEW

// ── New MyGate API routes ──────────────────────────────────────────────────────
// FIX [M-6]: mygateRoutes was double-mounted at both /api/mygate and /api,
//   causing all mygate sub-routes to also match bare /api/* paths.
// FIX [M-7]: technicianVisitRoutes was mounted at /api with no prefix,
//   making /technician-visits and /reports match at top-level /api/*.
//   Routes inside technicianVisits.js already contain full path segments
//   (/technician-visits/*, /reports/*) so mounting at /api is correct —
//   but the bare /api double-mount for mygate is removed.
app.use('/api/mygate',   mygateRoutes);
app.use('/api/visitors', visitorRoutes);
app.use('/api',          technicianVisitRoutes);   // /api/technician-visits + /api/reports

// ── Error handlers ────────────────────────────────────────────────────────────
app.use(notFound);
app.use(errorHandler);

// ── Require Prisma client (for graceful shutdown) ────────────────────────────
const prisma = require('../config/prismaClient');

// ── Start ─────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;
const server = app.listen(PORT, () => {
  logger.info({ port: PORT, env: process.env.NODE_ENV || 'development' }, '🚀 FaciliPro API started');
  console.log(`🚀 FaciliPro API on http://localhost:${PORT}`);
});

// ── Graceful shutdown ─────────────────────────────────────────────────────────
async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down gracefully…');
  server.close(async () => {
    try {
      await prisma.$disconnect();
      logger.info('Prisma disconnected. Goodbye.');
    } catch (err) {
      logger.error({ err }, 'Error disconnecting Prisma');
    }
    process.exit(0);
  });
}

process.on('SIGINT',  () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

module.exports = app;
