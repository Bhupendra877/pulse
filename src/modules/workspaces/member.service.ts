import { prisma } from '../../db/prisma.js';
import { AppError } from '../../errors/AppError.js';
import type { WorkspaceRole } from '../../generated/prisma/enums.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { revokeChannelsAccess } from '../../socket/registry.js';
import { isUniqueViolation } from '../../utils/prismaErrors.js';
import { hasRole, requireRole, requireWorkspaceMember } from '../authz/authz.service.js';

const memberSelect = {
  userId: true,
  role: true,
  joinedAt: true,
  user: { select: { id: true, name: true, email: true } },
} as const;

type Tx = Prisma.TransactionClient;

export async function listMembers(actorId: string, workspaceId: string) {
  await requireWorkspaceMember(actorId, workspaceId);
  return prisma.workspaceMember.findMany({
    where: { workspaceId },
    select: memberSelect,
    orderBy: { joinedAt: 'asc' },
  });
}

export async function addMember(
  actorId: string,
  workspaceId: string,
  input: { email: string; role: WorkspaceRole },
) {
  const actor = await requireWorkspaceMember(actorId, workspaceId);
  requireRole(actor.role, 'ADMIN', 'Only owners and admins can add members');
  // Vertical-escalation guard: an ADMIN can only add regular MEMBERs.
  if (input.role !== 'MEMBER') {
    requireRole(actor.role, 'OWNER', 'Only owners can assign admin or owner roles');
  }

  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });
  if (!user) throw AppError.notFound('No registered user with that email');

  try {
    return await prisma.workspaceMember.create({
      data: { workspaceId, userId: user.id, role: input.role },
      select: memberSelect,
    });
  } catch (err) {
    if (isUniqueViolation(err))
      throw AppError.conflict('User is already a member of this workspace');
    throw err;
  }
}

/**
 * Locks all OWNER rows of the workspace for the rest of the transaction (SELECT ... FOR UPDATE).
 * Without this, two owners demoting each other at the same time could each see "another owner
 * exists" and both succeed, leaving the workspace with ZERO owners (a classic race condition).
 */
async function lockOwners(tx: Tx, workspaceId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "WorkspaceMember" WHERE "workspaceId" = ${workspaceId} AND role = 'OWNER' FOR UPDATE`;
}

async function assertNotLastOwner(tx: Tx, workspaceId: string, message: string) {
  const owners = await tx.workspaceMember.count({ where: { workspaceId, role: 'OWNER' } });
  if (owners <= 1) throw AppError.conflict(message);
}

export async function updateMemberRole(
  actorId: string,
  workspaceId: string,
  targetUserId: string,
  newRole: WorkspaceRole,
) {
  return prisma.$transaction(async (tx) => {
    await lockOwners(tx, workspaceId);

    // Authorization is re-checked INSIDE the transaction, after the lock, so it can't be stale.
    const actor = await tx.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: actorId } },
    });
    if (!actor) throw AppError.notFound('Workspace not found');
    requireRole(actor.role, 'OWNER', 'Only owners can change member roles');

    const target = await tx.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
    });
    if (!target) throw AppError.notFound('Member not found');

    if (target.role === 'OWNER' && newRole !== 'OWNER') {
      await assertNotLastOwner(tx, workspaceId, 'Cannot demote the last owner of a workspace');
    }

    return tx.workspaceMember.update({
      where: { id: target.id },
      data: { role: newRole },
      select: memberSelect,
    });
  });
}

export async function removeMember(actorId: string, workspaceId: string, targetUserId: string) {
  await prisma.$transaction(async (tx) => {
    await lockOwners(tx, workspaceId);

    const actor = await tx.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: actorId } },
    });
    if (!actor) throw AppError.notFound('Workspace not found');

    const target = await tx.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
    });
    if (!target) throw AppError.notFound('Member not found');

    const isSelf = actorId === targetUserId;
    if (!isSelf) {
      requireRole(actor.role, 'ADMIN', 'Only owners and admins can remove members');
      // Admins manage regular members only. Removing an ADMIN or OWNER needs an owner.
      if (hasRole(target.role, 'ADMIN')) {
        requireRole(actor.role, 'OWNER', 'Only owners can remove admins or owners');
      }
    }

    if (target.role === 'OWNER') {
      await assertNotLastOwner(tx, workspaceId, 'Cannot remove the last owner of a workspace');
    }

    // Also drop their channel memberships in this workspace, otherwise they would silently
    // regain access to private channels if they were ever re-added.
    await tx.channelMember.deleteMany({
      where: { userId: targetUserId, channel: { workspaceId } },
    });
    await tx.workspaceMember.delete({ where: { id: target.id } });
  });

  // After commit: kick the removed user's live sockets out of every channel room of this workspace.
  const channels = await prisma.channel.findMany({ where: { workspaceId }, select: { id: true } });
  await revokeChannelsAccess(
    targetUserId,
    channels.map((c) => c.id),
  );
}
