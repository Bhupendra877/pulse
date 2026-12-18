import bcrypt from 'bcryptjs';
import { config } from '../../config/index.js';
import { prisma } from '../../db/prisma.js';
import { AppError } from '../../errors/AppError.js';
import { isUniqueViolation } from '../../utils/prismaErrors.js';
import { generateRefreshToken, hashRefreshToken, signAccessToken } from '../../utils/tokens.js';
import { publicUserSelect } from '../users/users.service.js';
import type { AuthTokens, LoginInput, PublicUser, RegisterInput } from './auth.types.js';

const INVALID_CREDENTIALS = 'Invalid email or password';

function refreshExpiry(): Date {
  return new Date(Date.now() + config.auth.refreshTtlDays * 24 * 60 * 60 * 1000);
}

// Hash of a throwaway password, used to keep login timing the same for unknown emails.
let dummyHash: string | undefined;
async function getDummyHash() {
  dummyHash ??= await bcrypt.hash('not-a-real-password', config.auth.bcryptRounds);
  return dummyHash;
}

async function issueTokens(userId: string): Promise<AuthTokens> {
  const refreshToken = generateRefreshToken();
  await prisma.session.create({
    data: { userId, refreshTokenHash: hashRefreshToken(refreshToken), expiresAt: refreshExpiry() },
  });
  return {
    accessToken: await signAccessToken(userId),
    refreshToken,
    tokenType: 'Bearer',
    expiresIn: config.auth.accessTtlSeconds,
  };
}

export async function register(input: RegisterInput): Promise<PublicUser> {
  const existing = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });
  if (existing) throw AppError.conflict('An account with this email already exists');

  const passwordHash = await bcrypt.hash(input.password, config.auth.bcryptRounds);
  try {
    return await prisma.user.create({
      data: { name: input.name, email: input.email, passwordHash },
      select: publicUserSelect,
    });
  } catch (err) {
    // Two requests can both pass the check above; the DB unique index is the real guard.
    if (isUniqueViolation(err))
      throw AppError.conflict('An account with this email already exists');
    throw err;
  }
}

export async function login(input: LoginInput): Promise<{ user: PublicUser; tokens: AuthTokens }> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });

  // Always run one bcrypt compare, even for unknown emails, so response time doesn't reveal
  // whether the account exists.
  const hash = user?.passwordHash ?? (await getDummyHash());
  const valid = await bcrypt.compare(input.password, hash);
  if (!user || !valid) throw AppError.unauthorized(INVALID_CREDENTIALS);

  const tokens = await issueTokens(user.id);
  const publicUser: PublicUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
  };
  return { user: publicUser, tokens };
}

/**
 * Refresh-token rotation. The old token is single-use: using it revokes it and issues a new pair.
 *
 * Atomicity: `updateMany ... WHERE revokedAt IS NULL` is a single SQL UPDATE, so if two requests
 * race with the same token, exactly one sees count === 1. The loser gets a 401.
 */
export async function refresh(refreshToken: string): Promise<AuthTokens> {
  const oldHash = hashRefreshToken(refreshToken);
  const now = new Date();
  const newToken = generateRefreshToken();

  const userId = await prisma.$transaction(async (tx) => {
    const claimed = await tx.session.updateMany({
      where: { refreshTokenHash: oldHash, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now },
    });
    if (claimed.count !== 1) return null;

    const old = await tx.session.findUniqueOrThrow({ where: { refreshTokenHash: oldHash } });
    await tx.session.create({
      data: {
        userId: old.userId,
        refreshTokenHash: hashRefreshToken(newToken),
        expiresAt: refreshExpiry(),
      },
    });
    return old.userId;
  });

  if (!userId) {
    // Replay detection: a token that EXISTS but is already revoked is being reused. Either the
    // legit client or an attacker holds a stolen copy, so kill every active session of that user.
    const reused = await prisma.session.findUnique({ where: { refreshTokenHash: oldHash } });
    if (reused?.revokedAt) {
      await prisma.session.updateMany({
        where: { userId: reused.userId, revokedAt: null },
        data: { revokedAt: now },
      });
    }
    throw AppError.unauthorized('Invalid refresh token');
  }

  return {
    accessToken: await signAccessToken(userId),
    refreshToken: newToken,
    tokenType: 'Bearer',
    expiresIn: config.auth.accessTtlSeconds,
  };
}

/** Idempotent: logging out an unknown/already-revoked token is not an error. */
export async function logout(refreshToken: string): Promise<void> {
  await prisma.session.updateMany({
    where: { refreshTokenHash: hashRefreshToken(refreshToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
