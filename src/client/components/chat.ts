// The chat: six rooms, named like the stations, shown as tabs.
// The chat is independent of the player. The last opened room is remembered
// in this browser, and a dot on a tab means "new messages in this room"
// (a red dot: someone replied to you there).

import { STATIONS, STATION_IDS, type StationId } from '../../shared/stations.ts';
import { parseBbcode, stripBbcode } from '../../shared/bbcode.ts';
import { ROLE_RANK, canFormat, type ChatHistory, type ChatMessage, type PublicUser } from '../../shared/types.ts';
import { CHAT_MAX_LENGTH } from '../../shared/validation.ts';
import { renderBbcode } from '../lib/bbcode-dom.ts';
import { append, byId, clear, h } from '../lib/dom.ts';
import { chatTime } from '../lib/format.ts';
import { failText, t, tCode } from '../lib/i18n.ts';
import { icon } from '../lib/icons.ts';
import { socket } from '../lib/socket.ts';
import { store } from '../lib/store.ts';
import { toast } from '../lib/toast.ts';
import { confirmDialog, openAuthDialog, openBanDialog } from './dialogs.ts';
import { createFormatToolbar } from './format-toolbar.ts';

const MAX_PER_ROOM = 300;
/** Messages by the same person within this time are grouped under one name. */
const GROUP_WINDOW_MS = 5 * 60 * 1000;
const COMPOSER_MAX_HEIGHT = 120;

/** Can `me` moderate content written by `author`? (The server checks this again.) */
export function canModerate(me: PublicUser | null, author: PublicUser | null): boolean {
  if (!me || ROLE_RANK[me.role] < ROLE_RANK.moderator || !author) return false;
  return author.id === me.id || ROLE_RANK[author.role] < ROLE_RANK[me.role];
}

/** Is `m` a direct continuation of `prev` (same author, shortly after, not a reply)? */
export function continues(prev: ChatMessage | undefined, m: ChatMessage): boolean {
  return (
    !!prev?.author &&
    !!m.author &&
    prev.author.id === m.author.id &&
    !m.replyTo &&
    Date.parse(m.sentAt) - Date.parse(prev.sentAt) < GROUP_WINDOW_MS
  );
}

/** Does `m` answer one of my messages? */
export function repliesTo(me: PublicUser | null, m: ChatMessage): boolean {
  return !!me && m.replyTo?.author === me.login && m.author?.id !== me.id;
}

export interface RenderOptions {
  /** hide the name and time: the previous message is by the same person */
  continued?: boolean;
  onReply?: (m: ChatMessage) => void;
  onJump?: (messageId: number) => void;
}

/**
 * Builds one message. User text becomes text nodes (and, for moderators'
 * messages, fixed elements from the BB-code parser), so
 * "<img src=x onerror=alert(1)>" is always shown as text.
 */
