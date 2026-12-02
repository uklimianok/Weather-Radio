// Open-Meteo: free, no API key, no registration.
// Docs: https://open-meteo.com/en/docs and https://open-meteo.com/en/docs/geocoding-api

import { z } from 'zod';
import { describeWeather, stationForWeather } from '../../../shared/stations.ts';
import type { WeatherReport } from '../../../shared/types.ts';
import type { WeatherProvider, WeatherQuery } from './weather.provider.ts';

const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

// Validate what comes back from the outside world, too.
const geocodingSchema = z.object({
  results: z
    .array(
      z.object({
        name: z.string(),
        latitude: z.number(),
        longitude: z.number(),
        country: z.string().optional(),
        timezone: z.string().optional(),
      }),
    )
    .optional(),
});

const forecastSchema = z.object({
  timezone: z.string(),
  current: z.object({
    temperature_2m: z.number(),
    apparent_temperature: z.number(),
    relative_humidity_2m: z.number(),
    surface_pressure: z.number(),
    wind_speed_10m: z.number(),
    wind_direction_10m: z.number(),
    weather_code: z.number(),
    is_day: z.number(),
  }),
});

type FetchFn = typeof fetch;

export class OpenMeteoProvider implements WeatherProvider {
  private readonly fetchFn: FetchFn;

  constructor(fetchFn: FetchFn = fetch) {
    this.fetchFn = fetchFn;
  }

  async get(query: WeatherQuery): Promise<WeatherReport | null> {
    let place: { name: string; country: string | null; latitude: number; longitude: number };

    if ('city' in query) {
      const url = new URL(GEOCODING_URL);
      url.search = new URLSearchParams({ name: query.city, count: '1', language: 'en', format: 'json' }).toString();
      const geo = geocodingSchema.parse(await this.getJson(url));
      const hit = geo.results?.[0];
      if (!hit) return null;
      place = { name: hit.name, country: hit.country ?? null, latitude: hit.latitude, longitude: hit.longitude };
    } else {
      place = { name: 'Your location', country: null, latitude: query.latitude, longitude: query.longitude };
    }

    const url = new URL(FORECAST_URL);
    url.search = new URLSearchParams({
      latitude: String(place.latitude),
      longitude: String(place.longitude),
      current: [
        'temperature_2m',
        'apparent_temperature',
        'relative_humidity_2m',
        'surface_pressure',
        'wind_speed_10m',
        'wind_direction_10m',
        'weather_code',
        'is_day',
      ].join(','),
      wind_speed_unit: 'ms',
      timezone: 'auto',
    }).toString();
    const f = forecastSchema.parse(await this.getJson(url));
    const c = f.current;
    const isDay = c.is_day === 1;

    return {
      location: { ...place, timezone: f.timezone },
      current: {
        temperatureC: c.temperature_2m,
        feelsLikeC: c.apparent_temperature,
        humidity: c.relative_humidity_2m,
        pressureHpa: c.surface_pressure,
        windSpeedMs: c.wind_speed_10m,
        windDirectionDeg: c.wind_direction_10m,
        weatherCode: c.weather_code,
        isDay,
        description: describeWeather(c.weather_code),
      },
      station: stationForWeather(c.weather_code, isDay),
      fetchedAt: new Date().toISOString(),
    };
  }

  private async getJson(url: URL): Promise<unknown> {
    const res = await this.fetchFn(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Open-Meteo answered ${res.status} for ${url.pathname}`);
    return res.json();
  }
}
