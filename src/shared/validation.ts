// Input rules in ONE place. Error messages are translation keys (see i18n/en.ts). The browser uses them for instant feedback,
// the server uses the very same schemas to reject anything invalid.
// (v1 had the rules only in the browser and trusted a "checks passed" flag.)

import { z } from 'zod';
import { isKey, type Key } from './i18n/index.ts';
import { STATION_IDS, type StationId } from './stations.ts';

export const RESERVED_LOGINS = ['system', 'admin', 'moderator', 'система'];

export const loginSchema = z
  .string()
  .trim()
  .min(3, 'v.loginMin')
  .max(20, 'v.loginMax')
  .regex(/^[\p{L}\p{N}_-]+$/u, 'v.loginChars')
  .refine((v) => !RESERVED_LOGINS.includes(v.toLowerCase()), 'v.loginReserved');

export const passwordSchema = z
  .string()
  .min(8, 'v.passwordMin')
  .max(128, 'v.passwordMax');

export const registerSchema = z.object({
  login: loginSchema,
  email: z.email('v.email').max(100),
  password: passwordSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginRequestSchema = z.object({
  login: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(128),
});

export const CHAT_MAX_LENGTH = 500;
export const chatTextSchema = z.string().trim().min(1, 'v.chatEmpty').max(CHAT_MAX_LENGTH, 'v.tooLong');

/** A chat room id — the same six ids as the stations. */
export const roomSchema = z.enum(STATION_IDS as unknown as [StationId, ...StationId[]], 'v.room');

export const chatSendSchema = z.object({
  room: roomSchema,
  text: chatTextSchema,
  replyTo: z.number().int().positive().optional(),
});

export const banSchema = z.object({
  userId: z.number().int().positive(),
  reason: z.string().trim().min(1, 'v.reason').max(200),
  minutes: z.number().int().min(1).max(60 * 24 * 365),
  room: roomSchema.default('sun'),
});

export const unbanSchema = z.object({
  userId: z.number().int().positive(),
  room: roomSchema.default('sun'),
});

/**
 * The first problem, as a translation key (the messages above ARE keys).
 * Zod's own built-in messages (e.g. "expected string") become 'v.invalid'.
 */
export function firstIssue(error: z.ZodError): Key {
  const message = error.issues[0]?.message;
  return isKey(message) ? message : 'v.invalid';
}

export const FEEDBACK_CATEGORIES = ['bug', 'suggestion', 'other'] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export const FEEDBACK_MAX_LENGTH = 2000;

export const feedbackSchema = z.object({
  category: z.enum(FEEDBACK_CATEGORIES),
  message: z.string().trim().min(5, 'v.feedbackShort').max(FEEDBACK_MAX_LENGTH, 'v.tooLong'),
  // optional: where the owner can answer (empty string = none)
  contactEmail: z.union([z.literal(''), z.email('v.email').max(100)]).optional(),
  language: z.string().max(10).optional(),
});