export function renderMessage(m: ChatMessage, me: PublicUser | null, opts: RenderOptions = {}): HTMLElement {
  const author = m.author;
  const actions = h('div', { class: 'msg__actions' });

  if (author && me && opts.onReply) {
    actions.append(
      h(
        'button',
        { class: 'icon-btn icon-btn--sm', title: t('chat.reply'), 'aria-label': t('chat.replyTo', { login: author.login }), onclick: () => opts.onReply!(m) },
        icon('reply', 'icon icon--sm'),
      ),
    );
  }
  if (author && canModerate(me, author)) {
    append(
      actions,
      h(
        'button',
        {
          class: 'icon-btn icon-btn--sm',
          title: t('chat.delete'),
          'aria-label': t('chat.delete'),
          onclick: async () => {
            if (await confirmDialog(t('chat.delete'), t('chat.deleteConfirm', { login: author.login }), t('chat.deleteButton'))) {
              socket.emit('chat:delete', m.id, (r) => !r.ok && toast(failText(r), 'error'));
            }
          },
        },
        icon('trash', 'icon icon--sm'),
      ),
      author.id !== me?.id &&
        h(
          'button',
          { class: 'icon-btn icon-btn--sm', title: t('chat.ban', { login: author.login }), 'aria-label': t('chat.ban', { login: author.login }), onclick: () => openBanDialog(author, m.room) },
          icon('ban', 'icon icon--sm'),
        ),
    );
  }

  const quote =
    m.replyTo &&
    h(
      'button',
      { class: 'msg__quote', type: 'button', title: t('chat.showOriginal'), onclick: () => opts.onJump?.(m.replyTo!.id) },
      icon('reply', 'icon icon--xs'),
      h('b', {}, m.replyTo.author ?? t('chat.system')),
      m.replyTo.text === null ? h('i', { class: 'muted' }, t('chat.deletedMessage')) : m.replyTo.text,
    );

  // Formatting only where the server allowed it (moderators/admins);
  // everyone else's text is shown exactly as typed — smileys are just text.
  // System messages carry a code, so each reader sees them in their own language.
  const text = h('p', { class: 'msg__text' });
  if (m.system) text.append(tCode(m.system.code, m.system.params, m.text));
  else text.append(m.formatted ? renderBbcode(m.text) : m.text);

  const classes = [
    'msg',
    author ? `msg--${author.role}` : 'msg--system',
    author && author.id === me?.id ? 'msg--mine' : '',
    opts.continued ? 'msg--cont' : '',
    repliesTo(me, m) ? 'msg--to-me' : '',
  ];

  return h(
    'li',
    { class: classes.filter(Boolean).join(' '), 'data-id': m.id, title: opts.continued ? chatTime(m.sentAt) : null },
    actions.childElementCount > 0 && actions,
    !opts.continued &&
      h(
        'div',
        { class: 'msg__meta' },
        h('span', { class: `msg__author role--${author?.role ?? 'system'}` }, author?.login ?? t('chat.system')),
        author && author.role !== 'user' && h('span', { class: 'badge' }, author.role),
        h('time', { datetime: m.sentAt }, chatTime(m.sentAt)),
      ),
    quote,
    text,
  );
}

const emptyRooms = (): ChatHistory =>
  Object.fromEntries(STATION_IDS.map((id) => [id, [] as ChatMessage[]])) as ChatHistory;

