// Small pop-up messages instead of alert(), which blocks the whole page.
import { byId, h } from './dom.ts';

export function toast(text: string, kind: 'info' | 'error' = 'info'): void {
  const box = byId('toasts');
  // the same message twice in a row is shown once (v1 throttled alerts for this)
  if (box.lastElementChild?.textContent === text) return;
  const el = h('div', { class: `toast toast--${kind}` }, text);
  box.append(el);
  setTimeout(() => el.classList.add('toast--out'), 3500);
  setTimeout(() => el.remove(), 4000);
}
