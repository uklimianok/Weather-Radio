// "Sign in with Google / X / Telegram" against simulated providers.
// The fakes check what the real ones check: client secret, redirect address,
// the one-time code, and that the PKCE verifier matches the challenge.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pkceChallenge } from '../../src/server/modules/auth/social/oauth.ts';
import { register, resetDatabase, startApp, type Running } from './helpers.ts';

const PUBLIC_URL = 'http://localhost:3000';
const ENV = {
  PUBLIC_URL,
  GOOGLE_CLIENT_ID: 'g-id',
  GOOGLE_CLIENT_SECRET: 'g-secret',
  X_CLIENT_ID: 'x-id',
  X_CLIENT_SECRET: 'x-secret',
  TELEGRAM_CLIENT_ID: '123456789',
  TELEGRAM_CLIENT_SECRET: 'tg-secret',
};

// ------------------------------------------------------------------ the fake providers
const jwt = (claims: Record<string, unknown>) =>
  ['{"alg":"RS256"}', JSON.stringify(claims), 'signature'].map((p, i) => (i < 2 ? Buffer.from(p).toString('base64url') : p)).join('.');
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;

const fake = {
  challenges: new Map<string, string>(), // provider → code_challenge from the authorize URL
  person: {
    google: { sub: 'google-1', email: 'anna@gmail.com', email_verified: true, given_name: 'Anna' },
    x: { id: 'x-1', username: 'anna_x', name: 'Anna X' },
    telegram: { sub: 'tg-1', preferred_username: 'anna_tg', name: 'Anna T' },
  },
  telegramAudience: '123456789',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const basic = (id: string, secret: string) => `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;

const socialFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  const headers = new Headers(init?.headers);
  const form = new URLSearchParams(String(init?.body ?? ''));
  const codeOk = (provider: string, redirect: string) =>
    form.get('code') === 'good-code' &&
    form.get('redirect_uri') === `${PUBLIC_URL}/api/auth/${redirect}/callback` &&
    pkceChallenge(form.get('code_verifier') ?? '') === fake.challenges.get(provider);

  if (url === 'https://oauth2.googleapis.com/token') {
    if (form.get('client_secret') !== 'g-secret' || !codeOk('google', 'google')) return json({ error: 'invalid_grant' }, 400);
    return json({ access_token: 'g-at', id_token: jwt({ iss: 'https://accounts.google.com', aud: 'g-id', exp: inAnHour(), ...fake.person.google }) });
  }
  if (url === 'https://api.x.com/2/oauth2/token') {
    if (headers.get('authorization') !== basic('x-id', 'x-secret') || !codeOk('x', 'x')) return json({ error: 'invalid_request' }, 400);
    return json({ access_token: 'x-at', token_type: 'bearer' });
  }
  if (url === 'https://api.x.com/2/users/me') {
    if (headers.get('authorization') !== 'Bearer x-at') return json({ title: 'Unauthorized' }, 401);
    return json({ data: fake.person.x });
  }
  if (url === 'https://oauth.telegram.org/token') {
    if (headers.get('authorization') !== basic('123456789', 'tg-secret') || !codeOk('telegram', 'telegram')) return json({ error: 'invalid_grant' }, 400);
    return json({
      access_token: 'tg-at',
      id_token: jwt({ iss: 'https://oauth.telegram.org', aud: fake.telegramAudience, exp: inAnHour(), ...fake.person.telegram }),
    });
  }
  throw new Error(`Unexpected request to ${url}`);
}) as typeof fetch;

// ------------------------------------------------------------------ a tiny "browser"
let r: Running;

/** Keeps cookies like a browser and does not follow redirects, so we can look at them. */
class Browser {
  cookies = new Map<string, string>();
  cookieHeader = () => [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');

  async go(path: string, init: RequestInit = {}): Promise<Response> {
    const res = await fetch(`${r.url}${path}`, {
      ...init,
      redirect: 'manual',
      headers: { ...(init.headers as Record<string, string>), cookie: this.cookieHeader() },
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const [name, ...rest] = pair!.split('=');
      const value = rest.join('=');
      if (!value || /Expires=Thu, 01 Jan 1970/i.test(c) || /Max-Age=0/i.test(c)) this.cookies.delete(name!);
      else this.cookies.set(name!, value);
    }
    return res;
  }

  post(path: string, body: unknown) {
    return this.go(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }

  async me(): Promise<{ login: string } | null> {
    return ((await (await this.go('/api/auth/me')).json()) as { user: { login: string } | null }).user;
  }

  /** start → (the provider approves) → callback. Returns where we were sent at the end. */
  async signIn(provider: string, opts: { mode?: 'link'; code?: string; tamperState?: boolean; error?: string } = {}) {
    const start = await this.go(`/api/auth/${provider}/start${opts.mode ? '?mode=link' : ''}`);
    expect(start.status).toBe(302);
    const authorize = new URL(start.headers.get('location')!);
    fake.challenges.set(provider, authorize.searchParams.get('code_challenge')!);
    const state = opts.tamperState ? 'forged-state' : authorize.searchParams.get('state')!;
    const query = opts.error ? `error=${opts.error}&state=${state}` : `code=${opts.code ?? 'good-code'}&state=${state}`;
    const back = await this.go(`/api/auth/${provider}/callback?${query}`);
    expect(back.status).toBe(302);
    return { authorize, location: back.headers.get('location')! };
  }
}

beforeAll(async () => {
  await resetDatabase();
  r = await startApp({ env: ENV, socialFetch });
});
afterAll(() => r.close());
beforeEach(() => {
  fake.telegramAudience = '123456789';
});

describe('starting a sign-in', () => {
  it('lists only configured providers', async () => {
    expect(await (await fetch(`${r.url}/api/auth/providers`)).json()).toEqual({ providers: ['google', 'x', 'telegram'] });
    const none = await startApp({ env: { PUBLIC_URL } });
    expect(await (await fetch(`${none.url}/api/auth/providers`)).json()).toEqual({ providers: [] });
    const res = await fetch(`${none.url}/api/auth/google/start`, { redirect: 'manual' });
    expect(res.headers.get('location')).toBe('/?auth_error=disabled');
    await none.close();
  });

  it('sends the browser to the provider with state and a PKCE challenge', async () => {
    const b = new Browser();
    const res = await b.go('/api/auth/google/start');
    const url = new URL(res.headers.get('location')!);
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: 'g-id',
      redirect_uri: `${PUBLIC_URL}/api/auth/google/callback`,
      scope: 'openid email profile',
      code_challenge_method: 'S256',
    });
    expect(url.searchParams.get('state')!.length).toBeGreaterThan(30);
    expect(url.searchParams.get('client_secret')).toBeNull(); // the secret never goes through the browser
    const flowCookie = res.headers.getSetCookie().find((c) => c.startsWith('oauth_flow='))!;
    expect(flowCookie).toMatch(/HttpOnly/i);
    expect(flowCookie).toMatch(/SameSite=Lax/i);
  });
});

describe('first sign-in creates an account after picking a login', () => {
  it('Google: suggests a login, keeps the verified e-mail, next time logs straight in', async () => {
    const b = new Browser();
    expect((await b.signIn('google')).location).toBe('/?signup=google');
    expect(await b.me()).toBeNull(); // not logged in until a login is chosen

    const pending = await (await b.go('/api/auth/social/pending')).json();
    expect(pending).toEqual({ provider: 'google', suggestedLogin: 'Anna' });

    expect((await b.post('/api/auth/social/complete', { login: 'system' })).status).toBe(400); // rules still apply
    const done = await b.post('/api/auth/social/complete', { login: 'Anna' });
    expect(done.status).toBe(201);
    expect(await b.me()).toMatchObject({ login: 'Anna' });

    const again = new Browser();
    expect((await again.signIn('google')).location).toBe('/');
    expect(await again.me()).toMatchObject({ login: 'Anna' });

    // a social account has no password, so password login never works for it
    const pw = await again.post('/api/auth/login', { login: 'anna@gmail.com', password: 'anything-at-all' });
    expect(pw.status).toBe(401);
  });

  it('X: reads the user from /2/users/me', async () => {
    const b = new Browser();
    expect((await b.signIn('x')).location).toBe('/?signup=x');
    expect((await (await b.go('/api/auth/social/pending')).json()).suggestedLogin).toBe('anna_x');
    expect((await b.post('/api/auth/social/complete', { login: 'anna_x' })).status).toBe(201);
  });

  it('Telegram: OpenID Connect, and the ID token must be meant for our bot', async () => {
    fake.telegramAudience = '999'; // a token issued for some other bot
    expect((await new Browser().signIn('telegram')).location).toBe('/?auth_error=provider');

    fake.telegramAudience = '123456789';
    const b = new Browser();
    expect((await b.signIn('telegram')).location).toBe('/?signup=telegram');
    expect((await (await b.go('/api/auth/social/pending')).json()).suggestedLogin).toBe('anna_tg');
  });

  it('suggests a free login when the name is taken', async () => {
    const b = new Browser();
    fake.person.telegram = { sub: 'tg-2', preferred_username: 'Anna', name: 'Anna' };
    await b.signIn('telegram');
    expect((await (await b.go('/api/auth/social/pending')).json()).suggestedLogin).toBe('Anna2');
    expect((await b.post('/api/auth/social/complete', { login: 'Anna' })).status).toBe(409);
  });
});

describe('protection', () => {
  it('rejects a forged state, a missing flow, a cancelled sign-in and a bad code', async () => {
    expect((await new Browser().signIn('google', { tamperState: true })).location).toBe('/?auth_error=expired');
    expect((await new Browser().signIn('google', { error: 'access_denied' })).location).toBe('/?auth_error=cancelled');
    expect((await new Browser().signIn('google', { code: 'stolen-code' })).location).toBe('/?auth_error=provider');
    // a callback the browser never started (e.g. a link someone sent you)
    const res = await fetch(`${r.url}/api/auth/google/callback?code=good-code&state=x`, { redirect: 'manual' });
    expect(res.headers.get('location')).toBe('/?auth_error=expired');
  });

  it('a flow started for one provider cannot be finished by another', async () => {
    const b = new Browser();
    const start = await b.go('/api/auth/google/start');
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    const res = await b.go(`/api/auth/x/callback?code=good-code&state=${state}`);
    expect(res.headers.get('location')).toBe('/?auth_error=expired');
  });

  it('does NOT log into an existing account just because the e-mail matches (pre-account takeover)', async () => {
    // an attacker registers the victim's e-mail with a password of their own...
    const attacker = await register(r.url, 'attacker');
    await new Browser().post('/api/auth/logout', {});
    fake.person.google = { sub: 'google-victim', email: 'attacker@test.dev', email_verified: true, given_name: 'Victim' };
    // ...then the real owner of that e-mail signs in with Google
    const victim = new Browser();
    expect((await victim.signIn('google')).location).toBe('/?signup=google'); // a new account, not "attacker"
    await victim.post('/api/auth/social/complete', { login: 'victim' });
    expect(await victim.me()).toMatchObject({ login: 'victim' });
    expect(attacker.user.login).toBe('attacker');
  });
});

describe('connecting providers to an existing account', () => {
  it('links X to a logged-in password user; X sign-in then opens that account', async () => {
    fake.person.x = { id: 'x-bob', username: 'bobby', name: 'Bob' };
    const bob = new Browser();
    await bob.post('/api/auth/register', { login: 'bob', email: 'bob@test.dev', password: 'password123' });
    expect((await bob.signIn('x', { mode: 'link' })).location).toBe('/?linked=x');
    expect(await (await bob.go('/api/auth/identities')).json()).toEqual({ connected: ['x'] });

    const fresh = new Browser();
    expect((await fresh.signIn('x')).location).toBe('/');
    expect(await fresh.me()).toMatchObject({ login: 'bob' });
  });

  it('needs a logged-in user, and an account can belong to only one user', async () => {
    expect((await new Browser().signIn('x', { mode: 'link' })).location).toBe('/?auth_error=login_required');

    const carol = new Browser();
    await carol.post('/api/auth/register', { login: 'carol', email: 'carol@test.dev', password: 'password123' });
    // fake.person.x is still bob's X account
    expect((await carol.signIn('x', { mode: 'link' })).location).toBe('/?auth_error=taken');
  });
});
