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

async function createWorkspace(owner: TestUser, slug = 'acme') {
  const res = await api()
    .post('/api/v1/workspaces')
    .set(bearer(owner))
    .send({ name: 'Acme Inc', slug })
    .expect(201);
  return res.body.data.workspace as { id: string; slug: string; role: string };
}

async function addMember(actor: TestUser, workspaceId: string, user: TestUser, role = 'MEMBER') {
  return api()
    .post(`/api/v1/workspaces/${workspaceId}/members`)
    .set(bearer(actor))
    .send({ email: user.email, role });
}

/** owner + admin + member, all in one workspace. */
async function setup() {
  const owner = await createUser(app, 'Owner');
  const admin = await createUser(app, 'Admin');
  const member = await createUser(app, 'Member');
  const outsider = await createUser(app, 'Outsider');
  const ws = await createWorkspace(owner);
  await addMember(owner, ws.id, admin, 'ADMIN').then((r) => expect(r.status).toBe(201));
  await addMember(owner, ws.id, member, 'MEMBER').then((r) => expect(r.status).toBe(201));
  return { owner, admin, member, outsider, ws };
}

describe('workspace creation', () => {
  it('creates the workspace, an OWNER membership and a default #general channel together', async () => {
    const owner = await createUser(app);
    const ws = await createWorkspace(owner);
    expect(ws.role).toBe('OWNER');

    const members = await prisma.workspaceMember.findMany({ where: { workspaceId: ws.id } });
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ userId: owner.id, role: 'OWNER' });

    const channels = await prisma.channel.findMany({
      where: { workspaceId: ws.id },
      include: { members: true },
    });
    expect(channels).toHaveLength(1);
    expect(channels[0]).toMatchObject({ name: 'general', type: 'PUBLIC' });
    expect(channels[0]!.members.map((m) => m.userId)).toEqual([owner.id]);
  });

  it('rejects a duplicate slug with 409 and leaves no orphan rows behind', async () => {
    const a = await createUser(app);
    const b = await createUser(app);
    await createWorkspace(a, 'taken');
    const res = await api()
      .post('/api/v1/workspaces')
      .set(bearer(b))
      .send({ name: 'Other', slug: 'taken' });
    expect(res.status).toBe(409);
    expect(await prisma.workspace.count()).toBe(1);
    expect(await prisma.workspaceMember.count({ where: { userId: b.id } })).toBe(0);
    expect(await prisma.channel.count()).toBe(1);
  });

  it.each(['ab', 'Has Space', 'under_score', '-leading', 'double--hyphen'])(
    'rejects invalid slug %s',
    async (slug) => {
      const owner = await createUser(app);
      await api()
        .post('/api/v1/workspaces')
        .set(bearer(owner))
        .send({ name: 'X', slug })
        .expect(400);
    },
  );

  it('requires authentication', async () => {
    await api().post('/api/v1/workspaces').send({ name: 'X', slug: 'xyz' }).expect(401);
    await api().get('/api/v1/workspaces').expect(401);
  });
});

describe('workspace access and multi-tenant isolation', () => {
  it('lists only the workspaces the caller belongs to', async () => {
    const a = await createUser(app);
    const b = await createUser(app);
    await createWorkspace(a, 'alpha');
    await createWorkspace(b, 'bravo');
    const res = await api().get('/api/v1/workspaces').set(bearer(a)).expect(200);
    expect(res.body.data.workspaces.map((w: { slug: string }) => w.slug)).toEqual(['alpha']);
  });

  it('returns 404 (not 403) to non-members so the workspace is not revealed', async () => {
    const { ws, outsider } = await setup();
    await api().get(`/api/v1/workspaces/${ws.id}`).set(bearer(outsider)).expect(404);
    await api().get(`/api/v1/workspaces/${ws.id}/members`).set(bearer(outsider)).expect(404);
    await api().get(`/api/v1/workspaces/${ws.id}/channels`).set(bearer(outsider)).expect(404);
  });

  it('returns 400 for a malformed workspace id', async () => {
    const owner = await createUser(app);
    await api().get('/api/v1/workspaces/not-a-uuid').set(bearer(owner)).expect(400);
  });

  it('only owners can update workspace settings', async () => {
    const { ws, owner, admin, member } = await setup();
    await api()
      .patch(`/api/v1/workspaces/${ws.id}`)
      .set(bearer(owner))
      .send({ name: 'Renamed' })
      .expect(200);
    await api()
      .patch(`/api/v1/workspaces/${ws.id}`)
      .set(bearer(admin))
      .send({ name: 'Nope' })
      .expect(403);
    await api()
      .patch(`/api/v1/workspaces/${ws.id}`)
      .set(bearer(member))
      .send({ name: 'Nope' })
      .expect(403);
  });
});

