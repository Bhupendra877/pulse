import type { AppServer } from './socket.types.js';
import { CHANNEL_ROOM_PREFIX, channelRoom, userRoom } from './rooms.js';

let io: AppServer | undefined;

export const setIO = (server: AppServer | undefined) => {
  io = server;
};
export const getIO = () => io;

/**
 * Membership revocation for ALREADY-CONNECTED sockets. REST services call this after a user
 * loses access, so they stop receiving that channel's events immediately (not on next reconnect).
 * No-op when Socket.IO isn't running (e.g. REST-only tests).
 */
export async function revokeChannelAccess(userId: string, channelId: string): Promise<void> {
  if (!io) return;
  io.in(userRoom(userId)).socketsLeave(channelRoom(channelId));
  io.to(userRoom(userId)).emit('channel:removed', { channelId });
}

export async function revokeChannelsAccess(userId: string, channelIds: string[]): Promise<void> {
  for (const id of channelIds) await revokeChannelAccess(userId, id);
}

export { CHANNEL_ROOM_PREFIX };
