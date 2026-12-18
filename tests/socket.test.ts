import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { connectionCount, totalConnectedUsers } from '../src/socket/connections.js';
import { bearer, createUser, resetDb } from './helpers.js';
import {
  addWorkspaceMember,
  closeClients,
  connectClient,
  connectedClient,
  createWorkspaceWithChannels,
  emitAck,
  expectNoEvent,
  once,
  startTestServer,
  whenConnected,
  type TestServer,
} from './socket-helpers.js';

let server: TestServer;

beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
  await resetDb();
  await prisma.$disconnect();
});
beforeEach(resetDb);
afterEach(closeClients);

const waitFor = async (cond: () => boolean, ms = 1500) => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 20));
  }
};

async function signToken(
  userId: string,
  opts: { expSecondsFromNow: number; aud?: string; secret?: string },
) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuer('pulse')
    .setAudience(opts.aud ?? 'pulse-clients')
    .setIssuedAt(now - 10)
    .setExpirationTime(now + opts.expSecondsFromNow)
    .sign(new TextEncoder().encode(opts.secret ?? process.env.JWT_ACCESS_SECRET!));
}

describe('REST and Socket.IO share one HTTP server', () => {
  it('serves REST and WebSocket on the same port', async () => {
    const user = await createUser(server.app);
    await request(server.url).get('/health').expect(200);
    const socket = await connectedClient(server.url, user);
    expect(socket.connected).toBe(true);
  });
});

describe('socket authentication', () => {
  it('rejects a connection with no token', async () => {
    await expect(whenConnected(connectClient(server.url))).rejects.toThrow(/UNAUTHORIZED/);
  });

  it('rejects a garbage token', async () => {
    await expect(whenConnected(connectClient(server.url, 'not.a.jwt'))).rejects.toThrow(
      /UNAUTHORIZED/,
    );
  });

  it('rejects an expired token', async () => {
    const user = await createUser(server.app);
    const expired = await signToken(user.id, { expSecondsFromNow: -60 });
    await expect(whenConnected(connectClient(server.url, expired))).rejects.toThrow(/UNAUTHORIZED/);
  });

  it('rejects wrong audience and wrong signing secret', async () => {
    const user = await createUser(server.app);
    const wrongAud = await signToken(user.id, { expSecondsFromNow: 600, aud: 'someone-else' });
    const forged = await signToken(user.id, {
      expSecondsFromNow: 600,
      secret: 'attacker-secret-attacker-secret-attacker',
    });
    await expect(whenConnected(connectClient(server.url, wrongAud))).rejects.toThrow(
      /UNAUTHORIZED/,
    );
    await expect(whenConnected(connectClient(server.url, forged))).rejects.toThrow(/UNAUTHORIZED/);
  });

  it('does not read the token from the query string', async () => {
    const user = await createUser(server.app);
    const { io: connect } = await import('socket.io-client');
    const s = connect(server.url, {
      transports: ['websocket'],
      query: { token: user.token },
      reconnection: false,
      forceNew: true,
    });
    await expect(whenConnected(s)).rejects.toThrow(/UNAUTHORIZED/);
    s.close();
  });

  it('takes identity from the token, ignoring any userId a client tries to supply', async () => {
    const [a, b] = [await createUser(server.app), await createUser(server.app)];
    const { io: connect } = await import('socket.io-client');
    const s = connect(server.url, {
      transports: ['websocket'],
      auth: { token: a.token, userId: b.id },
      reconnection: false,
      forceNew: true,
    });
    await whenConnected(s);
    const sockets = await server.io.fetchSockets();
    const mine = sockets.find((x) => x.id === s.id);
    expect(mine?.data.userId).toBe(a.id);
    s.close();
  });
});

describe('connection lifecycle', () => {
  it('tracks multiple connections per user and cleans up on disconnect', async () => {
    const user = await createUser(server.app);
    const s1 = await connectedClient(server.url, user);
    const s2 = await connectedClient(server.url, user);
    const s3 = await connectedClient(server.url, user);
    expect(connectionCount(user.id)).toBe(3);

    s1.close();
    await waitFor(() => connectionCount(user.id) === 2);
    s2.close();
    s3.close();
    await waitFor(() => connectionCount(user.id) === 0);
    expect(totalConnectedUsers()).toBe(0);
  });

  it('puts every connection of a user in their user:<id> room', async () => {
    const user = await createUser(server.app);
    await connectedClient(server.url, user);
    await connectedClient(server.url, user);
    const inRoom = await server.io.in(`user:${user.id}`).fetchSockets();
    expect(inRoom).toHaveLength(2);
  });

  it('a user can disconnect and reconnect with a valid token', async () => {
    const user = await createUser(server.app);
    const first = await connectedClient(server.url, user);
    first.close();
    await waitFor(() => connectionCount(user.id) === 0);
    const second = await connectedClient(server.url, user);
    expect(second.connected).toBe(true);
    expect(connectionCount(user.id)).toBe(1);
  });

  it('closes a connection when its access token expires, telling the client first', async () => {
    const user = await createUser(server.app);
    const shortLived = await signToken(user.id, { expSecondsFromNow: 2 });
    const s = await whenConnected(connectClient(server.url, shortLived));
    const expired = once(s, 'auth:expired', 4000);
    const disconnected = once<string>(s, 'disconnect', 4000);
    await expired;
    expect(await disconnected).toBe('io server disconnect');
    // and reconnecting with the same (now expired) token is refused
    await expect(whenConnected(connectClient(server.url, shortLived))).rejects.toThrow(
      /UNAUTHORIZED/,
    );
  }, 10_000);
});

