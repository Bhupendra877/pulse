import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';

// Config is read at import time, so set the limit BEFORE importing the app.
vi.stubEnv('AUTH_RATE_LIMIT_MAX', '3');

describe('auth rate limiting', () => {
  afterAll(async () => {
    const { prisma } = await import('../src/db/prisma.js');
    await prisma.$disconnect();
  });

  it('returns 429 in the standard error shape after too many attempts', async () => {
    const { createApp } = await import('../src/app.js');
    const app = createApp();
    const body = { email: 'nobody@example.com', password: 'Password123' };

    for (let i = 0; i < 3; i++) {
      await request(app).post('/api/v1/auth/login').send(body).expect(401);
    }
    const res = await request(app).post('/api/v1/auth/login').send(body);
    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({ success: false, error: { code: 'RATE_LIMITED' } });
    expect(res.headers['ratelimit']).toBeDefined();
  });
});
