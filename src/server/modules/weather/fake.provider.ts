// Offline weather for development and demos (WEATHER_PROVIDER=fake).
// Each city gets its own weather that changes every 10 minutes,
// so you can watch the auto mode switch stations without internet.

import { describeWeather, stationForWeather } from '../../../shared/stations.ts';
import type { WeatherReport } from '../../../shared/types.ts';
import type { WeatherProvider, WeatherQuery } from './weather.provider.ts';

const CODES = [0, 1, 2, 3, 61, 63, 80, 95];

function hash(text: string): number {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return h;
}

export class FakeWeatherProvider implements WeatherProvider {
  private readonly now: () => Date;

  constructor(now: () => Date = () => new Date()) {
    this.now = now;
  }

  async get(query: WeatherQuery): Promise<WeatherReport | null> {
    const name = 'city' in query ? query.city.trim() : 'Your location';
    if (!name || name.toLowerCase() === 'nowhere') return null;

    const now = this.now();
    const seed = hash(name.toLowerCase()) + Math.floor(now.getTime() / 600_000);
    const weatherCode = CODES[seed % CODES.length]!;
    const hour = now.getUTCHours() + 1;
    const isDay = hour >= 7 && hour < 19;

    return {
      location: { name, country: 'Fakeland', latitude: 52.4, longitude: 16.9, timezone: 'Europe/Warsaw' },
      current: {
        temperatureC: (seed % 30) - 5,
        feelsLikeC: (seed % 30) - 7,
        humidity: 40 + (seed % 50),
        pressureHpa: 990 + (seed % 40),
        windSpeedMs: (seed % 12) + 0.5,
        windDirectionDeg: (seed * 7) % 360,
        weatherCode,
        isDay,
        description: describeWeather(weatherCode),
      },
      station: stationForWeather(weatherCode, isDay),
      fetchedAt: now.toISOString(),
    };
  }
}
