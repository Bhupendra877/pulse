import { z } from 'zod';

export const workspaceIdParams = z.object({ workspaceId: z.uuid() });
export const channelIdParams = z.object({ channelId: z.uuid() });
export const channelMemberParams = z.object({ channelId: z.uuid(), userId: z.uuid() });

const name = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(80)
  .regex(
    /^[a-z0-9][a-z0-9_-]*$/,
    'Name may contain lowercase letters, numbers, hyphens and underscores',
  );

const description = z.string().trim().max(500);

export const createChannelSchema = z.object({
  name,
  description: description.optional(),
  type: z.enum(['PUBLIC', 'PRIVATE']).default('PUBLIC'),
});

// `type` is deliberately NOT updatable: flipping PRIVATE -> PUBLIC would silently expose history.
export const updateChannelSchema = z
  .object({ name: name.optional(), description: description.nullable().optional() })
  .refine((v) => v.name !== undefined || v.description !== undefined, {
    message: 'Provide at least one field to update',
  });

export const addChannelMemberSchema = z.object({ userId: z.uuid() });
