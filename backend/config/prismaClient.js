'use strict';

/**
 * FaciliPro — Prisma Client Singleton
 * ------------------------------------
 * Ensures only one PrismaClient instance is created across
 * the application (and across hot-reloads in development).
 *
 * Usage:
 *   const prisma = require('../config/prismaClient');
 */

const { PrismaClient } = require('@prisma/client');

const globalForPrisma = globalThis;

const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log:
      process.env.NODE_ENV === 'development'
        ? ['query', 'info', 'warn', 'error']
        : ['warn', 'error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

module.exports = prisma;
