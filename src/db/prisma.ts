import { PrismaPg } from '@prisma/adapter-pg';
import { config } from '../config/index.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { logger } from '../utils/logger.js';

// One reusable client for the whole process. Creating a client per request would
// open a new connection pool every time and exhaust Postgres connections.
const adapter = new PrismaPg({ connectionString: config.databaseUrl });

export const prisma = new PrismaClient({ adapter });

/** Startup check: fail fast if the database is unreachable. */
export async function connectDatabase(retries = 5, delayMs = 1000): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await prisma.$queryRaw`SELECT 1`;
      logger.info('Database connection established');
      return;
    } catch (err) {
      if (attempt >= retries) {
        logger.error({ err }, 'Could not connect to the database');
        throw err;
      }
      logger.warn({ attempt, retries }, 'Database not ready, retrying');
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
  logger.info('Database disconnected');
}
