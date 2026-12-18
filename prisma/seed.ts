import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '../src/generated/prisma/client.js';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

// Development-only password. Never use seed users outside local dev.
const DEV_PASSWORD = 'Password123!';

async function main() {
  // Re-runnable: wipe in FK-safe order (children first).
  await prisma.message.deleteMany();
  await prisma.channelMember.deleteMany();
  await prisma.channel.deleteMany();
  await prisma.workspaceMember.deleteMany();
  await prisma.workspace.deleteMany();
  await prisma.session.deleteMany();
  await prisma.user.deleteMany();

  const passwordHash = await bcrypt.hash(DEV_PASSWORD, 10);

  const [alice, bob, carol] = await Promise.all(
    [
      ['Alice Owner', 'alice@pulse.dev'],
      ['Bob Admin', 'bob@pulse.dev'],
      ['Carol Member', 'carol@pulse.dev'],
    ].map(([name, email]) =>
      prisma.user.create({ data: { name: name!, email: email!, passwordHash } }),
    ),
  );

  const workspace = await prisma.workspace.create({
    data: {
      name: 'Acme Inc',
      slug: 'acme',
      createdById: alice!.id,
      members: {
        create: [
          { userId: alice!.id, role: 'OWNER' },
          { userId: bob!.id, role: 'ADMIN' },
          { userId: carol!.id, role: 'MEMBER' },
        ],
      },
    },
  });

  const general = await prisma.channel.create({
    data: {
      workspaceId: workspace.id,
      name: 'general',
      description: 'Company-wide announcements',
      type: 'PUBLIC',
      createdById: alice!.id,
      members: { create: [{ userId: alice!.id }, { userId: bob!.id }, { userId: carol!.id }] },
    },
  });

  // PRIVATE: only Alice and Bob. Carol must NOT be able to see this one.
  const leadership = await prisma.channel.create({
    data: {
      workspaceId: workspace.id,
      name: 'leadership',
      description: 'Private channel for owners/admins',
      type: 'PRIVATE',
      createdById: alice!.id,
      members: { create: [{ userId: alice!.id }, { userId: bob!.id }] },
    },
  });

  const base = Date.now() - 60_000;
  const messages = [
    { channelId: general.id, authorId: alice!.id, content: 'Welcome to Pulse!' },
    { channelId: general.id, authorId: bob!.id, content: 'Glad to be here.' },
    { channelId: general.id, authorId: carol!.id, content: 'Hello everyone 👋' },
    { channelId: leadership.id, authorId: alice!.id, content: 'Q1 planning — private thread.' },
    { channelId: leadership.id, authorId: bob!.id, content: 'Agreed, will draft the doc.' },
  ];
  for (const [i, m] of messages.entries()) {
    await prisma.message.create({
      data: { ...m, clientMessageId: `seed-${i}`, createdAt: new Date(base + i * 1000) },
    });
  }

  console.log('Seeded: 3 users, 1 workspace, 2 channels, 5 messages');
  console.log(`Login with alice@pulse.dev / ${DEV_PASSWORD}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
