// HTTP side of "Sign in with Google / X / Telegram".
//
//   GET  /api/auth/providers            which buttons to show
//   GET  /api/auth/:provider/start      → redirect to the provider   (?mode=link to connect to your account)
//   GET  /api/auth/:provider/callback   ← the provider sends the browser back here
//   GET  /api/auth/social/pending       first sign-in: the suggested chat login
//   POST /api/auth/social/complete      first sign-in: create the account with the chosen login
//   POST /api/auth/social/cancel
//   GET  /api/auth/identities           connected providers of the logged-in user
//
// Short-lived state lives in signed, httpOnly cookies, so there is nothing to
// clean up on the server and nobody can forge or read them from JavaScript.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthErrorCode, ProviderId } from '../../../../shared/social.ts';
import { notFound, unauthorized } from '../../../errors.ts';
import { readSessionToken, setSessionCookie } from '../auth.routes.ts';
import type { AuthService } from '../auth.service.ts';
import { randomToken, safeEqual } from './oauth.ts';
import type { SocialProfile } from './providers.ts';
import type { SocialAuthService } from './social.service.ts';

const FLOW_COOKIE = 'oauth_flow';
const SIGNUP_COOKIE = 'oauth_signup';
const FLOW_TTL_SEC = 10 * 60;
const SIGNUP_TTL_SEC = 15 * 60;

interface FlowState {
  provider: ProviderId;
  state: string;
  verifier: string;
  mode: 'login' | 'link';
  exp: number;
}
type PendingSignup = SocialProfile & { exp: number };

export function socialRoutes(app: FastifyInstance, social: SocialAuthService, auth: AuthService, opts: { secureCookies: boolean }) {
  const cookieOpts = (maxAge: number) => ({
    path: '/api/auth',
    httpOnly: true,
    // "lax" = the cookie comes along when the provider sends the browser back
    // to us (a normal top-level link), but not on cross-site POSTs.
    sameSite: 'lax' as const,
    secure: opts.secureCookies,
    signed: true,
    maxAge,
  });

  function readSigned<T extends { exp: number }>(req: FastifyRequest, name: string): T | null {
    const raw = req.cookies[name];
    if (!raw) return null;
    const unsigned = app.unsignCookie(raw);
    if (!unsigned.valid || !unsigned.value) return null;
    try {
      const value = JSON.parse(unsigned.value) as T;
      return value.exp > Date.now() ? value : null;
    } catch {
      return null;
    }
  }

  const fail = (reply: FastifyReply, code: AuthErrorCode) => reply.redirect(`/?auth_error=${code}`);
  const currentUser = (req: FastifyRequest) => auth.userFromToken(readSessionToken(app, req.headers.cookie));
  const limited = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  app.get('/api/auth/providers', async () => ({ providers: social.enabled() }));

  app.get<{ Params: { provider: string }; Querystring: { mode?: string } }>(
    '/api/auth/:provider/start',
    limited,
    async (req, reply) => {
      const p = social.provider(req.params.provider);
      if (!p) return fail(reply, 'disabled');
      const flow: FlowState = {
        provider: p.id,
        state: randomToken(),
        verifier: randomToken(48),
        mode: req.query.mode === 'link' ? 'link' : 'login',
        exp: Date.now() + FLOW_TTL_SEC * 1000,
      };
      reply.setCookie(FLOW_COOKIE, JSON.stringify(flow), cookieOpts(FLOW_TTL_SEC));
      return reply.redirect(social.authorizeUrl(p, flow.state, flow.verifier));
    },
  );

  app.get<{ Params: { provider: string }; Querystring: { code?: string; state?: string; error?: string } }>(
    '/api/auth/:provider/callback',
    async (req, reply) => {
      const p = social.provider(req.params.provider);
      if (!p) return fail(reply, 'disabled');
      const flow = readSigned<FlowState>(req, FLOW_COOKIE);
      reply.clearCookie(FLOW_COOKIE, { path: '/api/auth' }); // single use

      if (req.query.error) return fail(reply, 'cancelled'); // e.g. the user pressed "Cancel"
      // The answer must belong to a sign-in THIS browser started, with THIS provider.
      if (!flow || flow.provider !== p.id || !req.query.state || !safeEqual(flow.state, req.query.state) || !req.query.code) {
        return fail(reply, 'expired');
      }

      let profile: SocialProfile;
      try {
        profile = await social.exchange(p, req.query.code, flow.verifier);
      } catch (err) {
        req.log.warn({ err, provider: p.id }, 'Social sign-in failed');
        return fail(reply, 'provider');
      }

      const outcome = await social.signIn(profile, await currentUser(req), flow.mode);
      switch (outcome.kind) {
        case 'session':
          setSessionCookie(reply, outcome.login, opts.secureCookies);
          return reply.redirect('/');
        case 'linked':
          return reply.redirect(`/?linked=${outcome.provider}`);
        case 'new': {
          const pending: PendingSignup = { ...profile, exp: Date.now() + SIGNUP_TTL_SEC * 1000 };
          reply.setCookie(SIGNUP_COOKIE, JSON.stringify(pending), cookieOpts(SIGNUP_TTL_SEC));
          return reply.redirect(`/?signup=${profile.provider}`);
        }
        case 'error':
          return fail(reply, outcome.code);
      }
    },
  );

  app.get('/api/auth/social/pending', async (req) => {
    const pending = readSigned<PendingSignup>(req, SIGNUP_COOKIE);
    if (!pending) throw notFound('err.noSignup');
    return { provider: pending.provider, suggestedLogin: await social.suggestLogin(pending) };
  });

  app.post<{ Body: { login?: unknown } }>('/api/auth/social/complete', limited, async (req, reply) => {
    const pending = readSigned<PendingSignup>(req, SIGNUP_COOKIE);
    if (!pending) throw notFound('err.signupExpired');
    const result = await social.completeSignup(pending, req.body?.login);
    reply.clearCookie(SIGNUP_COOKIE, { path: '/api/auth' });
    setSessionCookie(reply, result, opts.secureCookies);
    return reply.code(201).send({ user: result.user });
  });

  app.post('/api/auth/social/cancel', async (_req, reply) => {
    reply.clearCookie(SIGNUP_COOKIE, { path: '/api/auth' });
    return { ok: true };
  });

  app.get('/api/auth/identities', async (req) => {
    const user = await currentUser(req);
    if (!user) throw unauthorized();
    return { connected: await social.connectedProviders(user.id) };
  });
}
