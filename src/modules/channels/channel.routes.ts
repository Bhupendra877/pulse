import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validateBody } from '../../middleware/validate.js';
import { validateParams } from '../../middleware/validateParams.js';
import * as c from './channel.controller.js';
import {
  addChannelMemberSchema,
  channelIdParams,
  channelMemberParams,
  createChannelSchema,
  updateChannelSchema,
  workspaceIdParams,
} from './channel.schema.js';

/** Mounted at /workspaces/:workspaceId/channels */
export const workspaceChannelsRouter = Router({ mergeParams: true });
workspaceChannelsRouter.use(authenticate, validateParams(workspaceIdParams));
workspaceChannelsRouter.post('/', validateBody(createChannelSchema), c.create);
workspaceChannelsRouter.get('/', c.list);

/** Mounted at /channels */
export const channelsRouter = Router();
channelsRouter.use(authenticate);
channelsRouter.get('/:channelId', validateParams(channelIdParams), c.get);
channelsRouter.patch(
  '/:channelId',
  validateParams(channelIdParams),
  validateBody(updateChannelSchema),
  c.update,
);
channelsRouter.post(
  '/:channelId/members',
  validateParams(channelIdParams),
  validateBody(addChannelMemberSchema),
  c.addMember,
);
channelsRouter.delete(
  '/:channelId/members/:userId',
  validateParams(channelMemberParams),
  c.removeMember,
);
