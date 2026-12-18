import { z } from 'zod';
import { AppError } from '../../errors/AppError.js';
import { requireChannelAccess } from '../../modules/authz/authz.service.js';
import { CHANNEL_ROOM_PREFIX, MAX_CHANNEL_ROOMS_PER_SOCKET, channelRoom } from '../rooms.js';
import { socketHandler } from '../socket.errors.js';
import type { AppSocket } from '../socket.types.js';

const channelPayload = z.object({ channelId: z.uuid() });

function joinedChannelRooms(socket: AppSocket): number {
  let n = 0;
  for (const room of socket.rooms) if (room.startsWith(CHANNEL_ROOM_PREFIX)) n++;
  return n;
}

export function registerChannelHandlers(socket: AppSocket): void {
  // Authorization is re-checked on EVERY join using the same service the REST API uses
  // (workspace membership + private channel membership).
  socket.on(
    'channel:join',
    socketHandler(socket, 'channel:join', channelPayload, async ({ channelId }) => {
      await requireChannelAccess(socket.data.userId, channelId);

      const room = channelRoom(channelId);
      if (!socket.rooms.has(room) && joinedChannelRooms(socket) >= MAX_CHANNEL_ROOMS_PER_SOCKET) {
        throw AppError.badRequest(
          `Too many channel subscriptions (max ${MAX_CHANNEL_ROOMS_PER_SOCKET})`,
        );
      }
      await socket.join(room); // idempotent: joining twice is harmless
      return { channelId };
    }),
  );

  socket.on(
    'channel:leave',
    socketHandler(socket, 'channel:leave', channelPayload, async ({ channelId }) => {
      await socket.leave(channelRoom(channelId));
      return { channelId };
    }),
  );
}
