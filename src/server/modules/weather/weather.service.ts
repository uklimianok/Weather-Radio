import type { WeatherReport } from '../../../shared/types.ts';
import type { WeatherProvider, WeatherQuery } from './weather.provider.ts';

const TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 500;

/**
 * Caches answers for 10 minutes. Open-Meteo only updates every 15 minutes
 * anyway, and 100 listeners in Poznań now cost one request instead of 100.
 * (In v1 every browser called the weather API itself, with the key visible.)
 */
export class WeatherService {
  private readonly provider: WeatherProvider;
  private readonly now: () => number;
  private readonly cache = new Map<string, { at: number; value: Promise<WeatherReport | null> }>();

  constructor(provider: WeatherProvider, now: () => number = Date.now) {
    this.provider = provider;
    this.now = now;
  }

  get(query: WeatherQuery): Promise<WeatherReport | null> {
    const key =
      'city' in query
        ? `city:${query.city.trim().toLowerCase()}`
        : `geo:${query.latitude.toFixed(2)},${query.longitude.toFixed(2)}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < TTL_MS) return hit.value;

    const value = this.provider.get(query);
    // Failed requests are not cached, so the next visitor tries again.
    value.catch(() => this.cache.delete(key));
    if (this.cache.size >= MAX_ENTRIES) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, { at: this.now(), value });
    return value;
  }
}