describe('membership management and role escalation', () => {
  it('owner adds a member by email; duplicates and unknown emails are rejected', async () => {
    const owner = await createUser(app);
    const other = await createUser(app);
    const ws = await createWorkspace(owner);
    expect((await addMember(owner, ws.id, other)).status).toBe(201);
    expect((await addMember(owner, ws.id, other)).status).toBe(409);
    const ghost = { id: 'x', email: 'nobody@example.com', token: '' };
    expect((await addMember(owner, ws.id, ghost)).status).toBe(404);
  });

  it('admin can add regular members but NOT admins or owners (no vertical escalation)', async () => {
    const { ws, admin } = await setup();
    const u1 = await createUser(app);
    const u2 = await createUser(app);
    const u3 = await createUser(app);
    expect((await addMember(admin, ws.id, u1, 'MEMBER')).status).toBe(201);
    expect((await addMember(admin, ws.id, u2, 'ADMIN')).status).toBe(403);
    expect((await addMember(admin, ws.id, u3, 'OWNER')).status).toBe(403);
  });

  it('a plain member and an outsider cannot add members', async () => {
    const { ws, member, outsider } = await setup();
    const u = await createUser(app);
    expect((await addMember(member, ws.id, u)).status).toBe(403);
    expect((await addMember(outsider, ws.id, u)).status).toBe(404);
  });

  it('only owners can change roles', async () => {
    const { ws, owner, admin, member } = await setup();
    const url = `/api/v1/workspaces/${ws.id}/members/${member.id}`;
    // admin tries to promote member (or themselves) -> 403
    await api().patch(url).set(bearer(admin)).send({ role: 'ADMIN' }).expect(403);
    await api()
      .patch(`/api/v1/workspaces/${ws.id}/members/${admin.id}`)
      .set(bearer(admin))
      .send({ role: 'OWNER' })
      .expect(403);
    // member tries to promote themselves -> 403
    await api()
      .patch(`/api/v1/workspaces/${ws.id}/members/${member.id}`)
      .set(bearer(member))
      .send({ role: 'OWNER' })
      .expect(403);
    // owner can
    const res = await api().patch(url).set(bearer(owner)).send({ role: 'ADMIN' }).expect(200);
    expect(res.body.data.member.role).toBe('ADMIN');
  });

  it('admin can remove a regular member but not another admin or an owner', async () => {
    const { ws, owner, admin, member } = await setup();
    const admin2 = await createUser(app);
    await addMember(owner, ws.id, admin2, 'ADMIN');

    const del = (actor: TestUser, target: TestUser) =>
      api().delete(`/api/v1/workspaces/${ws.id}/members/${target.id}`).set(bearer(actor));

    expect((await del(admin, owner)).status).toBe(403);
    expect((await del(admin, admin2)).status).toBe(403);
    expect((await del(admin, member)).status).toBe(200);
    expect(
      await prisma.workspaceMember.count({ where: { workspaceId: ws.id, userId: member.id } }),
    ).toBe(0);
  });

  it('a member can leave on their own but cannot remove others', async () => {
    const { ws, admin, member } = await setup();
    await api()
      .delete(`/api/v1/workspaces/${ws.id}/members/${admin.id}`)
      .set(bearer(member))
      .expect(403);
    await api()
      .delete(`/api/v1/workspaces/${ws.id}/members/${member.id}`)
      .set(bearer(member))
      .expect(200);
    // and now they've lost access entirely
    await api().get(`/api/v1/workspaces/${ws.id}`).set(bearer(member)).expect(404);
  });
});

describe('owner protection', () => {
  it('the last owner cannot be demoted or removed', async () => {
    const owner = await createUser(app);
    const ws = await createWorkspace(owner);
    const url = `/api/v1/workspaces/${ws.id}/members/${owner.id}`;
    const demote = await api().patch(url).set(bearer(owner)).send({ role: 'ADMIN' });
    expect(demote.status).toBe(409);
    const remove = await api().delete(url).set(bearer(owner));
    expect(remove.status).toBe(409);
    expect(
      await prisma.workspaceMember.count({ where: { workspaceId: ws.id, role: 'OWNER' } }),
    ).toBe(1);
  });

  it('an owner CAN step down once a second owner exists', async () => {
    const owner = await createUser(app);
    const second = await createUser(app);
    const ws = await createWorkspace(owner);
    await addMember(owner, ws.id, second, 'OWNER').then((r) => expect(r.status).toBe(201));
    await api()
      .patch(`/api/v1/workspaces/${ws.id}/members/${owner.id}`)
      .set(bearer(owner))
      .send({ role: 'MEMBER' })
      .expect(200);
  });

  it('two owners demoting each other at the same time can never leave zero owners', async () => {
    for (let i = 0; i < 5; i++) {
      await resetDb();
      const a = await createUser(app);
      const b = await createUser(app);
      const ws = await createWorkspace(a, `race-${i}`);
      await addMember(a, ws.id, b, 'OWNER');

      const demote = (actor: TestUser, target: TestUser) =>
        api()
          .patch(`/api/v1/workspaces/${ws.id}/members/${target.id}`)
          .set(bearer(actor))
          .send({ role: 'MEMBER' });
      const results = await Promise.all([demote(a, b), demote(b, a)]);

      const owners = await prisma.workspaceMember.count({
        where: { workspaceId: ws.id, role: 'OWNER' },
      });
      expect(owners).toBe(1);
      // Exactly one demotion wins; the loser is refused (403 = actor no longer owner, 409 = last owner).
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(statuses.filter((s) => s === 403 || s === 409)).toHaveLength(1);
    }
  });
});
