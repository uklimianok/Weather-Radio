import { byId, h } from '../lib/dom.ts';
import { clockIn } from '../lib/format.ts';
import { icon } from '../lib/icons.ts';
import { store } from '../lib/store.ts';
import { openPeopleDialog, openSettingsDialog } from './dialogs.ts';

export function mountFooter(): void {
  const root = byId('footer');
  const place = h('span', { class: 'footer__place' });
  const time = h('strong', { class: 'footer__time' });
  const date = h('span', { class: 'muted' });
  const online = h('span', {});

  root.append(
    h('div', { class: 'footer__clock', title: 'Local time in the selected city' }, place, time, date),
    h(
      'div',
      { class: 'footer__actions' },
      h('button', { class: 'btn btn--ghost btn--sm', onclick: () => void openPeopleDialog() }, icon('users', 'icon icon--sm'), online),
      h('button', { class: 'btn btn--ghost btn--sm', onclick: openSettingsDialog }, icon('settings', 'icon icon--sm'), 'Settings'),
    ),
  );

  const tick = () => {
    const w = store.get().weather;
    // The weather API gives the city's IANA time zone; the browser does the
    // daylight-saving maths. (v1 added offsets by hand.)
    const zone = w?.location.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const c = clockIn(zone);
    place.textContent = w ? `${w.location.name}` : 'Local time';
    time.textContent = c.time;
    date.textContent = c.date;
  };
  tick();
  setInterval(tick, 1000);

  store.watch(['presence'], ({ presence }) => {
    online.textContent = `${presence.online.length} online · ${presence.guests} guest${presence.guests === 1 ? '' : 's'}`;
  });
}
