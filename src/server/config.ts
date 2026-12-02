// All settings come from environment variables (or the .env file),
// are validated once at startup, and the app fails fast with a clear
// message if something is missing. No passwords or keys in the code.

import path from 'node:path';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required (see .env.example)'),
  MUSIC_DIR: z.string().default('./music'),
  COOKIE_SECRET: z.string().min(32, 'COOKIE_SECRET must be at least 32 characters (see .env.example)'),
  WEATHER_PROVIDER: z.enum(['open-meteo', 'fake']).default('open-meteo'),
  DEFAULT_CITY: z.string().default('Poznań'),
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
