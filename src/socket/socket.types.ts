import type { Server, Socket } from 'socket.io';

/** Standard acknowledgement envelope: every event answers with one of these. */
export interface AckSuccess<T = Record<string, never>> {
  ok: true;
  data: T;
}
export interface AckFailure {
  ok: false;
  error: { code: string; message: string; details?: unknown };
}
export type AckResponse<T = Record<string, never>> = AckSuccess<T> | AckFailure;
export type Ack<T = Record<string, never>> = (response: AckResponse<T>) => void;

export interface ChannelPayload {
  channelId: string;
}

/** Events the CLIENT sends to the server. */
export interface ClientToServerEvents {
  'channel:join': (payload: ChannelPayload, ack?: Ack<ChannelPayload>) => void;
  'channel:leave': (payload: ChannelPayload, ack?: Ack<ChannelPayload>) => void;
  /** Dev-only room broadcast check (disabled in production). Replaced by message:send on Day 6. */
  'room:ping': (payload: ChannelPayload & { text?: string }, ack?: Ack) => void;
}

/** Events the SERVER sends to clients. */
export interface ServerToClientEvents {
  'room:pong': (payload: { channelId: string; from: string; text: string }) => void;
  /** The user lost access to this channel (removed from channel/workspace). */
  'channel:removed': (payload: { channelId: string }) => void;
  /** Access token expired: the socket is about to be closed. Reconnect with a fresh token. */
  'auth:expired': () => void;
}

export type InterServerEvents = Record<string, never>;

/** Server-side per-socket data. Identity comes ONLY from the verified token. */
export interface SocketData {
  userId: string;
  /** Access token expiry, seconds since epoch. */
  expiresAt: number;
}

export type AppServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;
export type AppSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;
