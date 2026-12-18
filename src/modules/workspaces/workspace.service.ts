import { prisma } from '../../db/prisma.js';
import { AppError } from '../../errors/AppError.js';
import type { WorkspaceRole } from '../../generated/prisma/enums.js';
import { isUniqueViolation } from '../../utils/prismaErrors.js';
import { requireRole, requireWorkspaceMember } from '../authz/authz.service.js';

const workspaceSelect = {
  id: true,
  name: true,
  slug: true,
  createdAt: true,
  updatedAt: true,
} as const;

const SLUG_TAKEN = 'This workspace slug is already taken';

export async function createWorkspace(userId: string, input: { name: string; slug: string }) {
  try {
    // ONE transaction: workspace + OWNER membership + default #general channel.
    // If any step fails, none of them are saved (no workspace without an owner).
    const workspace = await prisma.$transaction(async (tx) => {
      const ws = await tx.workspace.create({
        data: {
          name: input.name,
          slug: input.slug,
          createdById: userId,
          members: { create: { userId, role: 'OWNER' } },
        },
        select: workspaceSelect,
      });
      await tx.channel.create({
        data: {
          workspaceId: ws.id,
          name: 'general',
          description: 'Default channel for the whole workspace',
          type: 'PUBLIC',
          createdById: userId,
          members: { create: { userId } },
        },
      });
      return ws;
    });
    return { ...workspace, role: 'OWNER' as WorkspaceRole };
  } catch (err) {
    if (isUniqueViolation(err)) throw AppError.conflict(SLUG_TAKEN);
    throw err;
  }
}

/** Only workspaces the caller belongs to. Filtering happens in the query, not after loading everything. */
export async function listWorkspaces(userId: string) {
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId },
    include: { workspace: { select: workspaceSelect } },
    orderBy: { joinedAt: 'asc' },
  });
  return memberships.map((m) => ({ ...m.workspace, role: m.role }));
}

export async function getWorkspace(userId: string, workspaceId: string) {
  const membership = await requireWorkspaceMember(userId, workspaceId);
  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    select: workspaceSelect,
  });
  return { ...workspace, role: membership.role };
}

export async function updateWorkspace(
  userId: string,
  workspaceId: string,
  input: { name?: string | undefined; slug?: string | undefined },
) {
  const membership = await requireWorkspaceMember(userId, workspaceId);
  requireRole(membership.role, 'OWNER', 'Only owners can change workspace settings');
  try {
    const workspace = await prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
      },
      select: workspaceSelect,
    });
    return { ...workspace, role: membership.role };
  } catch (err) {
    if (isUniqueViolation(err)) throw AppError.conflict(SLUG_TAKEN);
    throw err;
  }
}
