import { prisma } from '../../db/prisma.js';
import { AppError } from '../../errors/AppError.js';
import type { PublicUser } from '../auth/auth.types.js';

// `select` (allow-list) instead of `omit`: a column added later is private by default.
export const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  createdAt: true,
} as const;

export async function getUserById(id: string): Promise<PublicUser> {
  const user = await prisma.user.findUnique({ where: { id }, select: publicUserSelect });
  // Valid token but the user was deleted: treat as unauthenticated.
  if (!user) throw AppError.unauthorized('User no longer exists');
  return user;
}
