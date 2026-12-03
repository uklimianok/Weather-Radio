// The six weather stations. Shared by the server and the browser,
// so both always agree on ids, order and the weather → station rule.

import { translate } from './i18n/index.ts';

export const STATIONS = [
  { id: 'sun', title: 'Sunny day', emoji: '☀️' },
  { id: 'clouds-day', title: 'Cloudy day', emoji: '⛅' },
  { id: 'moon', title: 'Clear night', emoji: '🌙' },
  { id: 'clouds-night', title: 'Cloudy night', emoji: '☁️' },
  { id: 'rain', title: 'Rain', emoji: '🌧️' },
  { id: 'storm', title: 'Thunderstorm', emoji: '⛈️' },
] as const;

export type StationId = (typeof STATIONS)[number]['id'];

export const STATION_IDS: readonly StationId[] = STATIONS.map((s) => s.id);

export function isStationId(value: unknown): value is StationId {
  return typeof value === 'string' && (STATION_IDS as readonly string[]).includes(value);
}

export function stationTitle(id: StationId): string {
  return STATIONS.find((s) => s.id === id)!.title;
}

/**
 * Picks the station for the current weather.
 * `code` is a WMO weather code as returned by Open-Meteo:
 *   0–1 clear · 2–3 clouds · 45/48 fog · 51–67 drizzle/rain · 71–77 snow
 *   80–82 rain showers · 85–86 snow showers · 95–99 thunderstorm
 */
export function stationForWeather(code: number, isDay: boolean): StationId {
  if (code >= 95) return 'storm';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if (code <= 1) return isDay ? 'sun' : 'moon';
  // overcast, fog and snow all get the calm "cloudy" mood
  return isDay ? 'clouds-day' : 'clouds-night';
}

export type WeatherKind =
  | 'clear' | 'mostlyClear' | 'partlyCloudy' | 'overcast' | 'fog' | 'drizzle'
  | 'rain' | 'snow' | 'showers' | 'snowShowers' | 'thunderstorm' | 'unknown';

/** The kind of weather for a WMO code; the browser shows it as the key "wx.<kind>". */
export function weatherKind(code: number): WeatherKind {
  if (code === 0) return 'clear';
  if (code === 1) return 'mostlyClear';
  if (code === 2) return 'partlyCloudy';
  if (code === 3) return 'overcast';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if (code >= 61 && code <= 67) return 'rain';
  if (code >= 71 && code <= 77) return 'snow';
  if (code >= 80 && code <= 82) return 'showers';
  if (code === 85 || code === 86) return 'snowShowers';
  if (code >= 95) return 'thunderstorm';
  return 'unknown';
}

/** English text for a WMO weather code (the API sends it; the browser translates by code). */
export function describeWeather(code: number): string {
  return translate('en', `wx.${weatherKind(code)}`);
}
