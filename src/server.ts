import { createServer } from 'node:http';
import { createApp } from './app.js';
import { config } from './config/index.js';
import { connectDatabase, disconnectDatabase } from './db/prisma.js';
import { createSocketServer } from './socket/index.js';
import { logger } from './utils/logger.js';

const app = createApp();

// Explicit http.Server (not app.listen): Express and Socket.IO share this one server/port.
const server = createServer(app);
const io = createSocketServer(server);

async function start() {
  // Don't accept traffic until the database is reachable.
  await connectDatabase();
  server.listen(config.port, () => {
    logger.info({ port: config.port, env: config.env }, 'Pulse server listening');
  });
}

start().catch((err) => {
  logger.fatal({ err }, 'Failed to start server');
  process.exit(1);
});

function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  // io.close() disconnects every socket AND closes the underlying http server.
  io.close(async (err) => {
    try {
      await disconnectDatabase();
    } catch (dbErr) {
      logger.error({ err: dbErr }, 'Error disconnecting database');
    }
    if (err) {
      logger.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
    process.exit(0);
  });
  // Force exit if connections refuse to close.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  logger.fatal({ reason }, 'Unhandled rejection');
  process.exit(1);
});
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  process.exit(1);
});
