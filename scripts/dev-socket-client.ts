/**
 * Minimal manual test client for the Socket.IO server (Day 5).
 *   1. npm run db:seed && npm run dev      (in another terminal)
 *   2. npm run socket:client
 * Uses the seed users: alice (owner), carol (plain member, NOT in #leadership).
 */
import { io, type Socket } from 'socket.io-client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = 'Password123!';

type Ack = { ok: boolean; data?: unknown; error?: { code: string; message: string } };

async function rest<T>(path: string, token?: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}/api/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json()) as { success: boolean; data: T };
  if (!json.success) throw new Error(`${path} failed: ${JSON.stringify(json)}`);
  return json.data;
}

const login = async (email: string) =>
  (
    await rest<{ tokens: { accessToken: string } }>('/auth/login', undefined, {
      email,
      password: PASSWORD,
    })
  ).tokens.accessToken;

const connect = (token: string) =>
  new Promise<Socket>((resolve, reject) => {
    const s = io(API, { auth: { token }, transports: ['websocket'], reconnection: false });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });

const emit = (s: Socket, event: string, payload: unknown) =>
  new Promise<Ack>((resolve) => s.emit(event, payload, resolve));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const step = (msg: string) => console.log(`\n> ${msg}`);
let failures = 0;
const check = (label: string, pass: boolean) => {
  console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${label}`);
  if (!pass) failures++;
};

async function main() {
  const aliceToken = await login('alice@pulse.dev');
  const carolToken = await login('carol@pulse.dev');
  const { workspaces } = await rest<{ workspaces: { id: string; slug: string }[] }>(
    '/workspaces',
    aliceToken,
  );
  const ws = workspaces.find((w) => w.slug === 'acme');
  if (!ws) throw new Error('Seed workspace "acme" not found. Run: npm run db:seed');
  const { channels } = await rest<{ channels: { id: string; name: string }[] }>(
    `/workspaces/${ws.id}/channels`,
    aliceToken,
  );
  const general = channels.find((c) => c.name === 'general')!;
  // leadership is private and Carol is not in it, so it isn't in HER channel list; use Alice's view.
  const leadership = channels.find((c) => c.name === 'leadership')!;

  step('1. Connect two authenticated users');
  const alice = await connect(aliceToken);
  const carol = await connect(carolToken);
  check('alice connected', alice.connected);
  check('carol connected', carol.connected);

  step('2. Connection without a valid token is rejected');
  await connect('bad.token.value').then(
    () => check('bad token rejected', false),
    (e: Error) => check(`bad token rejected (${e.message})`, /UNAUTHORIZED/.test(e.message)),
  );

  step('3. Join an authorized (public) channel');
  check('alice joins #general', (await emit(alice, 'channel:join', { channelId: general.id })).ok);
  check('carol joins #general', (await emit(carol, 'channel:join', { channelId: general.id })).ok);

  step('4. Unauthorized room access (private channel Carol is not in)');
  const denied = await emit(carol, 'channel:join', { channelId: leadership.id });
  check(
    `carol denied #leadership (${denied.error?.code})`,
    !denied.ok && denied.error?.code === 'NOT_FOUND',
  );
  check(
    'alice allowed into #leadership',
    (await emit(alice, 'channel:join', { channelId: leadership.id })).ok,
  );

  step('5. Room-scoped broadcast');
  const received: unknown[] = [];
  carol.on('room:pong', (m) => received.push(m));
  await emit(alice, 'room:ping', { channelId: general.id, text: 'hello #general' });
  await emit(alice, 'room:ping', { channelId: leadership.id, text: 'private talk' });
  await sleep(300);
  check('carol got the #general message', received.length === 1);
  check(
    'carol did NOT get the #leadership message',
    JSON.stringify(received).includes('private talk') === false,
  );

  step('6. Disconnect and reconnect');
  carol.close();
  await sleep(200);
  const carol2 = await connect(carolToken);
  check('carol reconnected', carol2.connected);
  const rejoin = await emit(carol2, 'channel:join', { channelId: general.id });
  check('rooms must be re-joined after reconnect (rejoin ok)', rejoin.ok);

  alice.close();
  carol2.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
