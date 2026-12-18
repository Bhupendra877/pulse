import { rateLimit } from 'express-rate-limit';
import { config } from '../config/index.js';
import { AppError } from '../errors/AppError.js';

/**
 * Stricter limit for authentication endpoints (brute-force / credential-stuffing protection).
 * In-memory store, so it's per-process. Day 9 swaps in a Redis store for multiple instances.
 */
export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.auth.rateLimitMax,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, _res, next) => next(AppError.tooManyRequests()),
});
