import type { ExtendedError } from 'socket.io';
import { verifyAccessToken } from '../utils/tokens.js';
import { logger } from '../utils/logger.js';
import type { AppSocket } from './socket.types.js';

/**
 * Runs ONCE per connection attempt, before the connection is established.
 * The token comes from the handshake `auth` object (never from the URL query string, which
 * ends up in proxy / access logs).
 */
export async function authenticateSocket(
  socket: AppSocket,
  next: (err?: ExtendedError) => void,
): Promise<void> {
  const token = socket.handshake.auth?.token;
  if (typeof token !== 'string' || token.length === 0) {
    return next(new Error('UNAUTHORIZED: missing access token'));
  }
  try {
    const { userId, expiresAt } = await verifyAccessToken(token);
    // Identity is taken from the signed token. Event payloads are never trusted for userId.
    socket.data.userId = userId;
    socket.data.expiresAt = expiresAt;
    next();
  } catch {
    logger.debug({ socketId: socket.id }, 'Socket auth rejected');
    // Same message for expired / tampered / wrong audience.
    next(new Error('UNAUTHORIZED: invalid or expired access token'));
  }
}
