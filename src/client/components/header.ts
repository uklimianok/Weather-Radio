// Top bar: logo, the weather widget for the chosen city, and the account area.

import { stationTitle } from '../../shared/stations.ts';
import { api } from '../lib/api.ts';
import { byId, clear, h } from '../lib/dom.ts';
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
    h('div', {}, h('div', { class: 'brand__name' }, 'Weather Radio'), h('div', { class: 'brand__tag' }, 'music for the sky outside')),
  );

  // ---- weather
  const cityInput = h('input', {
    class: 'city__input',
    placeholder: 'Your city',
    'aria-label': 'City',
    maxlength: 100,
    enterkeyhint: 'search',
  });
  const cityForm = h(
    'form',
    { class: 'city' },
    h('button', { class: 'icon-btn', type: 'button', title: 'Use my location', 'aria-label': 'Use my location', onclick: locate }, icon('pin')),
    cityInput,
    h('button', { class: 'icon-btn', type: 'button', title: 'Refresh', 'aria-label': 'Refresh weather', onclick: refresh }, icon('refresh')),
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

  function locate() {
    if (!navigator.geolocation) return toast('Your browser cannot tell its location', 'error');
    navigator.geolocation.getCurrentPosition(
      (pos) => void loadWeather({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => toast('Location access was denied', 'error'),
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
      weatherBox.append(h('span', { class: 'muted' }, 'Loading weather…'));
      return;
    }
    if (document.activeElement !== cityInput) cityInput.value = weather.location.name;
    const c = weather.current;
    const arrow = icon('arrow', 'icon icon--sm');
    // the wind blows FROM windDirectionDeg, so the arrow points the other way
    arrow.style.transform = `rotate(${c.windDirectionDeg + 180}deg)`;

    weatherBox.append(
      h('span', { class: 'weather__icon', title: `${stationTitle(weather.station)} station` }, icon(weather.station, 'icon icon--xl')),
      h(
        'div',
        { class: 'weather__main' },
        h('div', { class: 'weather__temp' }, formatTemp(c.temperatureC, settings.tempUnit)),
        h('div', { class: 'weather__desc' }, c.description, h('span', { class: 'muted' }, ` · feels ${formatTemp(c.feelsLikeC, settings.tempUnit)}`)),
      ),
      h(
        'ul',
        { class: 'weather__details' },
        h('li', { title: 'Wind' }, icon('wind', 'icon icon--sm'), formatWind(c.windSpeedMs, settings.windUnit), ' ', arrow, compass(c.windDirectionDeg)),
        h('li', { title: 'Humidity' }, icon('drop', 'icon icon--sm'), `${Math.round(c.humidity)}%`),
        h('li', { title: 'Pressure' }, icon('gauge', 'icon icon--sm'), formatPressure(c.pressureHpa, settings.pressureUnit)),
      ),
    );
  });

  // ---- account
  const account = h('div', { class: 'account' });
  store.watch(['user'], ({ user }) => {
    clear(account);
    if (!user) {
      account.append(
        h('button', { class: 'btn btn--ghost', onclick: () => openAuthDialog('login') }, 'Log in'),
        h('button', { class: 'btn btn--primary', onclick: () => openAuthDialog('register') }, 'Sign up'),
      );
      return;
    }
    account.append(
      h(
        'span',
        { class: 'account__user' },
        icon('user', 'icon icon--sm'),
        h('span', { class: `role--${user.role}` }, user.login),
        user.role !== 'user' && h('span', { class: 'badge' }, user.role),
      ),
      h(
        'button',
        {
          class: 'icon-btn',
          title: 'Log out',
          'aria-label': 'Log out',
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

  root.append(brand, h('div', { class: 'weather-wrap' }, cityForm, weatherBox), account);
}
