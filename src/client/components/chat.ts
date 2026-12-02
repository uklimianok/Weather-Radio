import { ROLE_RANK, type ChatMessage, type PublicUser } from '../../shared/types.ts';
import { CHAT_MAX_LENGTH } from '../../shared/validation.ts';
import { append, byId, clear, h } from '../lib/dom.ts';
import { chatTime } from '../lib/format.ts';
import { icon } from '../lib/icons.ts';
import { socket } from '../lib/socket.ts';
import { store } from '../lib/store.ts';
import { toast } from '../lib/toast.ts';
import { confirmDialog, openAuthDialog, openBanDialog } from './dialogs.ts';

/** Can `me` moderate content written by `author`? (The server checks this again.) */
export function canModerate(me: PublicUser | null, author: PublicUser | null): boolean {
  if (!me || ROLE_RANK[me.role] < ROLE_RANK.moderator || !author) return false;
  return author.id === me.id || ROLE_RANK[author.role] < ROLE_RANK[me.role];
}

/**
 * Builds one message. Every piece of user text goes in as a text node,
 * so "<img src=x onerror=alert(1)>" is shown as those characters, not run.
 */
export function renderMessage(m: ChatMessage, me: PublicUser | null): HTMLElement {
  const author = m.author;
  const actions = h('div', { class: 'msg__actions' });

  if (author && canModerate(me, author)) {
    append(
      actions,
      h(
        'button',
        {
          class: 'icon-btn icon-btn--sm',
          title: 'Delete message',
          'aria-label': 'Delete message',
          onclick: async () => {
            if (await confirmDialog('Delete message', `Delete this message by ${author.login}?`, 'Delete')) {
              socket.emit('chat:delete', m.id, (r) => !r.ok && toast(r.error, 'error'));
            }
          },
        },
        icon('trash', 'icon icon--sm'),
      ),
      author.id !== me?.id &&
        h(
          'button',
          { class: 'icon-btn icon-btn--sm', title: `Ban ${author.login}`, 'aria-label': `Ban ${author.login}`, onclick: () => openBanDialog(author) },
          icon('ban', 'icon icon--sm'),
        ),
    );
  }

  return h(
    'li',
    {
      class: `msg ${author ? `msg--${author.role}` : 'msg--system'} ${author && author.id === me?.id ? 'msg--mine' : ''}`,
      'data-id': m.id,
    },
    h(
      'div',
      { class: 'msg__meta' },
      h('span', { class: `msg__author role--${author?.role ?? 'system'}` }, author?.login ?? 'System'),
      author && author.role !== 'user' && h('span', { class: 'badge' }, author.role),
      h('time', { datetime: m.sentAt }, chatTime(m.sentAt)),
      actions,
    ),
    h('p', { class: 'msg__text' }, m.text),
  );
}

export function mountChat(): void {
  const root = byId('chat');
  const list = h('ol', { class: 'messages', 'aria-live': 'polite' });
  const textarea = h('textarea', { rows: 2, maxlength: CHAT_MAX_LENGTH, placeholder: 'Say something nice…', 'aria-label': 'Message' });
  const counter = h('span', { class: 'composer__count' });
  const sendBtn = h('button', { class: 'icon-btn icon-btn--accent', type: 'submit', 'aria-label': 'Send' }, icon('send'));
  const composer = h('form', { class: 'composer' }, textarea, h('div', { class: 'composer__side' }, sendBtn, counter));
  const guestBar = h(
    'div',
    { class: 'composer composer--guest' },
    h('span', {}, 'Log in to join the conversation.'),
    h('button', { class: 'btn btn--primary btn--sm', onclick: () => openAuthDialog('login') }, 'Log in'),
  );

  root.append(h('div', { class: 'chat__head' }, h('h2', {}, 'Chat')), list, composer, guestBar);

  let messages: ChatMessage[] = [];

  const nearBottom = () => list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const scrollDown = () => (list.scrollTop = list.scrollHeight);

  function renderAll(): void {
    const me = store.get().user;
    clear(list);
    if (messages.length === 0) list.append(h('li', { class: 'messages__empty' }, 'No messages yet. Be the first!'));
    for (const m of messages) list.append(renderMessage(m, me));
    scrollDown();
  }

  function updateCounter(): void {
    const n = textarea.value.length;
    counter.textContent = `${n}/${CHAT_MAX_LENGTH}`;
    counter.classList.toggle('composer__count--warn', n > CHAT_MAX_LENGTH * 0.9);
  }

  function send(): void {
    const text = textarea.value.trim();
    if (!text) return;
    sendBtn.disabled = true;
    socket.emit('chat:send', text, (r) => {
      sendBtn.disabled = false;
      if (r.ok) {
        textarea.value = '';
        updateCounter();
      } else {
        toast(r.error, 'error');
      }
      textarea.focus();
    });
  }

  composer.addEventListener('submit', (e) => {
    e.preventDefault();
    send();
  });
  textarea.addEventListener('keydown', (e) => {
    // Enter sends, Shift+Enter makes a new line
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });
  textarea.addEventListener('input', updateCounter);
  updateCounter();

  socket.on('chat:history', (history) => {
    messages = history;
    renderAll();
  });
  socket.on('chat:message', (m) => {
    const stick = nearBottom() || m.author?.id === store.get().user?.id;
    messages.push(m);
    if (messages.length > 300) messages.shift();
    list.querySelector('.messages__empty')?.remove();
    list.append(renderMessage(m, store.get().user));
    if (list.children.length > 300) list.firstElementChild?.remove();
    if (stick) scrollDown();
  });
  socket.on('chat:deleted', (id) => {
    messages = messages.filter((m) => m.id !== id);
    list.querySelector(`[data-id="${id}"]`)?.remove();
  });

  store.watch(['user'], ({ user }) => {
    composer.hidden = !user;
    guestBar.hidden = !!user;
    renderAll(); // moderator buttons depend on who is logged in
  });
}
