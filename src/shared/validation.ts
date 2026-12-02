// Input rules in ONE place. The browser uses them for instant feedback,
// the server uses the very same schemas to reject anything invalid.
// (v1 had the rules only in the browser and trusted a "checks passed" flag.)

import { z } from 'zod';

export const RESERVED_LOGINS = ['system', 'admin', 'moderator', 'система'];

export const loginSchema = z
  .string()
  .trim()
  .min(3, 'Login must be at least 3 characters')
  .max(20, 'Login must be at most 20 characters')
  .regex(/^[\p{L}\p{N}_-]+$/u, 'Only letters, digits, "_" and "-"')
  .refine((v) => !RESERVED_LOGINS.includes(v.toLowerCase()), 'This login is reserved');

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters');

export const registerSchema = z.object({
  login: loginSchema,
  email: z.email('Invalid e-mail').max(100),
  password: passwordSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginRequestSchema = z.object({
  login: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(128),
});

export const CHAT_MAX_LENGTH = 500;
export const chatTextSchema = z.string().trim().min(1, 'Empty message').max(CHAT_MAX_LENGTH, 'Message is too long');

export const banSchema = z.object({
  userId: z.number().int().positive(),
  reason: z.string().trim().min(1, 'Give a reason').max(200),
  minutes: z.number().int().min(1).max(60 * 24 * 365),
});

/** Turns a zod error into one short sentence for the user. */
export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'Invalid input';
}
