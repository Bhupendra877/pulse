import { ZodError, type ZodType, type z } from 'zod';
import { AppError } from '../errors/AppError.js';
import { logger } from '../utils/logger.js';
import type { Ack, AckFailure, AppSocket } from './socket.types.js';

function toFailure(err: unknown, socket: AppSocket, event: string): AckFailure {
  if (err instanceof AppError) {
    return { ok: false, error: { code: err.code, message: err.message } };
  }
  if (err instanceof ZodError) {
    return {
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid event payload',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  }
  logger.error(
    { err, event, socketId: socket.id, userId: socket.data.userId },
    'Socket handler failed',
  );
  return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } };
}

/**
 * Wraps a socket event handler with: payload validation (Zod), error -> ack conversion, and
 * protection against clients that send no ack callback. A throwing handler can never crash
 * the process or leave the client waiting forever.
 */
export function socketHandler<S extends ZodType, R extends Record<string, unknown>>(
  socket: AppSocket,
  event: string,
  schema: S,
  fn: (input: z.infer<S>) => Promise<R> | R,
) {
  return async (payload: unknown, ack?: unknown): Promise<void> => {
    const reply: Ack<R> | undefined = typeof ack === 'function' ? (ack as Ack<R>) : undefined;
    try {
      const input = schema.parse(payload);
      const data = await fn(input);
      reply?.({ ok: true, data });
    } catch (err) {
      reply?.(toFailure(err, socket, event) as never);
    }
  };
}