export function mountChat(): void {
  const root = byId('chat');

  let rooms = emptyRooms();
  const unread = Object.fromEntries(STATION_IDS.map((id) => [id, 0])) as Record<StationId, number>;
  const mentioned = new Set<StationId>();
  let active: StationId = store.get().settings.chatRoom;
  let replyingTo: ChatMessage | null = null;

  // ---------------------------------------------------------------- tabs
  const tabs = new Map<StationId, HTMLButtonElement>();
  const tabBar = h('div', { class: 'tabs', role: 'tablist', 'aria-label': t('chat.rooms') });
  for (const s of STATIONS) {
    const tab = h(
      'button',
      { class: 'tab', role: 'tab', id: `tab-${s.id}`, 'aria-controls': 'chat-messages', onclick: () => open(s.id) },
      icon(s.id, 'icon icon--sm'),
      h('span', { class: 'tab__title' }, t(`station.${s.id}`)),
    );
    tabs.set(s.id, tab);
    tabBar.append(tab);
  }
  tabBar.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = STATION_IDS.indexOf(active);
    const next = STATION_IDS[(i + (e.key === 'ArrowRight' ? 1 : STATION_IDS.length - 1)) % STATION_IDS.length]!;
    open(next);
    tabs.get(next)!.focus();
  });

  // ------------------------------------------------------------ composer
  const list = h('ol', { class: 'messages', id: 'chat-messages', role: 'tabpanel', 'aria-live': 'polite' });
  const textarea = h('textarea', { rows: 1, maxlength: CHAT_MAX_LENGTH, 'aria-label': t('chat.message') });
  const counter = h('span', { class: 'composer__count' });
  const toolbar = createFormatToolbar(textarea, () => onTextChange());
  toolbar.append(counter);
  const sendBtn = h('button', { class: 'icon-btn icon-btn--accent', type: 'submit', 'aria-label': t('chat.send') }, icon('send'));

  const replyWho = h('b', {});
  const replySnippet = h('span', { class: 'reply-bar__text' });
  const replyBar = h(
    'div',
    { class: 'reply-bar', hidden: true },
    icon('reply', 'icon icon--sm'),
    h('span', {}, `${t('chat.replyingTo')} `, replyWho),
    replySnippet,
    h('button', { type: 'button', class: 'icon-btn icon-btn--sm', 'aria-label': t('chat.cancelReply'), title: t('chat.cancelEsc'), onclick: () => setReply(null) }, icon('close', 'icon icon--sm')),
  );

  // Live preview for moderators/admins: shows the formatting while it is typed
  const previewBody = h('div', { class: 'preview__body' });
  const preview = h('div', { class: 'preview', hidden: true, 'aria-live': 'polite' }, h('span', { class: 'preview__label' }, t('chat.preview')), previewBody);

  const composer = h('form', { class: 'composer' }, replyBar, preview, toolbar, h('div', { class: 'composer__row' }, textarea, sendBtn));
  const guestBar = h(
    'div',
    { class: 'composer composer--guest' },
    h('span', {}, t('chat.guest')),
    h('button', { class: 'btn btn--primary btn--sm', onclick: () => openAuthDialog('login') }, t('auth.login')),
  );

  root.append(h('div', { class: 'chat__head' }, h('h2', {}, t('chat.title'))), tabBar, list, composer, guestBar);

  // -------------------------------------------------------------- render
  const nearBottom = () => list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const scrollDown = () => (list.scrollTop = list.scrollHeight);
  const renderOpts = (continued: boolean): RenderOptions => ({ continued, onReply: setReply, onJump: jumpTo });

  function renderTabs(): void {
    for (const [id, tab] of tabs) {
      const isActive = id === active;
      tab.setAttribute('aria-selected', String(isActive));
      tab.tabIndex = isActive ? 0 : -1;
      tab.classList.toggle('tab--active', isActive);
      tab.classList.toggle('tab--unread', unread[id] > 0);
      tab.classList.toggle('tab--mention', mentioned.has(id));
      const n = unread[id];
      tab.title = [
        t('chat.roomTitle', { room: t(`station.${id}`) }),
        n ? t('chat.newMessages', { count: n }) : '',
        mentioned.has(id) ? t('chat.repliedToYou') : '',
      ]
        .filter(Boolean)
        .join(' · ');
    }
    list.setAttribute('aria-labelledby', `tab-${active}`);
    textarea.placeholder = t('chat.placeholder', { room: t(`station.${active}`) });
  }

  function renderMessages(): void {
    const me = store.get().user;
    clear(list);
    const messages = rooms[active];
    if (messages.length === 0) {
      list.append(h('li', { class: 'messages__empty' }, t('chat.empty', { room: t(`station.${active}`) })));
    }
    messages.forEach((m, i) => list.append(renderMessage(m, me, renderOpts(continues(messages[i - 1], m)))));
    scrollDown();
  }

  function open(room: StationId): void {
    if (room !== active) setReply(null); // a reply must stay in its own room
    active = room;
    unread[room] = 0;
    mentioned.delete(room);
    if (store.get().settings.chatRoom !== room) store.updateSettings({ chatRoom: room });
    renderTabs();
    renderMessages();
    tabs.get(room)!.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function setReply(m: ChatMessage | null): void {
    replyingTo = m;
    replyBar.hidden = !m;
    if (m) {
      replyWho.textContent = m.author?.login ?? t('chat.system');
      const plain = m.formatted ? stripBbcode(m.text) : m.text;
      replySnippet.textContent = plain.length > 60 ? `${plain.slice(0, 59)}…` : plain;
      textarea.focus();
    }
  }

  function jumpTo(id: number): void {
    const el = list.querySelector<HTMLElement>(`[data-id="${id}"]`);
    if (!el) return toast(t('chat.tooOld'));
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('msg--flash');
    void el.offsetWidth; // restart the animation
    el.classList.add('msg--flash');
  }

  function onTextChange(): void {
    const n = textarea.value.length;
    counter.textContent = n > CHAT_MAX_LENGTH * 0.8 ? `${n}/${CHAT_MAX_LENGTH}` : '';
    counter.classList.toggle('composer__count--warn', n > CHAT_MAX_LENGTH);
    // a preview only when the text really contains formatting (and the user may format)
    const formatted = !toolbar.classList.contains('toolbar--basic') && parseBbcode(textarea.value).some((n) => typeof n !== 'string');
    preview.hidden = !formatted;
    if (formatted) {
      clear(previewBody);
      previewBody.append(renderBbcode(textarea.value));
    }
    // grow with the text, up to a few lines
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, COMPOSER_MAX_HEIGHT)}px`;
  }

  function send(): void {
    const text = textarea.value.trim();
    if (!text) return;
    sendBtn.disabled = true;
    const input = replyingTo ? { room: active, text, replyTo: replyingTo.id } : { room: active, text };
    socket.emit('chat:send', input, (r) => {
      sendBtn.disabled = false;
      if (r.ok) {
        textarea.value = '';
        setReply(null);
        onTextChange();
      } else {
        toast(failText(r), 'error');
      }
      textarea.focus();
    });
  }

  // -------------------------------------------------------------- events
  composer.addEventListener('submit', (e) => {
    e.preventDefault();
    send();
  });
  textarea.addEventListener('keydown', (e) => {
    // Enter sends, Shift+Enter makes a new line, Esc cancels a reply
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    } else if (e.key === 'Escape' && replyingTo) {
      setReply(null);
    }
  });
  textarea.addEventListener('input', onTextChange);
  onTextChange();

  socket.on('chat:history', (history) => {
    rooms = { ...emptyRooms(), ...history };
    renderMessages();
  });

  socket.on('chat:message', (m) => {
    const room = rooms[m.room];
    if (!room) return;
    const prev = room[room.length - 1];
    room.push(m);
    if (room.length > MAX_PER_ROOM) room.shift();
    const me = store.get().user;

    if (m.room !== active) {
      // a message in a room you are not looking at: light up its dot
      if (m.author?.id !== me?.id) {
        unread[m.room]++;
        if (repliesTo(me, m)) mentioned.add(m.room);
      }
      renderTabs();
      return;
    }
    const stick = nearBottom() || m.author?.id === me?.id;
    list.querySelector('.messages__empty')?.remove();
    list.append(renderMessage(m, me, renderOpts(continues(prev, m))));
    if (list.children.length > MAX_PER_ROOM) list.firstElementChild?.remove();
    if (stick) scrollDown();
  });

  socket.on('chat:deleted', (id) => {
    for (const roomId of STATION_IDS) {
      rooms[roomId] = rooms[roomId]
        .filter((m) => m.id !== id)
        .map((m) => (m.replyTo?.id === id ? { ...m, replyTo: { ...m.replyTo, text: null } } : m));
    }
    if (replyingTo?.id === id) setReply(null);
    const top = list.scrollTop;
    renderMessages(); // grouping and quotes may change
    list.scrollTop = top;
  });

  store.watch(['user'], ({ user }) => {
    composer.hidden = !user;
    guestBar.hidden = !!user;
    // regular users get only the smiley button
    toolbar.classList.toggle('toolbar--basic', !canFormat(user?.role));
    onTextChange();
    if (!user) setReply(null);
    renderMessages(); // reply/moderator buttons depend on who is logged in
  });

  renderTabs();
}
