import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validateBody } from '../../middleware/validate.js';
import { validateParams } from '../../middleware/validateParams.js';
import * as c from './workspace.controller.js';
import {
  addMemberSchema,
  createWorkspaceSchema,
  memberParams,
  updateMemberRoleSchema,
  updateWorkspaceSchema,
  workspaceIdParams,
} from './workspace.schema.js';

export const workspacesRouter = Router();
workspacesRouter.use(authenticate); // every workspace route needs a logged-in user

workspacesRouter.post('/', validateBody(createWorkspaceSchema), c.create);
workspacesRouter.get('/', c.list);
workspacesRouter.get('/:workspaceId', validateParams(workspaceIdParams), c.get);
workspacesRouter.patch(
  '/:workspaceId',
  validateParams(workspaceIdParams),
  validateBody(updateWorkspaceSchema),
  c.update,
);

// Members: /workspaces/:workspaceId/members
workspacesRouter.get('/:workspaceId/members', validateParams(workspaceIdParams), c.listMembers);
workspacesRouter.post(
  '/:workspaceId/members',
  validateParams(workspaceIdParams),
  validateBody(addMemberSchema),
  c.addMember,
);
workspacesRouter.patch(
  '/:workspaceId/members/:userId',
  validateParams(memberParams),
  validateBody(updateMemberRoleSchema),
  c.updateMemberRole,
);
workspacesRouter.delete(
  '/:workspaceId/members/:userId',
  validateParams(memberParams),
  c.removeMember,
);
