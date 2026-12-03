import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService, LoginResult } from './auth.service.ts';

export const SESSION_COOKIE = 'sid';

/** Reads the signed session cookie. Returns the raw token or undefined. */
export function readSessionToken(app: FastifyInstance, cookieHeader: string | undefined): string | undefined {
  if (!cookieHeader) return undefined;
  const raw = app.parseCookie(cookieHeader)[SESSION_COOKIE];
  if (!raw) return undefined;
  const unsigned = app.unsignCookie(raw);
  return unsigned.valid && unsigned.value ? unsigned.value : undefined;
}

/** The login cookie — the same for password and Google/X/Telegram sign-in. */
export function setSessionCookie(reply: FastifyReply, result: LoginResult, secure: boolean): void {
  reply.setCookie(SESSION_COOKIE, result.token, {
    path: '/',
    httpOnly: true, // JavaScript in the page can never read it (protects against XSS theft)
    sameSite: 'lax', // not sent on cross-site POSTs (protects against CSRF)
    secure,
    signed: true,
    expires: result.expiresAt,
  });
}

export function authRoutes(app: FastifyInstance, auth: AuthService, opts: { secureCookies: boolean; attemptsPerMinute: number }) {
  const setCookie = (reply: FastifyReply, result: LoginResult) => setSessionCookie(reply, result, opts.secureCookies);

  const tokenOf = (req: FastifyRequest) => readSessionToken(app, req.headers.cookie);

  // Brute-force protection: a few attempts per minute per IP.
  const limited = { config: { rateLimit: { max: opts.attemptsPerMinute, timeWindow: '1 minute' } } };

  app.post('/api/auth/register', limited, async (req, reply) => {
    const result = await auth.register(req.body);
    setCookie(reply, result);
    return reply.code(201).send({ user: result.user });
  });

  app.post('/api/auth/login', limited, async (req, reply) => {
    const result = await auth.login(req.body);
    setCookie(reply, result);
    return { user: result.user };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await auth.logout(tokenOf(req));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    return { user: await auth.userFromToken(tokenOf(req)) };
  });
}
