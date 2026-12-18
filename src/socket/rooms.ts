/** Room naming in one place so nobody invents a second convention. */
export const channelRoom = (channelId: string) => `channel:${channelId}`;
export const userRoom = (userId: string) => `user:${userId}`;

export const CHANNEL_ROOM_PREFIX = 'channel:';
/** A single socket can't subscribe to unlimited rooms (memory / fan-out abuse). */
export const MAX_CHANNEL_ROOMS_PER_SOCKET = 100;
