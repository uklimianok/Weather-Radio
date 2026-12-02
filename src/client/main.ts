// Entry point of the browser app: mounts the components and connects
// the socket events to the shared store.

import type { StationId } from '../shared/stations.ts';
import { mountChat } from './components/chat.ts';
import { mountFooter } from './components/footer.ts';
import { loadWeather, mountHeader } from './components/header.ts';
import { mountPlayer } from './components/player.ts';
import { api } from './lib/api.ts';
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
socket.on('notice', (text) => toast(text, 'error'));
socket.on('connect_error', () => toast('Lost connection to the server, retrying…', 'error'));

// Who am I? Which city?
const [me, config] = await Promise.all([api.me().catch(() => ({ user: null })), api.config().catch(() => ({ defaultCity: 'Poznań' }))]);
store.set({ user: me.user });
await loadWeather({ city: store.get().settings.city ?? config.defaultCity });
