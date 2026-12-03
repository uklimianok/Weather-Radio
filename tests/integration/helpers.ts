// Shared setup for integration tests: a real PostgreSQL database
// (weather_radio_test), the real app on a random port, and real
// Socket.IO clients — the same pieces that run in production.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { io as ioClient, type Socket } from 'socket.io-client';
import { buildApp, type App } from '../../src/server/app.ts';
import { loadConfig } from '../../src/server/config.ts';
import { createPool } from '../../src/server/db/pool.ts';
import { migrate } from '../../src/server/db/migrate.ts';
import type { ChatHistory, ClientToServerEvents, PublicUser, Role, ServerToClientEvents } from '../../src/shared/types.ts';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://radio:radio@localhost:5433/weather_radio_test';

export type TestSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/** Wipes the test database and recreates the schema. */
export async function resetDatabase(): Promise<void> {
  const db = createPool(TEST_DATABASE_URL);
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(db);
  await db.end();
}

export async function makeTempMusicDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'wr-music-'));
}

/** A valid, silent WAV file of the given length — enough for the scanner to read a duration. */
export async function writeWav(file: string, seconds: number): Promise<void> {
  const rate = 8000;
  const dataSize = rate * seconds * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, buf);
}

export interface Running {
  app: App;
  url: string;
  musicDir: string;
  close: () => Promise<void>;
}

export async function startApp(
  opts: {
    musicDir?: string;
    startRadio?: boolean;
    authAttemptsPerMinute?: number;
    env?: Record<string, string>;
    socialFetch?: typeof fetch;
    mailer?: import('../../src/server/modules/feedback/mailer.ts').Mailer | null;
  } = {},
): Promise<Running> {
  const musicDir = opts.musicDir ?? (await makeTempMusicDir());
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DATABASE_URL,
    COOKIE_SECRET: 'test-secret-test-secret-test-secret-123',
    MUSIC_DIR: musicDir,
    WEATHER_PROVIDER: 'fake',
    ...opts.env,
  });
  // tests register many users quickly, so the brute-force limit is raised unless a test sets it
  const app = await buildApp(config, {
    authAttemptsPerMinute: opts.authAttemptsPerMinute ?? 1000,
    ...(opts.socialFetch ? { socialFetch: opts.socialFetch } : {}),
    mailer: opts.mailer ?? null,
  });
  if (opts.startRadio) await app.radio.start();
  await app.http.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.http.server.address() as AddressInfo;
  const sockets: TestSocket[] = [];
  return {
    app,
    url: `http://127.0.0.1:${port}`,
    musicDir,
    close: async () => {
      for (const s of sockets) s.disconnect();
      await app.close();
    },
  };
}

export async function register(url: string, login: string, password = 'password123'): Promise<{ cookie: string; user: PublicUser }> {
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login, email: `${login.toLowerCase()}@test.dev`, password }),
  });
  if (res.status !== 201) throw new Error(`register ${login} failed: ${res.status} ${await res.text()}`);
  const cookie = res.headers.getSetCookie()[0]!.split(';')[0]!;
  return { cookie, user: ((await res.json()) as { user: PublicUser }).user };
}

export async function setRole(login: string, role: Role): Promise<void> {
  const db = createPool(TEST_DATABASE_URL);
  await db.query('UPDATE users SET role = $2 WHERE login = $1', [login, role]);
  await db.end();
}

/** Connects like a browser would: the session cookie goes in the handshake. */
export async function connect(url: string, cookie?: string): Promise<{ socket: TestSocket; history: ChatHistory }> {
  const socket: TestSocket = ioClient(url, {
    transports: ['websocket'],
    extraHeaders: cookie ? { cookie } : {},
    forceNew: true,
  });
  const history = await new Promise<ChatHistory>((resolve, reject) => {
    socket.once('chat:history', resolve);
    socket.once('connect_error', reject);
  });
  return { socket, history };
}

/** emit + wait for the acknowledgement, as a Promise. */
export function call<E extends keyof ClientToServerEvents>(
  socket: TestSocket,
  event: E,
  ...args: Parameters<ClientToServerEvents[E]> extends [...infer A, unknown] ? A : never
): Promise<unknown> {
  return new Promise((resolve) => (socket.emit as (...a: unknown[]) => void)(event, ...args, resolve));
}

/** Waits until `event` arrives with a value that passes `test`. */
export function waitFor<E extends keyof ServerToClientEvents>(
  socket: TestSocket,
  event: E,
  test: (value: Parameters<ServerToClientEvents[E]>[0]) => boolean,
  timeoutMs = 3000,
): Promise<Parameters<ServerToClientEvents[E]>[0]> {
  return new Promise((resolve, reject) => {
    const on = socket.on.bind(socket) as (e: string, fn: (v: never) => void) => void;
    const off = socket.off.bind(socket) as (e: string, fn: (v: never) => void) => void;
    const handler = (value: Parameters<ServerToClientEvents[E]>[0]) => {
      if (!test(value)) return;
      clearTimeout(timer);
      off(event, handler as never);
      resolve(value);
    };
    const timer = setTimeout(() => {
      off(event, handler as never);
      reject(new Error(`no matching "${event}" within ${timeoutMs} ms`));
    }, timeoutMs);
    on(event, handler as never);
  });
}

export function nextEvent<E extends keyof ServerToClientEvents>(
  socket: TestSocket,
  event: E,
  timeoutMs = 3000,
): Promise<Parameters<ServerToClientEvents[E]>[0]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no "${event}" within ${timeoutMs} ms`)), timeoutMs);
    (socket.once.bind(socket) as (e: string, fn: (v: unknown) => void) => void)(event, (value) => {
      clearTimeout(timer);
      resolve(value as Parameters<ServerToClientEvents[E]>[0]);
    });
  });
}
