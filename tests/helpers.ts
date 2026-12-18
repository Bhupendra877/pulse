import { prisma } from '../src/db/prisma.js';

/** Wipe all data between tests so they never depend on each other. */
export async function resetDb() {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "Message","ChannelMember","Channel","WorkspaceMember","Workspace","Session","User" CASCADE',
  );
}

export const validUser = {
  name: 'Test User',
  email: 'test@example.com',
  password: 'Password123',
};

import type { Express } from 'express';
import request from 'supertest';

let userCounter = 0;

export interface TestUser {
  id: string;
  email: string;
  token: string;
}

/** Registers + logs in a fresh user and returns their id and access token. */
export async function createUser(app: Express, name = 'User'): Promise<TestUser> {
  userCounter += 1;
  const email = `user${userCounter}-${Date.now()}@example.com`;
  const creds = { name: `${name} ${userCounter}`, email, password: 'Password123' };
  await request(app).post('/api/v1/auth/register').send(creds).expect(201);
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: creds.password })
    .expect(200);
  return { id: res.body.data.user.id, email, token: res.body.data.tokens.accessToken };
}

export const bearer = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
