import { Router } from 'express';
import { authRouter } from '../modules/auth/auth.routes.js';
import { channelsRouter, workspaceChannelsRouter } from '../modules/channels/channel.routes.js';
import { usersRouter } from '../modules/users/users.routes.js';
import { workspacesRouter } from '../modules/workspaces/workspace.routes.js';

// Feature routers get mounted here as modules are added.
export const apiV1Router = Router();

apiV1Router.get('/', (_req, res) => {
  res.json({ success: true, data: { name: 'Pulse API', version: 'v1' } });
});

apiV1Router.use('/auth', authRouter);
apiV1Router.use('/users', usersRouter);
apiV1Router.use('/workspaces/:workspaceId/channels', workspaceChannelsRouter);
apiV1Router.use('/workspaces', workspacesRouter);
apiV1Router.use('/channels', channelsRouter);
