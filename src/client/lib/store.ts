// One small observable state object for the whole page.
// Components subscribe to it instead of calling each other directly
// (v1 components reached into each other's globals).

import type { ListenerCounts, Presence, PublicUser, WeatherReport } from '../../shared/types.ts';
import { loadSettings, saveSettings, type Settings } from './settings.ts';

export interface State {
  user: PublicUser | null;
  weather: WeatherReport | null;
  presence: Presence;
  listeners: ListenerCounts | null;
  settings: Settings;
}

type Listener = (state: State, changed: Set<keyof State>) => void;

const state: State = {
  user: null,
  weather: null,
  presence: { guests: 0, online: [] },
  listeners: null,
  settings: loadSettings(),
};
const listeners = new Set<Listener>();

export const store = {
  get: (): Readonly<State> => state,

  set(patch: Partial<State>): void {
    Object.assign(state, patch);
    if (patch.settings) saveSettings(state.settings);
    const changed = new Set(Object.keys(patch) as (keyof State)[]);
    for (const fn of listeners) fn(state, changed);
  },

  updateSettings(patch: Partial<Settings>): void {
    store.set({ settings: { ...state.settings, ...patch } });
  },

  /** Calls `fn` now and on every change of the given keys. */
  watch(keys: (keyof State)[], fn: (state: State) => void): void {
    fn(state);
    listeners.add((s, changed) => {
      if (keys.some((k) => changed.has(k))) fn(s);
    });
  },
};
