import { Router } from 'express';
import { authRateLimiter } from '../../middleware/rateLimit.js';
import { validateBody } from '../../middleware/validate.js';
import * as controller from './auth.controller.js';
import { loginSchema, logoutSchema, refreshSchema, registerSchema } from './auth.schema.js';

export const authRouter = Router();

authRouter.use(authRateLimiter);
authRouter.post('/register', validateBody(registerSchema), controller.register);
authRouter.post('/login', validateBody(loginSchema), controller.login);
authRouter.post('/refresh', validateBody(refreshSchema), controller.refresh);
authRouter.post('/logout', validateBody(logoutSchema), controller.logout);
