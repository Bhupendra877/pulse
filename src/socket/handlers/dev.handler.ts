import { z } from 'zod';
import { config } from '../../config/index.js';
import { AppError } from '../../errors/AppError.js';
import { channelRoom } from '../rooms.js';
import { socketHandler } from '../socket.errors.js';
import type { AppSocket } from '../socket.types.js';

const pingPayload = z.object({
  channelId: z.uuid(),
  text: z.string().max(200).default('ping'),
});

/**
 * DEV-ONLY: proves room-scoped broadcasting before real messaging exists (Day 6 replaces this
 * with message:send + persistence). Not registered in production.
 */
export function registerDevHandlers(socket: AppSocket): void {
  if (config.isProduction) return;

  socket.on(
    'room:ping',
    socketHandler(socket, 'room:ping', pingPayload, ({ channelId, text }) => {
      // Only sockets that already passed channel:join may broadcast into the room.
      if (!socket.rooms.has(channelRoom(channelId))) {
        throw AppError.forbidden('Join the channel before sending to it');
      }
      // `from` is the authenticated id, never something the client supplied.
      socket
        .to(channelRoom(channelId))
        .emit('room:pong', { channelId, from: socket.data.userId, text });
      return {};
    }),
  );
}
