import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';
import { bearer, createUser, resetDb, type TestUser } from './helpers.js';

const app = createApp();
const api = () => request(app);

beforeEach(resetDb);
afterAll(async () => {
  await resetDb();
  await prisma.$disconnect();
});

async function createWorkspace(owner: TestUser, slug: string) {
  const res = await api()
    .post('/api/v1/workspaces')
    .set(bearer(owner))
    .send({ name: slug, slug })
    .expect(201);
  return res.body.data.workspace.id as string;
}

async function addToWorkspace(owner: TestUser, wsId: string, user: TestUser, role: string) {
  await api()
    .post(`/api/v1/workspaces/${wsId}/members`)
    .set(bearer(owner))
    .send({ email: user.email, role })
    .expect(201);
}

const createChannel = (actor: TestUser, wsId: string, body: Record<string, unknown>) =>
  api().post(`/api/v1/workspaces/${wsId}/channels`).set(bearer(actor)).send(body);

async function setup() {
  const owner = await createUser(app, 'Owner');
  const admin = await createUser(app, 'Admin');
  const member = await createUser(app, 'Member');
  const outsider = await createUser(app, 'Outsider');
  const wsId = await createWorkspace(owner, 'acme');
  await addToWorkspace(owner, wsId, admin, 'ADMIN');
  await addToWorkspace(owner, wsId, member, 'MEMBER');
  return { owner, admin, member, outsider, wsId };
}

describe('channel creation', () => {
  it('owner and admin can create channels; the creator becomes a member', async () => {
    const { owner, admin, wsId } = await setup();
    const a = await createChannel(owner, wsId, { name: 'random', type: 'PUBLIC' });
    const b = await createChannel(admin, wsId, { name: 'secret', type: 'PRIVATE' });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.data.channel.type).toBe('PRIVATE');
    const members = await prisma.channelMember.findMany({
      where: { channelId: b.body.data.channel.id },
    });
    expect(members.map((m) => m.userId)).toEqual([admin.id]);
  });

  it('a regular member cannot create channels (403); an outsider gets 404', async () => {
    const { member, outsider, wsId } = await setup();
    expect((await createChannel(member, wsId, { name: 'x1' })).status).toBe(403);
    expect((await createChannel(outsider, wsId, { name: 'x2' })).status).toBe(404);
  });

  it('defaults to PUBLIC and normalizes the name', async () => {
    const { owner, wsId } = await setup();
    const res = await createChannel(owner, wsId, { name: '  Dev-Talk ' });
    expect(res.status).toBe(201);
    expect(res.body.data.channel).toMatchObject({ name: 'dev-talk', type: 'PUBLIC' });
  });

  it('rejects a duplicate name in the same workspace (409) but allows it in another', async () => {
    const { owner, wsId } = await setup();
    await createChannel(owner, wsId, { name: 'ideas' }).then((r) => expect(r.status).toBe(201));
    expect((await createChannel(owner, wsId, { name: 'ideas' })).status).toBe(409);
    // "general" already exists from workspace creation
    expect((await createChannel(owner, wsId, { name: 'general' })).status).toBe(409);

    const other = await createUser(app);
    const otherWs = await createWorkspace(other, 'other-co');
    expect((await createChannel(other, otherWs, { name: 'ideas' })).status).toBe(201);
  });

  it.each(['', 'Has Space', '-bad', 'bad!name'])('rejects invalid name %j', async (name) => {
    const { owner, wsId } = await setup();
    expect((await createChannel(owner, wsId, { name })).status).toBe(400);
  });
});

describe('private channel isolation', () => {
  it('hides private channels from workspace members who were not added', async () => {
    const { owner, member, wsId } = await setup();
    const priv = (await createChannel(owner, wsId, { name: 'leadership', type: 'PRIVATE' })).body
      .data.channel;

    // member is in the workspace but NOT in the channel
    const list = await api()
      .get(`/api/v1/workspaces/${wsId}/channels`)
      .set(bearer(member))
      .expect(200);
    const names = list.body.data.channels.map((c: { name: string }) => c.name);
    expect(names).toContain('general');
    expect(names).not.toContain('leadership');
    await api().get(`/api/v1/channels/${priv.id}`).set(bearer(member)).expect(404);

    // add them -> now visible
    await api()
      .post(`/api/v1/channels/${priv.id}/members`)
      .set(bearer(owner))
      .send({ userId: member.id })
      .expect(201);
    await api().get(`/api/v1/channels/${priv.id}`).set(bearer(member)).expect(200);
    const list2 = await api()
      .get(`/api/v1/workspaces/${wsId}/channels`)
      .set(bearer(member))
      .expect(200);
    expect(list2.body.data.channels.map((c: { name: string }) => c.name)).toContain('leadership');
  });

  it('an OWNER who is not in the private channel cannot read it either (no role bypass)', async () => {
    const { owner, admin, wsId } = await setup();
    const priv = (await createChannel(admin, wsId, { name: 'admins-only', type: 'PRIVATE' })).body
      .data.channel;
    await api().get(`/api/v1/channels/${priv.id}`).set(bearer(owner)).expect(404);
  });

  it('removing someone from the workspace also removes their private channel access', async () => {
    const { owner, member, wsId } = await setup();
    const priv = (await createChannel(owner, wsId, { name: 'vault', type: 'PRIVATE' })).body.data
      .channel;
    await api()
      .post(`/api/v1/channels/${priv.id}/members`)
      .set(bearer(owner))
      .send({ userId: member.id })
      .expect(201);

    await api()
      .delete(`/api/v1/workspaces/${wsId}/members/${member.id}`)
      .set(bearer(owner))
      .expect(200);
    expect(
      await prisma.channelMember.count({ where: { channelId: priv.id, userId: member.id } }),
    ).toBe(0);

    // Re-adding to the workspace must NOT silently restore private access.
    await addToWorkspace(owner, wsId, member, 'MEMBER');
    await api().get(`/api/v1/channels/${priv.id}`).set(bearer(member)).expect(404);
  });
});

