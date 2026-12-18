import { z } from 'zod';

const email = z
  .string()
  .trim()
  .toLowerCase() // normalize so "A@x.com" and "a@x.com" are the same account
  .pipe(z.email('Invalid email address').max(254));

// bcrypt only uses the first 72 bytes, so cap the length to avoid silent truncation.
const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must be at most 72 characters')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a number');

export const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  email,
  password,
});

export const loginSchema = z.object({
  email,
  // Don't apply strength rules on login: just require something.
  password: z.string().min(1, 'Password is required').max(72),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(1).max(512),
});

export const logoutSchema = refreshSchema;
