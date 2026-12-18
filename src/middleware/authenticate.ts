import type { RequestHandler } from 'express';
import { AppError } from '../errors/AppError.js';
import { verifyAccessToken } from '../utils/tokens.js';

/**
 * AUTHENTICATION: "who are you?" Only checks the token. It does NOT decide what the user is
 * allowed to do (that's authorization, added per-resource from Day 4).
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) {
    return next(AppError.unauthorized('Missing access token'));
  }
  try {
    const { userId } = await verifyAccessToken(header.slice('Bearer '.length).trim());
    req.user = { id: userId };
    next();
  } catch {
    // Same message for expired / tampered / wrong audience: don't tell attackers which.
    next(AppError.unauthorized('Invalid or expired access token'));
  }
};
