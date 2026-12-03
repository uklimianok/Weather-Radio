import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STATION_IDS, type StationId } from '../../src/shared/stations.ts';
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

const send = (s: TestSocket, text: unknown, room: string = 'rain') =>
  call(s, 'chat:send', { room, text } as { room: StationId; text: string }) as Promise<Result>;

describe('sending messages', () => {
  it('guests cannot write', async () => {
    expect(await send(guest, 'hello')).toMatchObject({ ok: false, error: 'Log in to use the chat' });
  });

  it('the author always comes from the session, never from the message', async () => {
    const received = nextEvent(bob, 'chat:message');
    // v1 trusted data.login — here the payload is only { room, text }
    expect(await send(alice, { login: 'adam', message: 'I am admin' })).toMatchObject({ ok: false });
    expect(await call(alice, 'chat:send', 'just a string' as never)).toMatchObject({ ok: false });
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
    // spread over all six rooms: the limit still counts them together
    for (let i = 0; i < 6; i++) results.push(await send(bob, `spam ${i}`, STATION_IDS[i % 6]));
    expect(results.slice(0, 5).every((x) => x.ok)).toBe(true);
    expect(results[5]).toMatchObject({ ok: false, error: 'You are sending messages too fast' });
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
    expect(await call(bob, 'chat:delete', aliceMessage.id)).toMatchObject({ ok: false, error: 'Only moderators can do that' });
    expect(await call(bob, 'mod:ban', { userId: ids.alice!, reason: 'x', minutes: 5 })).toMatchObject({ ok: false });
  });

  it('a moderator deletes a message for everyone (soft delete)', async () => {
    const gone = nextEvent(alice, 'chat:deleted');
    expect(await call(mod, 'chat:delete', aliceMessage.id)).toEqual({ ok: true });
    expect(await gone).toBe(aliceMessage.id);
    const { history, socket } = await connect(r.url);
    socket.disconnect();
    expect(Object.values(history).flat().find((m) => m.id === aliceMessage.id)).toBeUndefined();
  });

  it('a moderator cannot ban an admin or another moderator', async () => {
    expect(await call(mod, 'mod:ban', { userId: ids.adam!, reason: 'x', minutes: 5 })).toMatchObject({
      ok: false,
      code: 'err.cannotBanHigher', // the browser translates by this code
      error: 'You cannot ban users with your role or higher',
    });
    expect(await call(mod, 'mod:ban', { userId: ids.mia!, reason: 'x', minutes: 5 })).toMatchObject({ ok: false });
  });

  it('a banned user can not write until unbanned, and everyone sees a system notice', async () => {
    const notice = nextEvent(bob, 'chat:message');
    const personal = nextEvent(alice, 'notice');
    expect(await call(mod, 'mod:ban', { userId: ids.alice!, reason: 'spam', minutes: 60, room: 'storm' })).toEqual({ ok: true });
    const n = await notice;
    expect(n.author).toBeNull();
    expect(n.room).toBe('storm'); // the notice goes to the room the moderator chose
    expect(n.text).toBe('alice was banned by mia for 1 hour. Reason: spam');
    // …and what happened, so every reader can see it in their own language
    expect(n.system).toEqual({ code: 'sys.banned', params: { target: 'alice', mod: 'mia', duration: 60, reason: 'spam' } });
    expect(await personal).toBe('notice.banned');

    const res = await send(alice, 'can I talk?');
    expect(res.ok).toBe(false);
    // the ban covers every room
    expect((await send(alice, 'maybe here?', 'moon')).ok).toBe(false);
    expect((res as { error: string }).error).toBe('You are banned from the chat for 1 hour more. Reason: spam');

    expect(await call(admin, 'mod:unban', { userId: ids.alice! })).toEqual({ ok: true });
    expect(await send(alice, 'thanks!')).toEqual({ ok: true });
  });

  it('a demoted moderator loses their powers immediately, without reconnecting', async () => {
    await setRole('mia', 'user');
    expect(await call(mod, 'mod:ban', { userId: ids.bob!, reason: 'x', minutes: 5 })).toMatchObject({
      ok: false,
      error: 'Only moderators can do that',
    });
  });
});

