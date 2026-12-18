import type { Request, Response } from 'express';
import { ok } from '../../utils/response.js';
import * as authService from './auth.service.js';

// Controllers only do HTTP: read the request, call the service, shape the response.
// Express 5 forwards rejected promises from async handlers to the error middleware.

export async function register(req: Request, res: Response) {
  const user = await authService.register(req.body);
  res.status(201).json(ok({ user }));
}

export async function login(req: Request, res: Response) {
  const { user, tokens } = await authService.login(req.body);
  res.json(ok({ user, tokens }));
}

export async function refresh(req: Request, res: Response) {
  const tokens = await authService.refresh(req.body.refreshToken);
  res.json(ok({ tokens }));
}

export async function logout(req: Request, res: Response) {
  await authService.logout(req.body.refreshToken);
  res.json(ok({ loggedOut: true }));
}
