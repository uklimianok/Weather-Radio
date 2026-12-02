// @vitest-environment happy-dom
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
      { id: 1, author: { ...user, login: '<b>x</b>' }, text: '<img src=x onerror="alert(1)"><script>alert(2)</script>', sentAt: new Date().toISOString() },
      null,
    );
    expect(el.querySelector('img, script, b')).toBeNull();
    expect(el.querySelector('.msg__text')!.textContent).toBe('<img src=x onerror="alert(1)"><script>alert(2)</script>');
  });

  it('shows moderation buttons only to people who may use them', () => {
    const msg = { id: 1, author: user, text: 'hi', sentAt: new Date().toISOString() };
    expect(renderMessage(msg, user).querySelectorAll('.msg__actions button')).toHaveLength(0);
    expect(renderMessage(msg, mod).querySelectorAll('.msg__actions button')).toHaveLength(2); // delete + ban
    expect(canModerate(mod, admin)).toBe(false);
    expect(canModerate(admin, mod)).toBe(true);
    expect(canModerate(mod, mod)).toBe(true); // own messages
    expect(canModerate(null, user)).toBe(false);
  });
});