describe('cross-workspace isolation', () => {
  it('a user from another workspace cannot read or modify its channels', async () => {
    const { owner, outsider, wsId } = await setup();
    const general = (await api().get(`/api/v1/workspaces/${wsId}/channels`).set(bearer(owner))).body
      .data.channels[0];
    await api().get(`/api/v1/channels/${general.id}`).set(bearer(outsider)).expect(404);
    await api()
      .patch(`/api/v1/channels/${general.id}`)
      .set(bearer(outsider))
      .send({ name: 'hacked' })
      .expect(404);
    await api()
      .post(`/api/v1/channels/${general.id}/members`)
      .set(bearer(outsider))
      .send({ userId: outsider.id })
      .expect(404);
  });

  it('cannot add a user who is not in the parent workspace to a channel', async () => {
    const { owner, outsider, wsId } = await setup();
    const ch = (await createChannel(owner, wsId, { name: 'team' })).body.data.channel;
    const res = await api()
      .post(`/api/v1/channels/${ch.id}/members`)
      .set(bearer(owner))
      .send({ userId: outsider.id });
    expect(res.status).toBe(400);
    expect(await prisma.channelMember.count({ where: { userId: outsider.id } })).toBe(0);
  });

  it('an admin of workspace A has no power in workspace B', async () => {
    const { admin } = await setup();
    const otherOwner = await createUser(app);
    const otherWs = await createWorkspace(otherOwner, 'other-co');
    expect((await createChannel(admin, otherWs, { name: 'sneaky' })).status).toBe(404);
  });
});

describe('channel update and membership permissions', () => {
  it('admin can edit a public channel; a regular member cannot (403)', async () => {
    const { owner, admin, member, wsId } = await setup();
    const ch = (await createChannel(owner, wsId, { name: 'news' })).body.data.channel;
    const ok = await api()
      .patch(`/api/v1/channels/${ch.id}`)
      .set(bearer(admin))
      .send({ description: 'Company news' })
      .expect(200);
    expect(ok.body.data.channel.description).toBe('Company news');
    await api()
      .patch(`/api/v1/channels/${ch.id}`)
      .set(bearer(member))
      .send({ name: 'x' })
      .expect(403);
  });

  it('rejects renaming to an existing name and refuses to change the channel type', async () => {
    const { owner, wsId } = await setup();
    const ch = (await createChannel(owner, wsId, { name: 'dev', type: 'PRIVATE' })).body.data
      .channel;
    await api()
      .patch(`/api/v1/channels/${ch.id}`)
      .set(bearer(owner))
      .send({ name: 'general' })
      .expect(409);
    // type-only update is not an allowed update at all
    await api()
      .patch(`/api/v1/channels/${ch.id}`)
      .set(bearer(owner))
      .send({ type: 'PUBLIC' })
      .expect(400);
    const row = await prisma.channel.findUniqueOrThrow({ where: { id: ch.id } });
    expect(row.type).toBe('PRIVATE');
  });

  it('adding the same channel member twice returns 409; plain members cannot add', async () => {
    const { owner, member, wsId } = await setup();
    const ch = (await createChannel(owner, wsId, { name: 'club' })).body.data.channel;
    const add = (actor: TestUser, userId: string) =>
      api().post(`/api/v1/channels/${ch.id}/members`).set(bearer(actor)).send({ userId });
    expect((await add(owner, member.id)).status).toBe(201);
    expect((await add(owner, member.id)).status).toBe(409);
    expect((await add(member, owner.id)).status).toBe(403);
  });

  it('members can leave a channel; only admins can remove others; unknown member is 404', async () => {
    const { owner, admin, member, wsId } = await setup();
    const ch = (await createChannel(owner, wsId, { name: 'lounge' })).body.data.channel;
    await api()
      .post(`/api/v1/channels/${ch.id}/members`)
      .set(bearer(owner))
      .send({ userId: member.id });
    await api()
      .post(`/api/v1/channels/${ch.id}/members`)
      .set(bearer(owner))
      .send({ userId: admin.id });

    const del = (actor: TestUser, userId: string) =>
      api().delete(`/api/v1/channels/${ch.id}/members/${userId}`).set(bearer(actor));
    expect((await del(member, admin.id)).status).toBe(403); // member removing someone else
    expect((await del(admin, member.id)).status).toBe(200); // admin removing a member
    expect((await del(admin, member.id)).status).toBe(404); // already gone
    expect((await del(admin, admin.id)).status).toBe(200); // leaving yourself
  });
});

describe('unauthenticated access', () => {
  it('rejects every channel endpoint without a token', async () => {
    await api().get('/api/v1/channels/00000000-0000-4000-8000-000000000000').expect(401);
    await api().get('/api/v1/workspaces/00000000-0000-4000-8000-000000000000/channels').expect(401);
  });
});
