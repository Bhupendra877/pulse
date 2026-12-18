import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';

/** Rejects malformed route params (e.g. a non-UUID id) with a 400 before any DB work. */
export const validateParams =
  (schema: ZodType): RequestHandler =>
  (req, _res, next) => {
    const result = schema.safeParse(req.params);
    if (!result.success) return next(result.error);
    next();
  };
