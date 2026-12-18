import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { config } from '../config/index.js';
import { AppError } from '../errors/AppError.js';
import type { ErrorBody } from '../utils/response.js';

// Express identifies error handlers by arity (4 args), so `_next` must stay.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let appError: AppError;

  if (err instanceof AppError) {
    appError = err;
  } else if (err instanceof ZodError) {
    appError = AppError.validation(z_issues(err));
  } else if (err?.type === 'entity.parse.failed') {
    appError = AppError.badRequest('Malformed JSON body');
  } else if (err?.type === 'entity.too.large') {
    appError = new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large');
  } else {
    appError = new AppError(500, 'INTERNAL_ERROR', 'Something went wrong');
  }

  if (appError.statusCode >= 500) {
    req.log.error({ err }, 'Unhandled error');
  }

  const body: ErrorBody = {
    success: false,
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details !== undefined ? { details: appError.details } : {}),
      requestId: req.requestId,
      // Never leak stack traces in production.
      ...(!config.isProduction && appError.statusCode >= 500
        ? { details: { stack: err?.stack } }
        : {}),
    },
  };

  res.status(appError.statusCode).json(body);
};

function z_issues(err: ZodError) {
  return err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
}
