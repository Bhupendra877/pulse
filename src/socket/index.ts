import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';
import { addConnection, removeConnection } from './connections.js';
import { registerChannelHandlers } from './handlers/channel.handler.js';
import { registerDevHandlers } from './handlers/dev.handler.js';
import { setIO } from './registry.js';
import { userRoom } from './rooms.js';
import { authenticateSocket } from './socket.middleware.js';
import type {
  AppServer,
  ClientToServerEvents,
  InterServerEvents,
  ServerToClientEvents,
  SocketData,
} from './socket.types.js';

/** Attaches Socket.IO to the SAME http.Server Express uses (one port, one process). */
export function createSocketServer(httpServer: HttpServer): AppServer {
  const io: AppServer = new Server<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData
  >(httpServer, {
    cors: { origin: config.corsOrigins, credentials: true },
    pingInterval: config.socket.pingIntervalMs, // server pings this often...
    pingTimeout: config.socket.pingTimeoutMs, // ...and drops the client if no pong within this
    connectTimeout: config.socket.connectTimeoutMs, // handshake must finish in time
    maxHttpBufferSize: config.socket.maxPayloadBytes, // max size of one event payload
  });

  io.use(authenticateSocket);

  io.on('connection', (socket) => {
    const { userId, expiresAt } = socket.data;
    const total = addConnection(userId, socket.id);
    socket.join(userRoom(userId)); // lets us target "all devices of user X"
    logger.info(
      {
        socketId: socket.id,
        userId,
        transport: socket.conn.transport.name,
        userConnections: total,
      },
      'Socket connected',
    );

    // Token expiry for a LONG-LIVED connection: auth was checked once at connect time, so we
    // enforce the expiry ourselves. The client must reconnect with a fresh access token.
    const msUntilExpiry = Math.min(Math.max(expiresAt * 1000 - Date.now(), 0), 2 ** 31 - 1);
    const expiryTimer = setTimeout(() => {
      socket.emit('auth:expired');
      socket.disconnect(true);
    }, msUntilExpiry);
    expiryTimer.unref();

    registerChannelHandlers(socket);
    registerDevHandlers(socket);

    socket.on('disconnect', (reason) => {
      clearTimeout(expiryTimer);
      const remaining = removeConnection(userId, socket.id);
      logger.info(
        { socketId: socket.id, userId, reason, userConnections: remaining },
        'Socket disconnected',
      );
    });
  });

  setIO(io);
  return io;
}

export async function closeSocketServer(io: AppServer): Promise<void> {
  setIO(undefined);
  await io.close(); // disconnects all clients and closes the underlying http server
}
