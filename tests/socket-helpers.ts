import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../src/app.js';
import { createSocketServer } from '../src/socket/index.js';
import type { AppServer } from '../src/socket/socket.types.js';
import { bearer, type TestUser } from './helpers.js';

export interface TestServer {
  app: Express;
  http: HttpServer;
  io: AppServer;
  url: string;
  close: () => Promise<void>;
}

/** Real http.Server on a random port, with Express + Socket.IO sharing it (like production). */
export async function startTestServer(): Promise<TestServer> {
  const app = createApp();
  const http = createServer(app);
  const io = createSocketServer(http);
  await new Promise<void>((resolve) => http.listen(0, resolve));
  const { port } = http.address() as AddressInfo;
  return {
    app,
    http,
    io,
    url: `http://localhost:${port}`,
    // io.close() also closes the http server.
    close: async () => {
      await io.close();
    },
  };
}

const open: Socket[] = [];

export function connectClient(url: string, token?: string): Socket {
  const socket = connect(url, {
    transports: ['websocket'],
    auth: token === undefined ? {} : { token },
    reconnection: false,
    forceNew: true,
  });
  open.push(socket);
  return socket;
}

export function closeClients() {
  while (open.length) open.pop()?.close();
}

/** Resolves on 'connect', rejects with the server's message on 'connect_error'. */
export const whenConnected = (s: Socket) =>
  new Promise<Socket>((resolve, reject) => {
    s.once('connect', () => resolve(s));
    s.once('connect_error', (err) => reject(err));
  });

export const connectedClient = async (url: string, user: TestUser) =>
  whenConnected(connectClient(url, user.token));

export const once = <T = unknown>(s: Socket, event: string, timeoutMs = 2000) =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out waiting for "${event}"`)), timeoutMs);
    s.once(event, (data: T) => {
      clearTimeout(t);
      resolve(data);
    });
  });

/** Asserts that `event` does NOT arrive within `ms`. */
export const expectNoEvent = (s: Socket, event: string, ms = 300) =>
  new Promise<void>((resolve, reject) => {
    const handler = () => reject(new Error(`unexpected "${event}" event`));
    s.once(event, handler);
    setTimeout(() => {
      s.off(event, handler);
      resolve();
    }, ms);
  });

export interface AckResult {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: { code: string; message: string; details?: unknown };
}

export const emitAck = (s: Socket, event: string, payload: unknown) =>
  new Promise<AckResult>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no ack for "${event}"`)), 2000);
    s.emit(event, payload, (res: AckResult) => {
      clearTimeout(t);
      resolve(res);
    });
  });

// ---- REST helpers to build fixtures ----
export async function createWorkspaceWithChannels(owner: TestUser, app: Express, slug = 'acme') {
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set(bearer(owner))
    .send({ name: slug, slug })
    .expect(201);
  const workspaceId = ws.body.data.workspace.id as string;
  const list = await request(app)
    .get(`/api/v1/workspaces/${workspaceId}/channels`)
    .set(bearer(owner));
  const generalId = list.body.data.channels[0].id as string;
  const priv = await request(app)
    .post(`/api/v1/workspaces/${workspaceId}/channels`)
    .set(bearer(owner))
    .send({ name: 'private-room', type: 'PRIVATE' })
    .expect(201);
  return { workspaceId, generalId, privateId: priv.body.data.channel.id as string };
}

export async function addWorkspaceMember(
  app: Express,
  actor: TestUser,
  workspaceId: string,
  user: TestUser,
) {
  await request(app)
    .post(`/api/v1/workspaces/${workspaceId}/members`)
    .set(bearer(actor))
    .send({ email: user.email })
    .expect(201);
}