describe('channel rooms and authorization', () => {
  async function fixture() {
    const owner = await createUser(server.app, 'Owner');
    const member = await createUser(server.app, 'Member');
    const outsider = await createUser(server.app, 'Outsider');
    const ids = await createWorkspaceWithChannels(owner, server.app);
    await addWorkspaceMember(server.app, owner, ids.workspaceId, member);
    return { owner, member, outsider, ...ids };
  }

  it('lets a workspace member join a public channel', async () => {
    const { member, generalId } = await fixture();
    const s = await connectedClient(server.url, member);
    const res = await emitAck(s, 'channel:join', { channelId: generalId });
    expect(res).toEqual({ ok: true, data: { channelId: generalId } });
  });

  it('rejects a user from another workspace (NOT_FOUND, no hint it exists)', async () => {
    const { outsider, generalId } = await fixture();
    const s = await connectedClient(server.url, outsider);
    const res = await emitAck(s, 'channel:join', { channelId: generalId });
    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe('NOT_FOUND');
    const inRoom = await server.io.in(`channel:${generalId}`).fetchSockets();
    expect(inRoom).toHaveLength(0);
  });

  it('rejects a workspace member who is not in a PRIVATE channel, allows once added', async () => {
    const { owner, member, privateId } = await fixture();
    const s = await connectedClient(server.url, member);
    expect((await emitAck(s, 'channel:join', { channelId: privateId })).error?.code).toBe(
      'NOT_FOUND',
    );

    await request(server.app)
      .post(`/api/v1/channels/${privateId}/members`)
      .set(bearer(owner))
      .send({ userId: member.id })
      .expect(201);
    expect((await emitAck(s, 'channel:join', { channelId: privateId })).ok).toBe(true);
  });

  it.each([
    ['missing channelId', {}],
    ['non-uuid channelId', { channelId: 'abc' }],
    ['number channelId', { channelId: 123 }],
    ['null payload', null],
    ['string payload', 'hello'],
  ])('validates payload: %s -> VALIDATION_ERROR', async (_l, payload) => {
    const user = await createUser(server.app);
    const s = await connectedClient(server.url, user);
    const res = await emitAck(s, 'channel:join', payload);
    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe('VALIDATION_ERROR');
  });

  it('does not crash when a client sends an event with no ack callback', async () => {
    const { member, generalId } = await fixture();
    const s = await connectedClient(server.url, member);
    s.emit('channel:join', { channelId: generalId }); // no ack
    s.emit('channel:join', 'garbage'); // no ack, invalid
    const res = await emitAck(s, 'channel:join', { channelId: generalId });
    expect(res.ok).toBe(true); // server is still healthy
  });

  it('supports joining several permitted channels, and leaving one', async () => {
    const { owner, generalId, privateId } = await fixture();
    const s = await connectedClient(server.url, owner);
    expect((await emitAck(s, 'channel:join', { channelId: generalId })).ok).toBe(true);
    expect((await emitAck(s, 'channel:join', { channelId: privateId })).ok).toBe(true);
    const [serverSide] = await server.io.in(`channel:${generalId}`).fetchSockets();
    expect([...serverSide!.rooms]).toEqual(
      expect.arrayContaining([`channel:${generalId}`, `channel:${privateId}`]),
    );

    expect((await emitAck(s, 'channel:leave', { channelId: privateId })).ok).toBe(true);
    expect(await server.io.in(`channel:${privateId}`).fetchSockets()).toHaveLength(0);
    expect(await server.io.in(`channel:${generalId}`).fetchSockets()).toHaveLength(1);
  });

  it('joining the same channel twice is harmless', async () => {
    const { owner, generalId } = await fixture();
    const s = await connectedClient(server.url, owner);
    await emitAck(s, 'channel:join', { channelId: generalId });
    expect((await emitAck(s, 'channel:join', { channelId: generalId })).ok).toBe(true);
    expect(await server.io.in(`channel:${generalId}`).fetchSockets()).toHaveLength(1);
  });
});

