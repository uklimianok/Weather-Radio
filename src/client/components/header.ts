// Top bar: logo, the weather widget for the chosen city, and the account area.

import { weatherKind } from '../../shared/stations.ts';
import { api } from '../lib/api.ts';
import { byId, clear, h } from '../lib/dom.ts';
import { t } from '../lib/i18n.ts';
import { compass, formatPressure, formatTemp, formatWind } from '../lib/format.ts';
import { icon } from '../lib/icons.ts';
import { reconnectSocket } from '../lib/socket.ts';
import { store } from '../lib/store.ts';
import { toast } from '../lib/toast.ts';
import { openAuthDialog } from './dialogs.ts';

const REFRESH_MS = 10 * 60 * 1000;

let lastQuery: { city: string } | { lat: number; lon: number } | null = null;

export async function loadWeather(query: { city: string } | { lat: number; lon: number }): Promise<boolean> {
  try {
    const weather = 'city' in query ? await api.weatherByCity(query.city) : await api.weatherByCoords(query.lat, query.lon);
    lastQuery = query;
    store.set({ weather });
    if ('city' in query) store.updateSettings({ city: weather.location.name });
    return true;
  } catch (err) {
    toast((err as Error).message, 'error');
    return false;
  }
}

export function mountHeader(): void {
  const root = byId('header');

  // ---- brand
  const brand = h(
    'div',
    { class: 'brand' },
    h('span', { class: 'brand__logo' }, icon('radio')),
    h('div', {}, h('div', { class: 'brand__name' }, 'Weather Radio'), h('div', { class: 'brand__tag' }, t('app.tagline'))),
  );

  // ---- weather
  const cityInput = h('input', {
    class: 'city__input',
    placeholder: t('header.cityPlaceholder'),
    'aria-label': t('header.city'),
    maxlength: 100,
    enterkeyhint: 'search',
  });
  const cityForm = h(
    'form',
    { class: 'city' },
    h('button', { class: 'icon-btn', type: 'button', title: t('header.locate'), 'aria-label': t('header.locate'), onclick: locate }, icon('pin')),
    cityInput,
    h('button', { class: 'icon-btn', type: 'button', title: t('header.refresh'), 'aria-label': t('header.refresh'), onclick: refresh }, icon('refresh')),
  );
  cityForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const city = cityInput.value.trim();
    if (city) {
      const ok = await loadWeather({ city });
      if (ok) cityInput.blur();
    }
  });

  const weatherBox = h('div', { class: 'weather' });
  const weatherWrap = h('div', { class: 'weather-wrap' }, cityForm, weatherBox);

  /**
   * The weather bar must fit between the logo and the account box, whatever
   * the user's name, the city or the units. If it doesn't, hide details in
   * order of importance (data-fit 1 = first to go): "feels like", humidity,
   * wind, pressure. The city, icon and temperature always stay.
   */
  function fitWeather(): void {
    const parts = [...weatherBox.querySelectorAll<HTMLElement>('[data-fit]')].sort(
      (a, b) => Number(a.dataset.fit) - Number(b.dataset.fit),
    );
    for (const part of parts) part.hidden = false;
    for (const part of parts) {
      if (weatherWrap.scrollWidth <= weatherWrap.clientWidth) break;
      part.hidden = true;
    }
  }

  function locate() {
    if (!navigator.geolocation) return toast(t('header.noGeo'), 'error');
    navigator.geolocation.getCurrentPosition(
      (pos) => void loadWeather({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => toast(t('header.geoDenied'), 'error'),
      { timeout: 10_000 },
    );
  }
  function refresh() {
    if (lastQuery) void loadWeather(lastQuery);
  }
  setInterval(refresh, REFRESH_MS);

  store.watch(['weather', 'settings'], ({ weather, settings }) => {
    clear(weatherBox);
    if (!weather) {
      weatherBox.append(h('span', { class: 'muted' }, t('header.loadingWeather')));
      return;
    }
    if (document.activeElement !== cityInput) cityInput.value = weather.location.name;
    const c = weather.current;
    const arrow = icon('arrow', 'icon icon--sm');
    // the wind blows FROM windDirectionDeg, so the arrow points the other way
    arrow.style.transform = `rotate(${c.windDirectionDeg + 180}deg)`;

    weatherBox.append(
      h('span', { class: 'weather__icon', title: t('header.stationHint', { station: t(`station.${weather.station}`) }) }, icon(weather.station, 'icon icon--xl')),
      h(
        'div',
        { class: 'weather__main' },
        h('div', { class: 'weather__temp' }, formatTemp(c.temperatureC, settings.tempUnit)),
        h(
          'div',
          { class: 'weather__desc' },
          t(`wx.${weatherKind(c.weatherCode)}`),
          h('span', { class: 'muted', 'data-fit': 1 }, ` · ${t('header.feels', { temp: formatTemp(c.feelsLikeC, settings.tempUnit) })}`),
        ),
      ),
      h(
        'ul',
        { class: 'weather__details' },
        h('li', { title: t('header.wind'), 'data-fit': 3 }, icon('wind', 'icon icon--sm'), formatWind(c.windSpeedMs, settings.windUnit), ' ', arrow, compass(c.windDirectionDeg)),
        h('li', { title: t('header.humidity'), 'data-fit': 2 }, icon('drop', 'icon icon--sm'), `${Math.round(c.humidity)}%`),
        h('li', { title: t('header.pressure'), 'data-fit': 4 }, icon('gauge', 'icon icon--sm'), formatPressure(c.pressureHpa, settings.pressureUnit)),
      ),
    );
    fitWeather();
  });

  // ---- account
  const account = h('div', { class: 'account' });
  store.watch(['user'], ({ user }) => {
    clear(account);
    if (!user) {
      account.append(
        h('button', { class: 'btn btn--ghost', onclick: () => openAuthDialog('login') }, t('header.login')),
        h('button', { class: 'btn btn--primary', onclick: () => openAuthDialog('register') }, t('header.signup')),
      );
      return;
    }
    account.append(
      h(
        'span',
        { class: 'account__user', title: user.login },
        icon('user', 'icon icon--sm'),
        h('span', { class: `account__login role--${user.role}` }, user.login),
        user.role !== 'user' && h('span', { class: 'badge' }, user.role),
      ),
      h(
        'button',
        {
          class: 'icon-btn',
          title: t('header.logout'),
          'aria-label': t('header.logout'),
          onclick: async () => {
            await api.logout().catch(() => {});
            store.set({ user: null });
            reconnectSocket();
          },
        },
        icon('logout'),
      ),
    );
  });

  root.append(brand, weatherWrap, account);
  // re-check when the window is resized or the account box changes (log in/out)
  const resize = new ResizeObserver(() => fitWeather());
  resize.observe(root);
  resize.observe(account);
}
