// Builds the whole application from its parts ("composition root").
// Everything is created here and passed in through constructors, so tests
// can build the same app with a test database or fake weather.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import type { Config } from './config.ts';
import { createPool, type Db } from './db/pool.ts';
import { AppError } from './errors.ts';
import { apiRoutes } from './http/routes.ts';
import { authRoutes, readSessionToken } from './modules/auth/auth.routes.ts';
import { AuthService } from './modules/auth/auth.service.ts';
import { SessionsRepository } from './modules/auth/sessions.repository.ts';
import { IdentitiesRepository } from './modules/auth/social/identities.repository.ts';
import { configuredProviders } from './modules/auth/social/providers.ts';
import { socialRoutes } from './modules/auth/social/social.routes.ts';
import { SocialAuthService } from './modules/auth/social/social.service.ts';
import { BansRepository } from './modules/chat/bans.repository.ts';
import { ChatRepository } from './modules/chat/chat.repository.ts';
import { ChatService } from './modules/chat/chat.service.ts';
import { PresenceTracker } from './modules/presence/presence.ts';
import { RadioService } from './modules/radio/radio.service.ts';
import { TracksRepository } from './modules/radio/tracks.repository.ts';
import { UsersRepository } from './modules/users/users.repository.ts';
import { FeedbackService } from './modules/feedback/feedback.service.ts';
import { createMailer, type Mailer } from './modules/feedback/mailer.ts';
import { FakeWeatherProvider } from './modules/weather/fake.provider.ts';
import { OpenMeteoProvider } from './modules/weather/open-meteo.provider.ts';
import type { WeatherProvider } from './modules/weather/weather.provider.ts';
import { WeatherService } from './modules/weather/weather.service.ts';
import { createSocketServer, registerSocketHandlers, type IoServer } from './realtime/socket.ts';

const CLIENT_DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist/client');

export interface App {
  http: FastifyInstance;
  io: IoServer;
  db: Db;
  radio: RadioService;
  chat: ChatService;
  close: () => Promise<void>;
}

export async function buildApp(
  config: Config,
  overrides: {
    weatherProvider?: WeatherProvider;
    authAttemptsPerMinute?: number;
    /** used by tests to stand in for Google / X / Telegram */
    socialFetch?: typeof fetch;
    /** used by tests instead of a real mail server (null = e-mail off) */
    mailer?: Mailer | null;
  } = {},
): Promise<App> {
  const http = Fastify({
    logger:
      config.NODE_ENV === 'test'
        ? false
        : config.NODE_ENV === 'development'
          ? { transport: { target: 'pino-pretty', options: { ignore: 'pid,hostname,reqId' } } }
          : true,
  });

  // --- infrastructure
  const db = createPool(config.DATABASE_URL);
  await http.register(cookie, { secret: config.COOKIE_SECRET });
  await http.register(rateLimit, { global: false });
  await http.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        'upgrade-insecure-requests': null, // we run on plain http://localhost in development
        'img-src': ["'self'", 'data:'],
        'media-src': ["'self'"],
      },
    },
  });
  // Serves the built browser app (npm run build). In development Vite serves it instead.
  // The music folder itself is NOT published; audio goes only through /media/:id.
  const hasClientBuild = fs.existsSync(CLIENT_DIST);
  await http.register(fastifyStatic, {
    root: hasClientBuild ? CLIENT_DIST : config.musicDir,
    serve: hasClientBuild,
  });

  // --- repositories (SQL) → services (rules)
  const users = new UsersRepository(db);
  const sessions = new SessionsRepository(db);
  const tracks = new TracksRepository(db);
  const auth = new AuthService(users, sessions);
  const social = new SocialAuthService({
    providers: configuredProviders(config),
    identities: new IdentitiesRepository(db),
    users,
    auth,
    publicUrl: config.PUBLIC_URL,
    ...(overrides.socialFetch ? { fetchFn: overrides.socialFetch } : {}),
  });
  const chat = new ChatService({ chat: new ChatRepository(db), bans: new BansRepository(db), users });
  const presence = new PresenceTracker();
  const feedback = new FeedbackService({
    db,
    mailer: overrides.mailer !== undefined ? overrides.mailer : createMailer(config),
    log: (msg, err) => http.log.error({ err }, msg),
  });
  const weather = new WeatherService(
    overrides.weatherProvider ??
      (config.WEATHER_PROVIDER === 'fake' ? new FakeWeatherProvider() : new OpenMeteoProvider()),
  );

  // --- real-time
  const io = createSocketServer(http);
  const radio = new RadioService(tracks, (np) => io.to(`station:${np.stationId}`).emit('radio:nowPlaying', np));
  registerSocketHandlers(io, http, { auth, chat, radio, presence, users });

  // --- HTTP controllers
  http.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) return reply.code(err.status).send(err.toJSON());
    // Fastify's own errors (rate limit, broken JSON…) get a translatable code too
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) return reply.code(429).send(new AppError(429, 'err.tooMany').toJSON());
    if (status && status < 500) return reply.code(status).send(new AppError(status, 'err.badRequest').toJSON());
    req.log.error(err);
    return reply.code(500).send(new AppError(500, 'err.server').toJSON());
  });
  authRoutes(http, auth, {
    secureCookies: config.NODE_ENV === 'production',
    attemptsPerMinute: overrides.authAttemptsPerMinute ?? 10,
  });
  socialRoutes(http, social, auth, { secureCookies: config.NODE_ENV === 'production' });
  // Flooding is limited inside FeedbackService (3 per 10 minutes per user, or per IP for guests).
  http.post('/api/feedback', async (req) => {
    const user = await auth.userFromToken(readSessionToken(http, req.headers.cookie));
    await feedback.submit(user, req.body, req.ip);
    return { ok: true };
  });
  apiRoutes(http, { weather, radio, tracks, users, defaultCity: config.DEFAULT_CITY, musicDir: config.musicDir });

  // Old sessions are cleaned up once an hour.
  const cleanup = setInterval(() => void sessions.deleteExpired().catch(() => {}), 60 * 60 * 1000);
  cleanup.unref();

  return {
    http,
    io,
    db,
    radio,
    chat,
    async close() {
      clearInterval(cleanup);
      await radio.stop();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await http.close().catch(() => {});
      await db.end();
    },
  };
}
