import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChatMessage, Result } from '../../src/shared/types.ts';
import { call, connect, nextEvent, waitFor, register, resetDatabase, setRole, startApp, type Running, type TestSocket } from './helpers.ts';

let r: Running;
let guest: TestSocket;
let alice: TestSocket; // user
let bob: TestSocket; // user
let mod: TestSocket; // moderator
let admin: TestSocket;
let ids: Record<string, number>;

beforeAll(async () => {
  await resetDatabase();
  r = await startApp();
  const a = await register(r.url, 'alice');
  const b = await register(r.url, 'bob');
  const m = await register(r.url, 'mia');
  const ad = await register(r.url, 'adam');
  await setRole('mia', 'moderator');
  await setRole('adam', 'admin');
  ids = { alice: a.user.id, bob: b.user.id, mia: m.user.id, adam: ad.user.id };
  guest = (await connect(r.url)).socket;
  alice = (await connect(r.url, a.cookie)).socket;
  bob = (await connect(r.url, b.cookie)).socket;
  mod = (await connect(r.url, m.cookie)).socket;
  admin = (await connect(r.url, ad.cookie)).socket;
});
afterAll(async () => {
  for (const s of [guest, alice, bob, mod, admin]) s.disconnect();
  await r.close();
});

const send = (s: TestSocket, text: unknown) => call(s, 'chat:send', text as string) as Promise<Result>;

describe('sending messages', () => {
  it('guests cannot write', async () => {
    expect(await send(guest, 'hello')).toEqual({ ok: false, error: 'Log in to use the chat' });
  });

  it('the author always comes from the session, never from the message', async () => {
    const received = nextEvent(bob, 'chat:message');
    // v1 trusted data.login — here the payload is only the text
    expect(await send(alice, { login: 'adam', message: 'I am admin' })).toMatchObject({ ok: false });
    expect(await send(alice, 'hi bob')).toEqual({ ok: true });
    const msg = await received;
    expect(msg.author).toEqual({ id: ids.alice, login: 'alice', role: 'user' });
    expect(msg.text).toBe('hi bob');
  });

  it('stores HTML as plain text (the browser renders it as text)', async () => {
    const received = nextEvent(bob, 'chat:message');
    await send(alice, '<img src=x onerror=alert(1)> "quotes" are fine');
    expect((await received).text).toBe('<img src=x onerror=alert(1)> "quotes" are fine');
  });

  it('rejects empty and too long messages', async () => {
    expect(await send(alice, '   ')).toMatchObject({ ok: false });
    expect(await send(alice, 'x'.repeat(501))).toMatchObject({ ok: false });
  });

  it('limits flooding', async () => {
    const results: Result[] = [];
    for (let i = 0; i < 6; i++) results.push(await send(bob, `spam ${i}`));
    expect(results.slice(0, 5).every((x) => x.ok)).toBe(true);
    expect(results[5]).toEqual({ ok: false, error: 'You are sending messages too fast' });
  });
});

describe('moderation', () => {
  let aliceMessage: ChatMessage;

  beforeAll(async () => {
    const received = nextEvent(mod, 'chat:message');
    await send(alice, 'delete me');
    aliceMessage = await received;
  });

  it('plain users cannot delete or ban', async () => {
    expect(await call(bob, 'chat:delete', aliceMessage.id)).toEqual({ ok: false, error: 'Only moderators can do that' });
    expect(await call(bob, 'mod:ban', { userId: ids.alice!, reason: 'x', minutes: 5 })).toMatchObject({ ok: false });
  });

  it('a moderator deletes a message for everyone (soft delete)', async () => {
    const gone = nextEvent(alice, 'chat:deleted');
    expect(await call(mod, 'chat:delete', aliceMessage.id)).toEqual({ ok: true });
    expect(await gone).toBe(aliceMessage.id);
    const { history, socket } = await connect(r.url);
    socket.disconnect();
    expect(history.find((m) => m.id === aliceMessage.id)).toBeUndefined();
  });

  it('a moderator cannot ban an admin or another moderator', async () => {
    expect(await call(mod, 'mod:ban', { userId: ids.adam!, reason: 'x', minutes: 5 })).toEqual({
      ok: false,
      error: 'You cannot ban users with your role or higher',
    });
    expect(await call(mod, 'mod:ban', { userId: ids.mia!, reason: 'x', minutes: 5 })).toMatchObject({ ok: false });
  });

  it('a banned user can not write until unbanned, and everyone sees a system notice', async () => {
    const notice = nextEvent(bob, 'chat:message');
    const personal = nextEvent(alice, 'notice');
    expect(await call(mod, 'mod:ban', { userId: ids.alice!, reason: 'spam', minutes: 60 })).toEqual({ ok: true });
    const n = await notice;
    expect(n.author).toBeNull();
    expect(n.text).toContain('alice was banned by mia for 1 hour(s). Reason: spam');
    await personal;

    const res = await send(alice, 'can I talk?');
    expect(res.ok).toBe(false);
    expect((res as { error: string }).error).toBe('You are banned from the chat for 1 hour more. Reason: spam');

    expect(await call(admin, 'mod:unban', ids.alice!)).toEqual({ ok: true });
    expect(await send(alice, 'thanks!')).toEqual({ ok: true });
  });

  it('a demoted moderator loses their powers immediately, without reconnecting', async () => {
    await setRole('mia', 'user');
    expect(await call(mod, 'mod:ban', { userId: ids.bob!, reason: 'x', minutes: 5 })).toEqual({
      ok: false,
      error: 'Only moderators can do that',
    });
  });
});

describe('presence', () => {
  it('counts guests and logged-in users, one entry per user even with many tabs', async () => {
    const extra = await connect(r.url); // a second guest
    const update = waitFor(guest, 'presence:update', (p) => p.online.some((u) => u.login === 'erin'));
    const second = await connect(r.url, (await register(r.url, 'erin')).cookie);
    const p = await update;
    expect(p.online.map((u) => u.login)).toContain('erin');
    expect(p.online.filter((u) => u.login === 'alice')).toHaveLength(1);
    expect(p.guests).toBeGreaterThanOrEqual(2);
    extra.socket.disconnect();
    second.socket.disconnect();
  });
});
