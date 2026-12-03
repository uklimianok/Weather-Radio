// All settings come from environment variables (or the .env file),
// are validated once at startup, and the app fails fast with a clear
// message if something is missing. No passwords or keys in the code.

import path from 'node:path';
import { z } from 'zod';

/** An optional setting: missing or empty means "not configured". */
const optional = z
  .string()
  .optional()
  .transform((v) => (v?.trim() ? v.trim() : undefined));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required (see .env.example)'),
  MUSIC_DIR: z.string().default('./music'),
  COOKIE_SECRET: z.string().min(32, 'COOKIE_SECRET must be at least 32 characters (see .env.example)'),
  WEATHER_PROVIDER: z.enum(['open-meteo', 'fake']).default('open-meteo'),
  DEFAULT_CITY: z.string().default('Poznań'),

  // The address people open in the browser. Sign-in providers send users back
  // to PUBLIC_URL + /api/auth/<provider>/callback, so it must match exactly what
  // you registered with Google / X / Telegram.
  PUBLIC_URL: z.url().default('http://localhost:3000').transform((u) => u.replace(/\/+$/, '')),

  // Each sign-in provider is switched on only when both of its values are set.
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  X_CLIENT_ID: optional,
  X_CLIENT_SECRET: optional,
  TELEGRAM_CLIENT_ID: optional, // the bot's numeric id, from @BotFather → Login Widget
  TELEGRAM_CLIENT_SECRET: optional,

  // Feedback form: where reports go, and the mail account that sends them.
  // Without SMTP settings, feedback is only saved (read it with "npm run feedback").
  FEEDBACK_EMAIL: optional,
  SMTP_HOST: optional,
  SMTP_PORT: z.coerce.number().int().default(465),
  SMTP_USER: optional,
  SMTP_PASS: optional,
  SMTP_FROM: optional,
});

export type Config = z.infer<typeof schema> & { musicDir: string };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  return { ...parsed.data, musicDir: path.resolve(parsed.data.MUSIC_DIR) };
}
