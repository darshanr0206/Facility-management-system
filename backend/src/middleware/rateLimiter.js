/**
 * src/middleware/rateLimiter.js
 * Three-tier rate limiting per spec Section D.
 *
 * Store strategy:
 *   - If REDIS_URL is set: use RedisStore (rate-limit-redis + ioredis)
 *     -> counters survive restarts and are shared across multiple API instances
 *   - Otherwise: fall back to in-memory store (acceptable for single-instance dev)
 *
 * Tiers:
 *   webhookLimiter  -- /api/webhooks/mygate   -> 1000 req/min/IP
 *   authLimiter     -- /api/auth/*            -> 20 req/15min/IP
 *   apiLimiter      -- /api/* (all others)    -> 300 req/min/IP
 */
const rateLimit = require('express-rate-limit');
const logger    = require('../logger');

// -- Store factory -------------------------------------------------------------
let storeFactory = null; // null -> use default in-memory store

if (process.env.REDIS_URL) {
  try {
    const { default: RedisStore } = require('rate-limit-redis');
    const Redis = require('ioredis');

    const redis = new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: 2,
      enableReadyCheck: false,
      lazyConnect: true,
    });

    redis.on('error', (err) =>
      logger.warn({ err: err.message }, 'Redis rate-limit store error')
    );

    // Factory: each limiter gets its own key-prefix so their counters don't collide
    storeFactory = (prefix) => new RedisStore({
      sendCommand: (...args) => redis.call(...args),
      prefix: `rl:${prefix}:`,
    });

    logger.info({ url: process.env.REDIS_URL }, 'Rate limiter: using Redis store');
  } catch (err) {
    logger.warn({ err: err.message }, 'rate-limit-redis/ioredis unavailable -- falling back to memory store');
  }
} else {
  logger.info('Rate limiter: REDIS_URL not set -- using in-memory store (single-instance only)');
}

// -- Helper: build a limiter, attaching Redis store when available -------------
function makeLimiter(prefix, opts) {
  return rateLimit({
    ...opts,
    standardHeaders: true,
    legacyHeaders:   false,
    ...(storeFactory ? { store: storeFactory(prefix) } : {}),
  });
}

// -- Webhook endpoint: MyGate may burst on reconnect --------------------------
const webhookLimiter = makeLimiter('webhook', {
  windowMs: 60 * 1000,
  max:      1000,
  message:  { error: 'Too many requests -- webhook rate limit exceeded' },
});

// -- Auth endpoints: brute-force protection -----------------------------------
const authLimiter = makeLimiter('auth', {
  windowMs: 15 * 60 * 1000,
  max:      20,
  message:  { error: 'Too many authentication attempts. Try again in 15 minutes.' },
});

// -- General API --------------------------------------------------------------
const apiLimiter = makeLimiter('api', {
  windowMs: 60 * 1000,
  max:      300,
  message:  { error: 'Too many requests. Please slow down.' },
});

module.exports = { webhookLimiter, authLimiter, apiLimiter };
