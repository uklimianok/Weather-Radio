// Entry point of the browser app: mounts the components and connects
// the socket events to the shared store.

import type { StationId } from '../shared/stations.ts';
import { isAuthErrorCode, isProviderId, providerTitle } from '../shared/social.ts';
import { mountChat } from './components/chat.ts';
import { openChooseLoginDialog } from './components/dialogs.ts';
import { mountFooter } from './components/footer.ts';
import { loadWeather, mountHeader } from './components/header.ts';
import { mountPlayer } from './components/player.ts';
import { api } from './lib/api.ts';
import { t, tCode } from './lib/i18n.ts';
import { socket } from './lib/socket.ts';
import { store } from './lib/store.ts';
import { toast } from './lib/toast.ts';

const THEME_FOR_STATION: Record<StationId, string> = {
  sun: 'sun',
  'clouds-day': 'clouds',
  moon: 'night',
  'clouds-night': 'night',
  rain: 'rain',
  storm: 'storm',
};

function applyTheme(): void {
  const { settings, weather } = store.get();
  const theme = settings.theme === 'auto' ? THEME_FOR_STATION[weather?.station ?? 'sun'] : settings.theme;
  document.documentElement.dataset.theme = theme;
}

mountHeader();
mountPlayer();
mountChat();
mountFooter();

store.watch(['settings', 'weather'], applyTheme);

socket.on('presence:update', (presence) => store.set({ presence }));
socket.on('radio:listeners', (listeners) => store.set({ listeners }));
socket.on('notice', (code) => toast(tCode(code, undefined, code), 'error'));
socket.on('connect_error', () => toast(t('misc.lostConnection'), 'error'));

// Who am I? Which city?
const [me, config] = await Promise.all([api.me().catch(() => ({ user: null })), api.config().catch(() => ({ defaultCity: 'Poznań' }))]);
store.set({ user: me.user });
await loadWeather({ city: store.get().settings.city ?? config.defaultCity });

// Back from Google / X / Telegram: the server put the result in the address.
const params = new URLSearchParams(location.search);
if (params.has('signup') || params.has('auth_error') || params.has('linked')) {
  const error = params.get('auth_error');
  const linked = params.get('linked');
  history.replaceState(null, '', location.pathname); // clean the address bar
  if (params.has('signup')) void openChooseLoginDialog();
  if (error) toast(isAuthErrorCode(error) ? t(`auth.err.${error}`) : t('auth.failed'), 'error');
  if (isProviderId(linked)) toast(t('auth.connected', { provider: providerTitle(linked) }));
}
