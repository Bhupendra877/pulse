import type { Request, Response } from 'express';
import { ok } from '../../utils/response.js';
import * as members from './member.service.js';
import * as workspaces from './workspace.service.js';

// `authenticate` guarantees req.user. Identity always comes from the token, never the body.
const uid = (req: Request) => req.user!.id;
const wsId = (req: Request) => req.params.workspaceId as string;

export async function create(req: Request, res: Response) {
  res.status(201).json(ok({ workspace: await workspaces.createWorkspace(uid(req), req.body) }));
}
export async function list(req: Request, res: Response) {
  res.json(ok({ workspaces: await workspaces.listWorkspaces(uid(req)) }));
}
export async function get(req: Request, res: Response) {
  res.json(ok({ workspace: await workspaces.getWorkspace(uid(req), wsId(req)) }));
}
export async function update(req: Request, res: Response) {
  res.json(ok({ workspace: await workspaces.updateWorkspace(uid(req), wsId(req), req.body) }));
}

export async function listMembers(req: Request, res: Response) {
  res.json(ok({ members: await members.listMembers(uid(req), wsId(req)) }));
}
export async function addMember(req: Request, res: Response) {
  res.status(201).json(ok({ member: await members.addMember(uid(req), wsId(req), req.body) }));
}
export async function updateMemberRole(req: Request, res: Response) {
  const member = await members.updateMemberRole(
    uid(req),
    wsId(req),
    req.params.userId as string,
    req.body.role,
  );
  res.json(ok({ member }));
}
export async function removeMember(req: Request, res: Response) {
  await members.removeMember(uid(req), wsId(req), req.params.userId as string);
  res.json(ok({ removed: true }));
}
