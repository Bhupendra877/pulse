import { prisma } from '../../db/prisma.js';
import { AppError } from '../../errors/AppError.js';
import type { WorkspaceRole } from '../../generated/prisma/enums.js';

/**
 * AUTHORIZATION: "are you allowed to do this?" (authentication = "who are you?" is done earlier).
 * Everything here is transport-independent, so REST controllers AND future socket handlers
 * (Day 5+) call the same functions.
 *
 * Error policy (consistent everywhere):
 *  - 404 when the caller has no access to the resource at all (don't reveal it exists)
 *  - 403 when the caller can see the resource but their ROLE is too low
 */

const ROLE_RANK: Record<WorkspaceRole, number> = { MEMBER: 1, ADMIN: 2, OWNER: 3 };

export function hasRole(role: WorkspaceRole, minimum: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

export function requireRole(role: WorkspaceRole, minimum: WorkspaceRole, message?: string): void {
  if (!hasRole(role, minimum)) {
    throw AppError.forbidden(message ?? `Requires ${minimum} role or higher`);
  }
}

/** Multi-tenant guard: the caller must belong to this workspace. Never trust a workspaceId from the client. */
export async function requireWorkspaceMember(userId: string, workspaceId: string) {
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
  });
  if (!membership) throw AppError.notFound('Workspace not found');
  return membership;
}

/**
 * Resource-level check for one channel:
 *  1. channel exists, 2. caller is in its workspace, 3. if PRIVATE, caller is an explicit channel member.
 * Workspace role does NOT bypass step 3: even an OWNER can't read a private channel they're not in.
 */
export async function requireChannelAccess(userId: string, channelId: string) {
  const channel = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!channel) throw AppError.notFound('Channel not found');

  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: channel.workspaceId, userId } },
  });
  if (!membership) throw AppError.notFound('Channel not found');

  if (channel.type === 'PRIVATE') {
    const channelMember = await prisma.channelMember.findUnique({
      where: { channelId_userId: { channelId, userId } },
    });
    if (!channelMember) throw AppError.notFound('Channel not found');
  }

  return { channel, membership };
}
