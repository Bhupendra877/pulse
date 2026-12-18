/**
 * Tracks which sockets belong to which user (a user can have many tabs/devices).
 * In-memory = this process only. Day 8 replaces the need for it with Redis.
 */
const byUser = new Map<string, Set<string>>();

export function addConnection(userId: string, socketId: string): number {
  let sockets = byUser.get(userId);
  if (!sockets) {
    sockets = new Set();
    byUser.set(userId, sockets);
  }
  sockets.add(socketId);
  return sockets.size;
}

export function removeConnection(userId: string, socketId: string): number {
  const sockets = byUser.get(userId);
  if (!sockets) return 0;
  sockets.delete(socketId);
  if (sockets.size === 0) byUser.delete(userId);
  return sockets.size;
}

export const connectionCount = (userId: string) => byUser.get(userId)?.size ?? 0;
export const totalConnectedUsers = () => byUser.size;