describe('rooms', () => {
  it('every message belongs to one room, and history is grouped by room', async () => {
    // spaced out so the flood limit from the other tests does not interfere
    const carol = await register(r.url, 'carol');
    const c = (await connect(r.url, carol.cookie)).socket;
    const got = nextEvent(bob, 'chat:message');
    expect(await send(c, 'storm is coming', 'storm')).toEqual({ ok: true });
    expect((await got).room).toBe('storm');
    expect(await send(c, 'good night', 'moon')).toEqual({ ok: true });

    const { history, socket } = await connect(r.url);
    socket.disconnect();
    c.disconnect();
    expect(Object.keys(history).sort()).toEqual([...STATION_IDS].sort());
    expect(history.storm.map((m) => m.text)).toContain('storm is coming');
    expect(history.moon.map((m) => m.text)).toContain('good night');
    expect(history.sun.map((m) => m.text)).not.toContain('storm is coming');
    for (const [room, messages] of Object.entries(history)) {
      for (const m of messages) expect(m.room).toBe(room);
    }
  });

  it('replies quote the original (without formatting) and must stay in its room', async () => {
    const erin = await register(r.url, 'erin2');
    const e = (await connect(r.url, erin.cookie)).socket;
    const f = (await connect(r.url, (await register(r.url, 'frank')).cookie)).socket; // fresh flood limit
    const firstSeen = nextEvent(guest, 'chat:message');
    await send(e, '[b]Who[/b] likes [rainbow]rain[/rainbow]?', 'rain');
    const original = await firstSeen;

    const replySeen = nextEvent(guest, 'chat:message');
    expect(await call(f, 'chat:send', { room: 'rain', text: 'me!', replyTo: original.id })).toEqual({ ok: true });
    const reply = await replySeen;
    // erin2 is a regular user: her tags are not formatting, so the quote keeps them
    expect(original.formatted).toBe(false);
    expect(reply.replyTo).toEqual({ id: original.id, author: 'erin2', text: '[b]Who[/b] likes [rainbow]rain[/rainbow]?' });

    // a reply cannot jump to another room, or point at nothing
    expect(await call(f, 'chat:send', { room: 'sun', text: 'x', replyTo: original.id })).toMatchObject({
      ok: false,
      error: 'The message you are replying to is no longer here',
    });
    expect(await call(f, 'chat:send', { room: 'rain', text: 'x', replyTo: 999999 })).toMatchObject({ ok: false });

    // after the original is deleted, the quote says so
    await setRole('adam', 'admin');
    expect(await call(admin, 'chat:delete', original.id)).toEqual({ ok: true });
    const { history, socket } = await connect(r.url);
    socket.disconnect();
    expect(history.rain.find((m) => m.id === reply.id)!.replyTo).toEqual({ id: original.id, author: 'erin2', text: null });
    expect(await call(f, 'chat:send', { room: 'rain', text: 'too late', replyTo: original.id })).toMatchObject({ ok: false });
    e.disconnect();
    f.disconnect();
  });

  it('only moderators and admins get formatting, decided by the server', async () => {
    const seen = nextEvent(guest, 'chat:message');
    expect(await send(admin, '[b]Welcome[/b] 🎵', 'sun')).toEqual({ ok: true });
    const fromAdmin = await seen;
    expect(fromAdmin.formatted).toBe(true);

    const g = await register(r.url, 'gina');
    const gs = (await connect(r.url, g.cookie)).socket;
    const seen2 = nextEvent(guest, 'chat:message');
    // a regular user cannot switch formatting on, whatever the payload says
    expect(await call(gs, 'chat:send', { room: 'sun', text: '[b]me too[/b] 😀', formatted: true } as never)).toEqual({ ok: true });
    expect((await seen2).formatted).toBe(false);

    // a reply quoting a formatted message gets the plain text
    const seen3 = nextEvent(guest, 'chat:message');
    await call(gs, 'chat:send', { room: 'sun', text: 'hi!', replyTo: fromAdmin.id });
    expect((await seen3).replyTo!.text).toBe('Welcome 🎵');
    gs.disconnect();
  });

  it('rejects a room that does not exist', async () => {
    const dave = await register(r.url, 'dave');
    const d = (await connect(r.url, dave.cookie)).socket;
    expect(await send(d, 'hello?', 'basement')).toMatchObject({ ok: false, error: 'Unknown chat room' });
    d.disconnect();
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
