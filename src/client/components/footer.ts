import { byId, h } from '../lib/dom.ts';
import { clockIn } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import { icon } from '../lib/icons.ts';
import { store } from '../lib/store.ts';
import { openFeedbackDialog, openPeopleDialog, openSettingsDialog } from './dialogs.ts';

export function mountFooter(): void {
  const root = byId('footer');
  const place = h('span', { class: 'footer__place' });
  const time = h('strong', { class: 'footer__time' });
  const date = h('span', { class: 'muted' });
  const online = h('span', {});

  root.append(
    h('div', { class: 'footer__clock', title: t('footer.localTimeTitle') }, place, time, date),
    h(
      'div',
      { class: 'footer__actions' },
      h('button', { class: 'btn btn--ghost btn--sm', onclick: () => void openPeopleDialog() }, icon('users', 'icon icon--sm'), online),
      h(
        'button',
        { class: 'btn btn--ghost btn--sm footer__feedback', title: t('feedback.title'), onclick: openFeedbackDialog },
        icon('message', 'icon icon--sm'),
        h('span', { class: 'footer__label' }, t('footer.feedback')),
      ),
      h(
        'button',
        { class: 'btn btn--ghost btn--sm', title: t('footer.settings'), onclick: openSettingsDialog },
        icon('settings', 'icon icon--sm'),
        h('span', { class: 'footer__label' }, t('footer.settings')),
      ),
    ),
  );

  const tick = () => {
    const w = store.get().weather;
    // The weather API gives the city's IANA time zone; the browser does the
    // daylight-saving maths. (v1 added offsets by hand.)
    const zone = w?.location.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const c = clockIn(zone);
    place.textContent = w ? w.location.name : t('footer.localTime');
    time.textContent = c.time;
    date.textContent = c.date;
  };
  tick();
  setInterval(tick, 1000);

  store.watch(['presence'], ({ presence }) => {
    online.textContent = `${t('footer.online', { count: presence.online.length })} · ${t('footer.guests', { count: presence.guests })}`;
  });
}
