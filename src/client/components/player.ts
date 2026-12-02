// The radio player.
//
// The server says WHAT is playing on a station and WHEN it started.
// The player only has to seek to (server time now − startedAt), and to keep
// that position honest while playing. Everyone on a station hears the same
// second of the same song — like real radio.

import { STATIONS, stationTitle, type StationId } from '../../shared/stations.ts';
import type { NowPlaying } from '../../shared/types.ts';
import { serverNow, syncClock } from '../lib/clock.ts';
import { byId, clear, h } from '../lib/dom.ts';
import { mmss } from '../lib/format.ts';
import { icon } from '../lib/icons.ts';
import { socket } from '../lib/socket.ts';
import { store } from '../lib/store.ts';
import { toast } from '../lib/toast.ts';
import { openHistoryDialog } from './dialogs.ts';

const DRIFT_TOLERANCE_SEC = 1.5;

export function mountPlayer(): void {
  const root = byId('player');
  const audio = new Audio();
  audio.preload = 'auto';
  audio.volume = store.get().settings.volume;

  let tuned: StationId | null = null;
  let np: NowPlaying | null = null;
  let wantSound = false; // the user pressed Play
  let tuneSeq = 0;

  // ------------------------------------------------------------ elements
  const stationName = h('span', { class: 'player__station' });
  const autoToggle = h('button', { class: 'switch', role: 'switch', title: 'Pick the station from the weather' }, h('span', { class: 'switch__knob' }), 'Auto');
  const art = h('div', { class: 'art' });
  const title = h('div', { class: 'now__title' });
  const artist = h('div', { class: 'now__artist' });
  const hint = h('p', { class: 'player__hint' });
  const bar = h('div', { class: 'progress__fill' });
  const elapsed = h('span', {});
  const total = h('span', {});
  const playBtn = h('button', { class: 'play', 'aria-label': 'Play' });
  const volume = h('input', { type: 'range', min: 0, max: 1, step: 0.01, class: 'volume', 'aria-label': 'Volume' });
  volume.value = String(audio.volume);
  const historyBtn = h('button', { class: 'btn btn--ghost btn--sm', onclick: () => tuned && openHistoryDialog(tuned) }, icon('history', 'icon icon--sm'), 'Recently played');
  const stationsGrid = h('div', { class: 'stations' });
  const stationButtons = new Map<StationId, { btn: HTMLButtonElement; count: HTMLElement }>();

  for (const s of STATIONS) {
    const count = h('span', { class: 'station__count', title: 'Listeners' });
    const btn = h(
      'button',
      { class: `station station--${s.id}`, onclick: () => pickStation(s.id) },
      icon(s.id, 'icon icon--lg'),
      h('span', { class: 'station__title' }, s.title),
      count,
    );
    stationButtons.set(s.id, { btn, count });
    stationsGrid.append(btn);
  }

  root.append(
    h('div', { class: 'player__head' }, h('h2', {}, h('span', { class: 'live-dot' }), 'On air'), stationName, autoToggle),
    h('div', { class: 'now' }, art, h('div', { class: 'now__text' }, title, artist)),
    h('div', { class: 'progress' }, h('div', { class: 'progress__track' }, bar), h('div', { class: 'progress__times' }, elapsed, h('span', { class: 'pill' }, 'LIVE'), total)),
    h('div', { class: 'controls' }, playBtn, h('label', { class: 'volume-wrap' }, icon('volume', 'icon icon--sm'), volume), historyBtn),
    hint,
    h('h3', { class: 'section-title' }, 'Stations'),
    stationsGrid,
  );

  // --------------------------------------------------------------- logic
  const livePosition = () => (np ? (serverNow() - np.startedAt) / 1000 : 0);

  function desiredStation(): StationId {
    const { settings, weather } = store.get();
    return settings.autoMode && weather ? weather.station : settings.manualStation;
  }

  function tune(id: StationId): void {
    const seq = ++tuneSeq;
    socket.emit('radio:tune', id, (answer) => {
      if (seq !== tuneSeq || !answer) return; // a newer tune() won
      tuned = id;
      applyNowPlaying(answer);
    });
  }

  function pickStation(id: StationId): void {
    store.updateSettings({ autoMode: false, manualStation: id });
    tune(id);
  }

  function applyNowPlaying(next: NowPlaying): void {
    np = next;
    render();
    if (wantSound) startAudio();
  }

  function startAudio(): void {
    const track = np?.track;
    if (!track) {
      audio.pause();
      audio.removeAttribute('src');
      return;
    }
    if (livePosition() >= track.durationSec - 0.5) return; // the next song is about to arrive
    const url = new URL(track.url, location.href).href;
    if (audio.src !== url) {
      audio.src = url;
      audio.addEventListener('loadedmetadata', () => seekToLive(), { once: true });
    } else {
      seekToLive();
    }
    audio.play().catch((err: DOMException) => {
      if (err.name === 'NotAllowedError') {
        wantSound = false; // the browser wants a click first
        renderPlayButton();
      }
    });
    updateMediaSession();
  }

  function seekToLive(): void {
    const pos = livePosition();
    if (np?.track && pos >= 0 && pos < np.track.durationSec) audio.currentTime = pos;
  }

  function togglePlay(): void {
    wantSound = !wantSound;
    if (wantSound) startAudio(); // resuming jumps back to "live", like real radio
    else audio.pause();
    renderPlayButton();
  }

  // ------------------------------------------------------------- render
  function render(): void {
    const { settings, weather } = store.get();
    const track = np?.track ?? null;

    stationName.textContent = tuned ? stationTitle(tuned) : '';
    autoToggle.setAttribute('aria-checked', String(settings.autoMode));
    autoToggle.classList.toggle('switch--on', settings.autoMode);

    clear(art);
    art.append(icon(tuned ?? 'sun', 'icon icon--art'));
    title.textContent = track ? track.title : 'Silence…';
    if (track?.explicit) title.append(' ', h('span', { class: 'badge badge--explicit', title: 'Explicit' }, 'E'));
    artist.textContent = track ? track.artist : tuned ? 'No music on this station yet' : 'Tuning in…';
    total.textContent = track ? mmss(track.durationSec) : '0:00';

    for (const [id, { btn }] of stationButtons) {
      btn.classList.toggle('station--active', id === tuned);
      btn.classList.toggle('station--suggested', id === weather?.station);
    }

    if (tuned && !track) {
      hint.textContent = 'Put audio files into music/<station> and run "npm run music scan".';
    } else if (settings.autoMode && weather && tuned && weather.station !== tuned) {
      hint.textContent = `The weather changed — switching to ${stationTitle(weather.station)} after this song.`;
    } else if (settings.autoMode && weather) {
      hint.textContent = `Auto: playing ${stationTitle(weather.station)} for ${weather.current.description.toLowerCase()} in ${weather.location.name}.`;
    } else {
      hint.textContent = '';
    }
    renderPlayButton();
  }

  function renderPlayButton(): void {
    clear(playBtn);
    playBtn.append(icon(wantSound ? 'pause' : 'play', 'icon icon--lg'));
    playBtn.setAttribute('aria-label', wantSound ? 'Pause' : 'Play');
    root.classList.toggle('player--playing', wantSound && !!np?.track);
  }

  function renderProgress(): void {
    const dur = np?.track?.durationSec ?? 0;
    const pos = Math.min(Math.max(livePosition(), 0), dur);
    elapsed.textContent = mmss(pos);
    bar.style.width = dur ? `${(pos / dur) * 100}%` : '0%';
  }

  function updateMediaSession(): void {
    if (!('mediaSession' in navigator) || !np?.track || !tuned) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: np.track.title,
      artist: np.track.artist,
      album: `Weather Radio · ${stationTitle(tuned)}`,
    });
  }

  // ------------------------------------------------------------- events
  playBtn.addEventListener('click', togglePlay);
  autoToggle.addEventListener('click', () => {
    store.updateSettings({ autoMode: !store.get().settings.autoMode });
    const want = desiredStation();
    if (want !== tuned) tune(want);
    else render();
  });
  volume.addEventListener('input', () => {
    audio.volume = Number(volume.value);
    store.updateSettings({ volume: audio.volume });
  });
  audio.addEventListener('error', () => {
    if (wantSound && audio.getAttribute('src')) toast('Could not load this track', 'error');
  });

  socket.on('radio:nowPlaying', (next) => {
    if (next.stationId !== tuned) return;
    // Auto mode switches stations only between songs (same as v1).
    const want = desiredStation();
    if (store.get().settings.autoMode && want !== tuned) tune(want);
    else applyNowPlaying(next);
  });

  socket.on('connect', () => {
    void syncClock(socket);
    tune(tuned ?? desiredStation()); // (re)join after connecting or logging in
  });

  store.watch(['listeners'], ({ listeners }) => {
    for (const [id, { count }] of stationButtons) count.textContent = String(listeners?.[id] ?? 0);
  });

  store.watch(['weather'], ({ weather, settings }) => {
    if (!weather || !settings.autoMode || weather.station === tuned) return render();
    // Not playing anything yet? Switch right away. Otherwise wait for the song to end.
    if (!wantSound || !np?.track) tune(weather.station);
    else render();
  });

  // Keep the audio at the live position (tab was in the background, network hiccup…)
  setInterval(() => {
    if (wantSound && np?.track && !audio.paused && Math.abs(audio.currentTime - livePosition()) > DRIFT_TOLERANCE_SEC) {
      seekToLive();
    }
  }, 5000);
  setInterval(renderProgress, 250);

  render();
}
