import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';

/** Validates req.body and replaces it with the parsed (trimmed/normalized) result. */
export const validateBody =
  (schema: ZodType): RequestHandler =>
  (req, _res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) return next(result.error); // errorHandler turns ZodError into 400
    req.body = result.data;
    next();
  };