describe('room-scoped broadcasting', () => {
  it('delivers only to sockets in the room, and not back to the sender', async () => {
    const owner = await createUser(server.app, 'Owner');
    const member = await createUser(server.app, 'Member');
    const bystander = await createUser(server.app, 'Bystander');
    const { workspaceId, generalId, privateId } = await createWorkspaceWithChannels(
      owner,
      server.app,
    );
    await addWorkspaceMember(server.app, owner, workspaceId, member);
    await addWorkspaceMember(server.app, owner, workspaceId, bystander);

    const ownerSock = await connectedClient(server.url, owner);
    const memberSock = await connectedClient(server.url, member);
    const bystanderSock = await connectedClient(server.url, bystander); // in workspace, never joins
    await emitAck(ownerSock, 'channel:join', { channelId: generalId });
    await emitAck(memberSock, 'channel:join', { channelId: generalId });
    await emitAck(ownerSock, 'channel:join', { channelId: privateId });

    const gotByMember = once<{ from: string; text: string }>(memberSock, 'room:pong');
    const noEchoToSender = expectNoEvent(ownerSock, 'room:pong');
    const noneForBystander = expectNoEvent(bystanderSock, 'room:pong');
    await emitAck(ownerSock, 'room:ping', { channelId: generalId, text: 'hello' });

    expect(await gotByMember).toMatchObject({ from: owner.id, text: 'hello' });
    await noEchoToSender;
    await noneForBystander;

    // a message to the PRIVATE room must not reach the member (not in that room)
    const noneForMember = expectNoEvent(memberSock, 'room:pong');
    await emitAck(ownerSock, 'room:ping', { channelId: privateId, text: 'secret' });
    await noneForMember;
  });

  it('refuses to broadcast into a room the socket has not joined', async () => {
    const owner = await createUser(server.app);
    const { generalId } = await createWorkspaceWithChannels(owner, server.app);
    const s = await connectedClient(server.url, owner);
    const res = await emitAck(s, 'room:ping', { channelId: generalId });
    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe('FORBIDDEN');
  });
});

describe('membership revocation for already-connected sockets', () => {
  it('removing a user from a private channel stops their live events immediately', async () => {
    const owner = await createUser(server.app, 'Owner');
    const member = await createUser(server.app, 'Member');
    const { workspaceId, privateId } = await createWorkspaceWithChannels(owner, server.app);
    await addWorkspaceMember(server.app, owner, workspaceId, member);
    await request(server.app)
      .post(`/api/v1/channels/${privateId}/members`)
      .set(bearer(owner))
      .send({ userId: member.id })
      .expect(201);

    const ownerSock = await connectedClient(server.url, owner);
    const memberSock = await connectedClient(server.url, member);
    await emitAck(ownerSock, 'channel:join', { channelId: privateId });
    await emitAck(memberSock, 'channel:join', { channelId: privateId });

    // sanity: member currently receives
    const before = once(memberSock, 'room:pong');
    await emitAck(ownerSock, 'room:ping', { channelId: privateId, text: 'one' });
    await before;

    const removedEvent = once<{ channelId: string }>(memberSock, 'channel:removed');
    await request(server.app)
      .delete(`/api/v1/channels/${privateId}/members/${member.id}`)
      .set(bearer(owner))
      .expect(200);
    expect(await removedEvent).toEqual({ channelId: privateId });

    const stillQuiet = expectNoEvent(memberSock, 'room:pong');
    await emitAck(ownerSock, 'room:ping', { channelId: privateId, text: 'two' });
    await stillQuiet;
    // and they can't rejoin
    expect((await emitAck(memberSock, 'channel:join', { channelId: privateId })).ok).toBe(false);
  });

  it("removing a user from the workspace kicks all their sockets out of that workspace's channels", async () => {
    const owner = await createUser(server.app, 'Owner');
    const member = await createUser(server.app, 'Member');
    const { workspaceId, generalId } = await createWorkspaceWithChannels(owner, server.app);
    await addWorkspaceMember(server.app, owner, workspaceId, member);

    const ownerSock = await connectedClient(server.url, owner);
    const tab1 = await connectedClient(server.url, member);
    const tab2 = await connectedClient(server.url, member);
    await emitAck(ownerSock, 'channel:join', { channelId: generalId });
    await emitAck(tab1, 'channel:join', { channelId: generalId });
    await emitAck(tab2, 'channel:join', { channelId: generalId });

    await request(server.app)
      .delete(`/api/v1/workspaces/${workspaceId}/members/${member.id}`)
      .set(bearer(owner))
      .expect(200);

    const noneTab1 = expectNoEvent(tab1, 'room:pong');
    const noneTab2 = expectNoEvent(tab2, 'room:pong');
    await emitAck(ownerSock, 'room:ping', { channelId: generalId, text: 'after removal' });
    await noneTab1;
    await noneTab2;
    expect(await server.io.in(`channel:${generalId}`).fetchSockets()).toHaveLength(1); // only the owner
  });
});
