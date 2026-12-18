import type { Request, Response } from 'express';
import { ok } from '../../utils/response.js';
import * as channels from './channel.service.js';

const uid = (req: Request) => req.user!.id;
const chId = (req: Request) => req.params.channelId as string;

export async function create(req: Request, res: Response) {
  const channel = await channels.createChannel(
    uid(req),
    req.params.workspaceId as string,
    req.body,
  );
  res.status(201).json(ok({ channel }));
}
export async function list(req: Request, res: Response) {
  res.json(
    ok({ channels: await channels.listChannels(uid(req), req.params.workspaceId as string) }),
  );
}
export async function get(req: Request, res: Response) {
  res.json(ok({ channel: await channels.getChannel(uid(req), chId(req)) }));
}
export async function update(req: Request, res: Response) {
  res.json(ok({ channel: await channels.updateChannel(uid(req), chId(req), req.body) }));
}
export async function addMember(req: Request, res: Response) {
  const member = await channels.addChannelMember(uid(req), chId(req), req.body.userId);
  res.status(201).json(ok({ member }));
}
export async function removeMember(req: Request, res: Response) {
  await channels.removeChannelMember(uid(req), chId(req), req.params.userId as string);
  res.json(ok({ removed: true }));
}
