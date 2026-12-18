import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';
import { hashRefreshToken } from '../src/utils/tokens.js';
import { resetDb, validUser } from './helpers.js';

const app = createApp();
const api = () => request(app);

async function registerAndLogin(user = validUser) {
  await api().post('/api/v1/auth/register').send(user).expect(201);
  const res = await api()
    .post('/api/v1/auth/login')
    .send({ email: user.email, password: user.password })
    .expect(200);
  return res.body.data as {
    user: { id: string };
    tokens: { accessToken: string; refreshToken: string };
  };
}

beforeEach(resetDb);
afterAll(async () => {
  await resetDb();
  await prisma.$disconnect();
});

describe('POST /auth/register', () => {
  it('creates a user and never returns the password hash', async () => {
    const res = await api().post('/api/v1/auth/register').send(validUser);
    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({ name: 'Test User', email: 'test@example.com' });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|password/i);
  });

  it('stores a bcrypt hash, not the plaintext password', async () => {
    await api().post('/api/v1/auth/register').send(validUser);
    const row = await prisma.user.findUniqueOrThrow({ where: { email: validUser.email } });
    expect(row.passwordHash).not.toBe(validUser.password);
    expect(row.passwordHash).toMatch(/^\$2[aby]\$/);
  });

  it('normalizes the email (trim + lowercase)', async () => {
    await api()
      .post('/api/v1/auth/register')
      .send({ ...validUser, email: '  Test@Example.COM ' })
      .expect(201);
    expect(await prisma.user.count({ where: { email: 'test@example.com' } })).toBe(1);
  });

  it('rejects a duplicate email with 409, even with different casing', async () => {
    await api().post('/api/v1/auth/register').send(validUser).expect(201);
    const res = await api()
      .post('/api/v1/auth/register')
      .send({ ...validUser, email: 'TEST@example.com' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('handles concurrent duplicate registrations (exactly one wins)', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => api().post('/api/v1/auth/register').send(validUser)),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect(await prisma.user.count()).toBe(1);
  });

  it.each([
    ['short password', { password: 'Ab1' }],
    ['no number', { password: 'OnlyLetters' }],
    ['no letter', { password: '12345678' }],
    ['bad email', { email: 'not-an-email' }],
    ['empty name', { name: '  ' }],
  ])('returns 400 for %s', async (_label, patch) => {
    const res = await api()
      .post('/api/v1/auth/register')
      .send({ ...validUser, ...patch });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('POST /auth/login', () => {
  it('returns user and tokens, and stores only the refresh token HASH', async () => {
    const { tokens } = await registerAndLogin();
    expect(tokens.accessToken.split('.')).toHaveLength(3); // JWT
    const sessions = await prisma.session.findMany();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.refreshTokenHash).toBe(hashRefreshToken(tokens.refreshToken));
    expect(sessions[0]!.refreshTokenHash).not.toBe(tokens.refreshToken);
  });

  it('gives the SAME generic error for wrong password and unknown email', async () => {
    await api().post('/api/v1/auth/register').send(validUser).expect(201);
    const wrongPassword = await api()
      .post('/api/v1/auth/login')
      .send({ email: validUser.email, password: 'WrongPassword1' });
    const unknownEmail = await api()
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'Password123' });
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body.error.message).toBe(unknownEmail.body.error.message);
  });
});

describe('protected endpoints (GET /users/me)', () => {
  it('returns the current user for a valid token', async () => {
    const { tokens, user } = await registerAndLogin();
    const res = await api()
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(user.id);
    expect(res.body.data.user).not.toHaveProperty('passwordHash');
  });

  it('rejects a missing token with 401', async () => {
    const res = await api().get('/api/v1/users/me');
    expect(res.status).toBe(401);
  });

  it('rejects a tampered token with 401', async () => {
    const { tokens } = await registerAndLogin();
    const res = await api()
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}x`);
    expect(res.status).toBe(401);
  });

  it('rejects an EXPIRED access token with 401', async () => {
    const { user } = await registerAndLogin();
    const key = new TextEncoder().encode(process.env.JWT_ACCESS_SECRET!);
    const past = Math.floor(Date.now() / 1000) - 60;
    const expired = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuer('pulse')
      .setAudience('pulse-clients')
      .setIssuedAt(past - 900)
      .setExpirationTime(past)
      .sign(key);
    const res = await api().get('/api/v1/users/me').set('Authorization', `Bearer ${expired}`);
    expect(res.status).toBe(401);
  });

  it('rejects a token with the wrong audience', async () => {
    const { user } = await registerAndLogin();
    const key = new TextEncoder().encode(process.env.JWT_ACCESS_SECRET!);
    const wrongAud = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuer('pulse')
      .setAudience('someone-else')
      .setExpirationTime('15m')
      .sign(key);
    const res = await api().get('/api/v1/users/me').set('Authorization', `Bearer ${wrongAud}`);
    expect(res.status).toBe(401);
  });

  it('rejects a token signed with a different secret', async () => {
    const { user } = await registerAndLogin();
    const forged = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuer('pulse')
      .setAudience('pulse-clients')
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode('attacker-secret-attacker-secret-attacker'));
    const res = await api().get('/api/v1/users/me').set('Authorization', `Bearer ${forged}`);
    expect(res.status).toBe(401);
  });
});

describe('POST /auth/refresh (rotation)', () => {
  it('returns a new token pair and revokes the old refresh token', async () => {
    const { tokens } = await registerAndLogin();
    const res = await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tokens.refreshToken });
    expect(res.status).toBe(200);
    const next = res.body.data.tokens;
    expect(next.refreshToken).not.toBe(tokens.refreshToken);

    const old = await prisma.session.findUniqueOrThrow({
      where: { refreshTokenHash: hashRefreshToken(tokens.refreshToken) },
    });
    expect(old.revokedAt).not.toBeNull();

    // The new access token works.
    await api()
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${next.accessToken}`)
      .expect(200);
  });

  it('rejects reuse of an already-rotated token AND revokes the whole session family', async () => {
    const { tokens } = await registerAndLogin();
    const first = await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tokens.refreshToken })
      .expect(200);
    const newRefresh = first.body.data.tokens.refreshToken as string;

    // Replay the OLD token: must fail...
    await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tokens.refreshToken })
      .expect(401);
    // ...and the NEW token (issued from it) must now be dead too.
    await api().post('/api/v1/auth/refresh').send({ refreshToken: newRefresh }).expect(401);
  });

  it('lets exactly one of many concurrent refreshes with the same token succeed', async () => {
    const { tokens } = await registerAndLogin();
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        api().post('/api/v1/auth/refresh').send({ refreshToken: tokens.refreshToken }),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 401)).toHaveLength(5);
  });

  it('rejects an unknown refresh token', async () => {
    await api().post('/api/v1/auth/refresh').send({ refreshToken: 'nope-nope-nope' }).expect(401);
  });

  it('rejects an expired refresh session', async () => {
    const { tokens } = await registerAndLogin();
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tokens.refreshToken })
      .expect(401);
  });
});

describe('POST /auth/logout', () => {
  it('revokes the session so the refresh token stops working', async () => {
    const { tokens } = await registerAndLogin();
    await api().post('/api/v1/auth/logout').send({ refreshToken: tokens.refreshToken }).expect(200);
    await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tokens.refreshToken })
      .expect(401);
  });

  it('is idempotent for unknown tokens', async () => {
    await api().post('/api/v1/auth/logout').send({ refreshToken: 'whatever' }).expect(200);
  });

  it('documented limitation: an existing access token still works until it expires', async () => {
    const { tokens } = await registerAndLogin();
    await api().post('/api/v1/auth/logout').send({ refreshToken: tokens.refreshToken }).expect(200);
    await api()
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(200);
  });
});
