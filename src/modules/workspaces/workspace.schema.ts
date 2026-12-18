import { z } from 'zod';

export const workspaceIdParams = z.object({ workspaceId: z.uuid() });
export const memberParams = z.object({ workspaceId: z.uuid(), userId: z.uuid() });

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(48)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'Slug may contain lowercase letters, numbers and single hyphens',
  );

const name = z.string().trim().min(1, 'Name is required').max(100);

export const createWorkspaceSchema = z.object({ name, slug });

export const updateWorkspaceSchema = z
  .object({ name: name.optional(), slug: slug.optional() })
  .refine((v) => v.name !== undefined || v.slug !== undefined, {
    message: 'Provide at least one field to update',
  });

const role = z.enum(['OWNER', 'ADMIN', 'MEMBER']);

export const addMemberSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  role: role.default('MEMBER'),
});

export const updateMemberRoleSchema = z.object({ role });
