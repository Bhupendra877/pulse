import { prisma } from '../../db/prisma.js';
import { AppError } from '../../errors/AppError.js';
import type { ChannelType } from '../../generated/prisma/enums.js';
import { revokeChannelAccess } from '../../socket/registry.js';
import { isUniqueViolation } from '../../utils/prismaErrors.js';
import {
  requireChannelAccess,
  requireRole,
  requireWorkspaceMember,
} from '../authz/authz.service.js';

const channelSelect = {
  id: true,
  workspaceId: true,
  name: true,
  description: true,
  type: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
} as const;

const NAME_TAKEN = 'A channel with this name already exists in the workspace';

export async function createChannel(
  actorId: string,
  workspaceId: string,
  input: { name: string; description?: string | undefined; type: ChannelType },
) {
  const actor = await requireWorkspaceMember(actorId, workspaceId);
  requireRole(actor.role, 'ADMIN', 'Only owners and admins can create channels');
  try {
    return await prisma.channel.create({
      data: {
        workspaceId,
        name: input.name,
        description: input.description ?? null,
        type: input.type,
        createdById: actorId,
        members: { create: { userId: actorId } }, // creator is always a member
      },
      select: channelSelect,
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw AppError.conflict(NAME_TAKEN);
    throw err;
  }
}

/** PUBLIC channels of the workspace + PRIVATE channels the caller was explicitly added to. */
export async function listChannels(actorId: string, workspaceId: string) {
  await requireWorkspaceMember(actorId, workspaceId);
  return prisma.channel.findMany({
    where: {
      workspaceId,
      OR: [{ type: 'PUBLIC' }, { members: { some: { userId: actorId } } }],
    },
    select: channelSelect,
    orderBy: { createdAt: 'asc' },
  });
}

export async function getChannel(actorId: string, channelId: string) {
  const { channel } = await requireChannelAccess(actorId, channelId);
  return prisma.channel.findUniqueOrThrow({ where: { id: channel.id }, select: channelSelect });
}

export async function updateChannel(
  actorId: string,
  channelId: string,
  input: { name?: string | undefined; description?: string | null | undefined },
) {
  const { membership } = await requireChannelAccess(actorId, channelId);
  requireRole(membership.role, 'ADMIN', 'Only owners and admins can edit channels');
  try {
    return await prisma.channel.update({
      where: { id: channelId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      },
      select: channelSelect,
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw AppError.conflict(NAME_TAKEN);
    throw err;
  }
}

export async function addChannelMember(actorId: string, channelId: string, targetUserId: string) {
  const { channel, membership } = await requireChannelAccess(actorId, channelId);
  requireRole(membership.role, 'ADMIN', 'Only owners and admins can add channel members');

  // Channel members must belong to the PARENT workspace (blocks cross-tenant leakage).
  const targetInWorkspace = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: channel.workspaceId, userId: targetUserId } },
  });
  if (!targetInWorkspace) throw AppError.badRequest('User is not a member of this workspace');

  try {
    return await prisma.channelMember.create({
      data: { channelId, userId: targetUserId },
      select: { channelId: true, userId: true, joinedAt: true },
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw AppError.conflict('User is already a member of this channel');
    throw err;
  }
}

export async function removeChannelMember(
  actorId: string,
  channelId: string,
  targetUserId: string,
) {
  const { membership } = await requireChannelAccess(actorId, channelId);
  // Anyone may leave a channel themselves; removing someone else needs ADMIN+.
  if (actorId !== targetUserId) {
    requireRole(membership.role, 'ADMIN', 'Only owners and admins can remove channel members');
  }
  const result = await prisma.channelMember.deleteMany({
    where: { channelId, userId: targetUserId },
  });
  if (result.count === 0) throw AppError.notFound('Channel member not found');
  // Already-connected sockets of that user must stop receiving this channel right now.
  await revokeChannelAccess(targetUserId, channelId);
}
