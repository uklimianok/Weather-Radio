// @vitest-environment happy-dom
import type { PublicUser } from '../../src/shared/types.ts';
import { describe, expect, it, vi } from 'vitest';

// The real module opens a WebSocket on import; the render code only needs emit().
vi.mock('../../src/client/lib/socket.ts', () => ({ socket: { emit: vi.fn(), on: vi.fn() }, reconnectSocket: vi.fn() }));

const { renderMessage, canModerate } = await import('../../src/client/components/chat.ts');

const user = { id: 1, login: 'alice', role: 'user' as const };
const mod = { id: 2, login: 'mia', role: 'moderator' as const };
const admin = { id: 3, login: 'adam', role: 'admin' as const };

describe('chat rendering', () => {
  it('shows HTML in messages as text — no stored XSS', () => {
    const el = renderMessage(
      { id: 1, room: 'sun' as const, replyTo: null, formatted: true, author: { ...user, login: '<b>x</b>' }, text: '<img src=x onerror="alert(1)"><script>alert(2)</script>', sentAt: new Date().toISOString() },
      null,
    );
    expect(el.querySelector('img, script, b')).toBeNull();
    expect(el.querySelector('.msg__text')!.textContent).toBe('<img src=x onerror="alert(1)"><script>alert(2)</script>');
  });

  it('renders BB-code as fixed elements, and fake tags as text', () => {
    const el = renderMessage(
      { id: 2, room: 'sun', replyTo: null, formatted: true, author: user, sentAt: new Date().toISOString(),
        text: '[b]bold[/b] [color=red]red[/color] [color=red" onclick="alert(1)]x[/color] [rainbow]wow[/rainbow]' },
      null,
    );
    const text = el.querySelector('.msg__text')!;
    expect(text.querySelector('strong')!.textContent).toBe('bold');
    expect(text.querySelector('.fmt-color--red')!.textContent).toBe('red');
    expect(text.querySelector('.fmt-rainbow')!.textContent).toBe('wow');
    expect(text.textContent).toContain('[color=red" onclick="alert(1)]x[/color]');
    expect(text.querySelectorAll('[onclick], [style]')).toHaveLength(0);
  });

  it("shows a regular user's BB-code exactly as typed", () => {
    const el = renderMessage(
      { id: 3, room: 'sun', replyTo: null, formatted: false, author: user, sentAt: new Date().toISOString(), text: '[b]not bold[/b] 😀' },
      null,
    );
    expect(el.querySelector('.msg__text strong')).toBeNull();
    expect(el.querySelector('.msg__text')!.textContent).toBe('[b]not bold[/b] 😀');
  });

  it('groups messages and highlights replies to me', async () => {
    const { continues, repliesTo } = await import('../../src/client/components/chat.ts');
    const t0 = Date.parse('2026-12-03T12:00:00Z');
    const msg = (id: number, author: PublicUser, minutes: number, replyTo: null | { id: number; author: string; text: string } = null) => ({
      id, room: 'sun' as const, formatted: false, author, text: 'x', sentAt: new Date(t0 + minutes * 60_000).toISOString(), replyTo,
    });
    expect(continues(msg(1, user, 0), msg(2, user, 2))).toBe(true);
    expect(continues(msg(1, user, 0), msg(2, user, 6))).toBe(false); // too long after
    expect(continues(msg(1, user, 0), msg(2, mod, 1))).toBe(false); // someone else
    expect(continues(msg(1, user, 0), msg(2, user, 1, { id: 1, author: 'alice', text: 'x' }))).toBe(false); // a reply starts a new group
    expect(repliesTo(user, msg(3, mod, 0, { id: 1, author: 'alice', text: 'x' }))).toBe(true);
    expect(repliesTo(mod, msg(3, user, 0, { id: 1, author: 'alice', text: 'x' }))).toBe(false);
  });

  it('shows moderation buttons only to people who may use them', () => {
    const msg = { id: 1, room: 'sun' as const, replyTo: null, formatted: false, author: user, text: 'hi', sentAt: new Date().toISOString() };
    expect(renderMessage(msg, user).querySelectorAll('.msg__actions button')).toHaveLength(0);
    expect(renderMessage(msg, mod).querySelectorAll('.msg__actions button')).toHaveLength(2); // delete + ban
    expect(renderMessage(msg, mod, { onReply: () => {} }).querySelectorAll('.msg__actions button')).toHaveLength(3); // + reply
    expect(canModerate(mod, admin)).toBe(false);
    expect(canModerate(admin, mod)).toBe(true);
    expect(canModerate(mod, mod)).toBe(true); // own messages
    expect(canModerate(null, user)).toBe(false);
  });
});
