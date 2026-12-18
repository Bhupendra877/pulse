import { Router } from 'express';
import { ok } from '../../utils/response.js';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  res.status(200).json(
    ok({
      status: 'ok',
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    }),
  );
});
