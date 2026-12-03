// The toolbar above the message box: B I U S, colors, effects, spoiler, smileys.
// It only writes BB-code into the text box — select text and click, or click
// first and type between the tags. Ctrl+B / Ctrl+I / Ctrl+U work too.
// Formatting is for moderators and admins: with the class "toolbar--basic"
// only the smiley button is shown (and the server ignores tags from others).

import { COLORS, type Color } from '../../shared/bbcode.ts';
import { h } from '../lib/dom.ts';
import { t } from '../lib/i18n.ts';
import { icon } from '../lib/icons.ts';

const EFFECTS = [
  ['rainbow', 'fmt.rainbow'],
  ['glow', 'fmt.glow'],
  ['shake', 'fmt.shake'],
] as const;

const SMILEYS = [
  '😀', '😂', '🤣', '😊', '😍', '😎', '🤔', '😅', '🙃', '😴', '😭', '😡',
  '👍', '👎', '👏', '🙌', '🙏', '💪', '👋', '🔥', '✨', '💯', '❤️', '💔',
  '🎵', '🎶', '🎧', '🎸', '🥁', '🎹', '🎤', '📻', '🎉', '🥳', '☕', '🍕',
  '☀️', '🌤️', '⛅', '☁️', '🌧️', '⛈️', '🌩️', '❄️', '🌈', '🌙', '⭐', '🌊',
];

const TOKEN_RE = /\[\/?[a-z]+(?:=[a-z]+)?\]/gi;

/** If `pos` is strictly inside a tag such as "[color=red]", returns where that tag starts and ends. */
export function tagAround(value: string, pos: number): [start: number, end: number] | null {
  for (const m of value.matchAll(TOKEN_RE)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (pos > start && pos < end) return [start, end];
    if (start >= pos) break;
  }
  return null;
}

/**
 * Wraps the selected text in [tag]…[/tag], or inserts empty tags with the cursor inside.
 * A selection that starts or ends in the middle of an existing tag is first
 * widened to the whole tag, so a click can never cut "[color=red]" in half.
 */
export function wrapSelection(textarea: HTMLTextAreaElement, open: string, close: string): void {
  const { value } = textarea;
  let { selectionStart: start, selectionEnd: end } = textarea;
  start = tagAround(value, start)?.[0] ?? start;
  end = tagAround(value, end)?.[1] ?? end;
  const selected = value.slice(start, end);
  textarea.setRangeText(open + selected + close, start, end, 'select');
  // keep the same text selected (inside the new tags), or put the cursor between empty tags
  textarea.setSelectionRange(start + open.length, start + open.length + selected.length);
  textarea.focus();
}

export function insertAtCursor(textarea: HTMLTextAreaElement, text: string): void {
  textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, 'end');
  textarea.focus();
}

export function createFormatToolbar(textarea: HTMLTextAreaElement, onChange: () => void): HTMLElement {
  const bar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': t('fmt.toolbar') });
  let openPopover: HTMLElement | null = null;

  const wrap = (tag: string, arg?: string) => {
    wrapSelection(textarea, arg ? `[${tag}=${arg}]` : `[${tag}]`, `[/${tag}]`);
    onChange();
  };

  const closePopover = () => {
    openPopover?.remove();
    openPopover = null;
  };

  /** Opens a small panel above the button. The text selection is kept while it is open. */
  const popoverButton = (label: string, content: () => HTMLElement, formatting: boolean, ...inner: (Node | string)[]) => {
    const btn = h(
      'button',
      { type: 'button', class: formatting ? 'tool tool--fmt' : 'tool', title: label, 'aria-label': label, 'aria-haspopup': 'true' },
      ...inner,
    );
    btn.addEventListener('mousedown', (e) => e.preventDefault()); // don't steal focus from the text box
    btn.addEventListener('click', () => {
      const wasOpen = openPopover?.dataset.for === label;
      closePopover();
      if (wasOpen) return;
      const panel = h('div', { class: 'popover', 'data-for': label }, content());
      bar.append(panel);
      // open above the button, but never past the right edge of the chat
      panel.style.left = `${Math.max(0, Math.min(btn.offsetLeft, bar.clientWidth - panel.offsetWidth))}px`;
      openPopover = panel;
    });
    return btn;
  };

  const simple = (tag: string, label: string, shortcut: string, inner: Node | string) => {
    const btn = h('button', { type: 'button', class: `tool tool--fmt tool--${tag}`, title: `${label} (${shortcut})`, 'aria-label': label }, inner);
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => wrap(tag));
    return btn;
  };

  const colorPanel = () =>
    h(
      'div',
      { class: 'swatches' },
      ...COLORS.map((c: Color) =>
        h('button', {
          type: 'button',
          class: `swatch fmt-color--${c}`,
          title: t(`color.${c}`),
          'aria-label': t(`color.${c}`),
          onmousedown: (e: Event) => e.preventDefault(),
          onclick: () => {
            wrap('color', c);
            closePopover();
          },
        }),
      ),
    );

  const effectsPanel = () =>
    h(
      'div',
      { class: 'effects' },
      ...EFFECTS.map(([tag, label]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'effect',
            onmousedown: (e: Event) => e.preventDefault(),
            onclick: () => {
              wrap(tag);
              closePopover();
            },
          },
          h('span', { class: `fmt-${tag}` }, t(label)),
        ),
      ),
    );

  const smileyPanel = () =>
    h(
      'div',
      { class: 'smileys' },
      ...SMILEYS.map((s) =>
        h(
          'button',
          {
            type: 'button',
            class: 'smiley',
            onmousedown: (e: Event) => e.preventDefault(),
            onclick: () => {
              insertAtCursor(textarea, s);
              onChange();
            },
          },
          s,
        ),
      ),
    );

  const spoiler = h('button', { type: 'button', class: 'tool tool--fmt', title: t('fmt.spoiler'), 'aria-label': t('fmt.spoiler') }, icon('eyeoff', 'icon icon--sm'));
  spoiler.addEventListener('mousedown', (e) => e.preventDefault());
  spoiler.addEventListener('click', () => wrap('spoiler'));

  bar.append(
    simple('b', t('fmt.bold'), 'Ctrl+B', 'B'),
    simple('i', t('fmt.italic'), 'Ctrl+I', 'I'),
    simple('u', t('fmt.underline'), 'Ctrl+U', 'U'),
    simple('s', t('fmt.strike'), 'Ctrl+Shift+X', 'S'),
    popoverButton(t('fmt.color'), colorPanel, true, icon('palette', 'icon icon--sm')),
    popoverButton(t('fmt.effects'), effectsPanel, true, icon('sparkles', 'icon icon--sm')),
    spoiler,
    popoverButton(t('fmt.smileys'), smileyPanel, false, icon('smile', 'icon icon--sm')),
  );

  // Keyboard shortcuts inside the text box
  textarea.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || bar.classList.contains('toolbar--basic')) return;
    const key = e.key.toLowerCase();
    const tag = key === 'b' ? 'b' : key === 'i' ? 'i' : key === 'u' ? 'u' : key === 'x' && e.shiftKey ? 's' : null;
    if (!tag) return;
    e.preventDefault();
    wrap(tag);
  });

  // Close a panel by clicking elsewhere or pressing Escape
  document.addEventListener('mousedown', (e) => {
    if (openPopover && !bar.contains(e.target as Node)) closePopover();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openPopover) closePopover();
  });

  return bar;
}
