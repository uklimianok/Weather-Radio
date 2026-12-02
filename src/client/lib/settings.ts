// Per-browser preferences, kept in localStorage.
// Every access is wrapped in try/catch: storage can be disabled or full.

import { isStationId, type StationId } from '../../shared/stations.ts';

export type Theme = 'auto' | 'sun' | 'clouds' | 'night' | 'rain' | 'storm';
export type TempUnit = 'c' | 'f';
export type WindUnit = 'ms' | 'kmh' | 'mph';
export type PressureUnit = 'hpa' | 'mmhg' | 'inhg';

export interface Settings {
  city: string | null;
  theme: Theme;
  tempUnit: TempUnit;
  windUnit: WindUnit;
  pressureUnit: PressureUnit;
  volume: number; // 0..1
  autoMode: boolean;
  manualStation: StationId;
}

const KEY = 'weather-radio:settings';

export const DEFAULT_SETTINGS: Settings = {
  city: null,
  theme: 'auto',
  tempUnit: 'c',
  windUnit: 'ms',
  pressureUnit: 'hpa',
  volume: 0.7,
  autoMode: true,
  manualStation: 'sun',
};

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    const merged = { ...DEFAULT_SETTINGS, ...raw };
    if (!isStationId(merged.manualStation)) merged.manualStation = 'sun';
    merged.volume = Math.min(1, Math.max(0, Number(merged.volume) || 0));
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* private mode etc. — settings just won't survive a reload */
  }
}
