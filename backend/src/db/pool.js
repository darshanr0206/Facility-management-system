const { Pool } = require("pg");
const logger = require("../logger");
require("dotenv").config();

// FIX [M-5]: Added SSL support for production cloud databases (RDS, Supabase,
// Neon, etc.). SSL is enabled only when NODE_ENV=production to keep local
// dev simple. Set DB_SSL_REJECT_UNAUTHORIZED=false only for self-signed certs.
const sslConfig = process.env.NODE_ENV === "production"
  ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false" }
  : false;

const pool = new Pool({
  host:     process.env.DB_HOST     || "localhost",
  port:     parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME     || "facilipro",
  user:     process.env.DB_USER     || "postgres",
  password: process.env.DB_PASSWORD,
  max:      parseInt(process.env.DB_POOL_MAX) || 20,
  idleTimeoutMillis:       60_000,
  connectionTimeoutMillis: 10_000,
  ...(sslConfig ? { ssl: sslConfig } : {}),
});

// Log idle client errors but do NOT crash the process.
// A single dropped idle connection should not take down the entire server.
pool.on("error", (err) => {
  logger.error({ err }, "Unexpected error on idle PostgreSQL client");
});

// Test connection on startup
pool.connect((err, client, release) => {
  if (err) {
    logger.error({ err }, "Failed to connect to PostgreSQL");
    return;
  }
  release();
  logger.info("Connected to PostgreSQL database");
});

module.exports = pool;
