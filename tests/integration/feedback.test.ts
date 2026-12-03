import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MailMessage } from '../../src/server/modules/feedback/mailer.ts';
import { TEST_DATABASE_URL, register, resetDatabase, startApp, type Running } from './helpers.ts';
import { createPool } from '../../src/server/db/pool.ts';

const sent: MailMessage[] = [];
let failNext = false;
let r: Running;
const db = createPool(TEST_DATABASE_URL);

const post = (body: unknown, cookie?: string) =>
  fetch(`${r.url}/api/feedback`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

beforeAll(async () => {
  await resetDatabase();
  r = await startApp({
    mailer: {
      async send(m) {
        if (failNext) {
          failNext = false;
          throw new Error('SMTP is down');
        }
        sent.push(m);
      },
    },
  });
});
afterAll(async () => {
  await r.close();
  await db.end();
});

describe('feedback', () => {
  it('a guest message is saved and e-mailed, with the given reply address', async () => {
    const res = await post({ category: 'bug', message: 'The volume slider jumps on my phone', contactEmail: 'guest@test.dev', language: 'pl' });
    expect(res.status).toBe(200);
    const mail = sent.at(-1)!;
    expect(mail.subject).toBe('[Weather Radio] Bug report from a guest');
    expect(mail.replyTo).toBe('guest@test.dev');
    expect(mail.text).toContain('The volume slider jumps on my phone');
    expect(mail.text).toContain('Language: pl');
    const { rows } = await db.query('SELECT category, emailed_at FROM feedback ORDER BY id DESC LIMIT 1');
    expect(rows[0].category).toBe('bug');
    expect(rows[0].emailed_at).not.toBeNull();
  });

  it("a logged-in user's account e-mail becomes the reply address", async () => {
    const { cookie } = await register(r.url, 'vlad');
    await post({ category: 'suggestion', message: 'Please add a dark night theme' }, cookie);
    const mail = sent.at(-1)!;
    expect(mail.subject).toBe('[Weather Radio] Suggestion from vlad');
    expect(mail.replyTo).toBe('vlad@test.dev');
  });

  it('rejects empty, too long and unknown input', async () => {
    expect((await post({ category: 'bug', message: 'hi' })).status).toBe(400);
    expect((await post({ category: 'bug', message: 'x'.repeat(2001) })).status).toBe(400);
    expect((await post({ category: 'spam', message: 'hello there' })).status).toBe(400);
    expect((await post({ category: 'bug', message: 'hello there', contactEmail: 'not-an-email' })).status).toBe(400);
  });

  it('keeps the message even if e-mail fails', async () => {
    const { cookie } = await register(r.url, 'erin');
    failNext = true;
    expect((await post({ category: 'other', message: 'Mail server is down but I still count' }, cookie)).status).toBe(200);
    const { rows } = await db.query('SELECT message, emailed_at FROM feedback ORDER BY id DESC LIMIT 1');
    expect(rows[0]).toEqual({ message: 'Mail server is down but I still count', emailed_at: null });
  });

  it('limits how many messages one person can send', async () => {
    const { cookie } = await register(r.url, 'flooder');
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await post({ category: 'other', message: `message number ${i}` }, cookie)).status);
    expect(codes).toEqual([200, 200, 200, 429]);
  });
});
