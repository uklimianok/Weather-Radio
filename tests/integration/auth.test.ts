import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { register, resetDatabase, startApp, type Running } from './helpers.ts';

let r: Running;
const post = (path: string, body: unknown, cookie?: string) =>
  fetch(`${r.url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
const me = async (cookie?: string) =>
  ((await (await fetch(`${r.url}/api/auth/me`, { headers: cookie ? { cookie } : {} })).json()) as { user: unknown }).user;

beforeAll(async () => {
  await resetDatabase();
  r = await startApp();
});
afterAll(() => r.close());

describe('registration', () => {
  it('creates the user, logs them in with an httpOnly cookie', async () => {
    const res = await post('/api/auth/register', { login: 'Alice', email: 'alice@test.dev', password: 'password123' });
    expect(res.status).toBe(201);
    const setCookie = res.headers.getSetCookie()[0]!;
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(await me(setCookie.split(';')[0])).toEqual({ id: expect.any(Number), login: 'Alice', role: 'user' });
  });

  it('treats logins and e-mails case-insensitively', async () => {
    const a = await post('/api/auth/register', { login: 'ALICE', email: 'other@test.dev', password: 'password123' });
    expect(a.status).toBe(409);
    const b = await post('/api/auth/register', { login: 'alice2', email: 'ALICE@test.dev', password: 'password123' });
    expect(b.status).toBe(409);
  });

  it('validates on the server — there is no "checks passed" flag to fake', async () => {
    for (const body of [
      { login: 'ab', email: 'x@test.dev', password: 'password123' },
      { login: '<script>', email: 'x@test.dev', password: 'password123' },
      { login: 'system', email: 'x@test.dev', password: 'password123' },
      { login: 'bob', email: 'not-an-email', password: 'password123' },
      { login: 'bob', email: 'x@test.dev', password: 'short' },
      { login: 'bob', email: 'x@test.dev', password: 'password123', role: 'admin', checksPassed: true },
    ]) {
      const res = await post('/api/auth/register', body);
      if (body.role) {
        // extra fields are ignored: the new user is a plain user
        expect(res.status).toBe(201);
        expect(((await res.json()) as { user: { role: string } }).user.role).toBe('user');
      } else {
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
    }
  });
});

describe('brute-force protection', () => {
  it('blocks an IP after too many login attempts', async () => {
    const strict = await startApp({ authAttemptsPerMinute: 3 });
    const attempt = () =>
      fetch(`${strict.url}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ login: 'alice', password: 'guess' }),
      });
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await attempt()).status);
    await strict.close();
    expect(codes).toEqual([401, 401, 401, 429]);
  });
});

describe('login and logout', () => {
  it('logs in with login or e-mail', async () => {
    expect((await post('/api/auth/login', { login: 'alice', password: 'password123' })).status).toBe(200);
    expect((await post('/api/auth/login', { login: 'Alice@Test.dev', password: 'password123' })).status).toBe(200);
  });

  it('gives the same answer for a wrong password and an unknown login', async () => {
    const wrong = await post('/api/auth/login', { login: 'alice', password: 'nope-nope' });
    const unknown = await post('/api/auth/login', { login: 'nobody', password: 'nope-nope' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrong.json()).toEqual(await unknown.json());
  });

  it('logout kills the session on the server, not just in the browser', async () => {
    const { cookie } = await register(r.url, 'carol');
    expect(await me(cookie)).not.toBeNull();
    await post('/api/auth/logout', {}, cookie);
    expect(await me(cookie)).toBeNull();
  });

  it('ignores a forged or tampered cookie', async () => {
    const { cookie } = await register(r.url, 'dave');
    const [name, value] = cookie.split('=');
    expect(await me(`${name}=${value!.slice(0, -2)}xx`)).toBeNull();
    expect(await me('sid=made-up-token')).toBeNull();
  });
});
