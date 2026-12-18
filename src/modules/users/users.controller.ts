import type { Request, Response } from 'express';
import { ok } from '../../utils/response.js';
import { getUserById } from './users.service.js';

export async function me(req: Request, res: Response) {
  const user = await getUserById(req.user!.id); // authenticate middleware guarantees req.user
  res.json(ok({ user }));
}
