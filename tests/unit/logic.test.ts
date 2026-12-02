import { describe, expect, it, vi } from 'vitest';
import { estimateOffset } from '../../src/client/lib/clock.ts';
import { compass, formatPressure, formatTemp, formatWind, mmss } from '../../src/client/lib/format.ts';
import { loadConfig } from '../../src/server/config.ts';
import { formatDuration, formatMinutes } from '../../src/server/modules/chat/chat.service.ts';
import { PresenceTracker } from '../../src/server/modules/presence/presence.ts';
import { guessFromFileName, stationsForPath } from '../../src/server/modules/radio/music-library.ts';
import { OpenMeteoProvider } from '../../src/server/modules/weather/open-meteo.provider.ts';
import { WeatherService } from '../../src/server/modules/weather/weather.service.ts';
import { stationForWeather } from '../../src/shared/stations.ts';
import { loginSchema, registerSchema } from '../../src/shared/validation.ts';

describe('weather → station', () => {
  it.each([
    [0, true, 'sun'],
    [1, false, 'moon'],
    [3, true, 'clouds-day'],
    [45, false, 'clouds-night'],
    [73, true, 'clouds-day'], // snow is calm
    [53, true, 'rain'],
    [81, false, 'rain'],
    [95, true, 'storm'],
    [99, false, 'storm'],
  ])('code %i, day=%s → %s', (code, isDay, station) => {
    expect(stationForWeather(code, isDay)).toBe(station);
  });
});

describe('music folders', () => {
  it('maps the top folder to stations', () => {
    expect(stationsForPath('rain/x.mp3')).toEqual(['rain']);
    expect(stationsForPath('RAIN/deep/x.mp3')).toEqual(['rain']);
    expect(stationsForPath('all/x.mp3')).toHaveLength(6);
    expect(stationsForPath('x.mp3')).toEqual([]);
    expect(stationsForPath('to-sort/x.mp3')).toEqual([]);
  });

  it('guesses artist and title from "Artist - Title"', () => {
    expect(guessFromFileName('rain/Linkin Park - In the End.mp3')).toEqual({ artist: 'Linkin Park', title: 'In the End' });
    expect(guessFromFileName('sun/Some_Song.mp3')).toEqual({ artist: 'Unknown artist', title: 'Some Song' });
  });
});

describe('presence', () => {
  it('counts a user once across tabs and reports offline only after the last tab', () => {
    const p = new PresenceTracker();
    const vlad = { id: 1, login: 'vlad', role: 'user' as const };
    p.connect('a', vlad);
    p.connect('b', vlad);
    p.connect('c', null);
    expect(p.snapshot()).toEqual({ guests: 1, online: [vlad] });
    expect(p.disconnect('a')).toBeNull();
    expect(p.disconnect('b')).toEqual(vlad);
    expect(p.snapshot()).toEqual({ guests: 1, online: [] });
  });
});

describe('validation', () => {
  it('accepts normal logins, including non-Latin letters', () => {
    expect(loginSchema.safeParse('Uladzislau').success).toBe(true);
    expect(loginSchema.safeParse('Владислав_1').success).toBe(true);
  });
  it('rejects bad logins', () => {
    for (const bad of ['ab', 'a'.repeat(21), 'with space', '<b>', 'System', 'Система']) {
      expect(loginSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
  it('strips unknown fields', () => {
    const r = registerSchema.parse({ login: 'okay', email: 'a@b.cd', password: 'password1', role: 'admin' });
    expect(r).not.toHaveProperty('role');
  });
});

describe('config', () => {
  it('fails fast with a readable message', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL[\s\S]*COOKIE_SECRET/);
  });
});

describe('formatting', () => {
  it('converts units', () => {
    expect(formatTemp(20, 'c')).toBe('20°C');
    expect(formatTemp(20, 'f')).toBe('68°F');
    expect(formatWind(10, 'kmh')).toBe('36 km/h');
    expect(formatPressure(1013.25, 'mmhg')).toBe('760 mmHg');
    expect(compass(0)).toBe('N');
    expect(compass(225)).toBe('SW');
    expect(compass(-10)).toBe('N');
    expect(mmss(125.9)).toBe('2:05');
    expect(formatMinutes(60 * 24 * 7)).toBe('7 day(s)');
    expect(formatDuration(1)).toBe('1 minute');
    expect(formatDuration(61)).toBe('2 hours');
    expect(formatDuration(60 * 24 * 3 - 5)).toBe('3 days');
  });

  it('estimates the clock offset from a round trip', () => {
    // sent at 1000, server says 6050, answer arrived at 1100 → server is ~5000 ms ahead
    expect(estimateOffset(1000, 6050, 1100)).toEqual({ offset: 5000, rtt: 100 });
  });
});

describe('Open-Meteo provider', () => {
  const geo = { results: [{ name: 'Poznań', latitude: 52.41, longitude: 16.93, country: 'Poland', timezone: 'Europe/Warsaw' }] };
  const forecast = {
    timezone: 'Europe/Warsaw',
    current: {
      time: '2026-12-02T18:00',
      interval: 900,
      temperature_2m: 2.4,
      apparent_temperature: -1.2,
      relative_humidity_2m: 88,
      surface_pressure: 1003.1,
      wind_speed_10m: 4.2,
      wind_direction_10m: 250,
      weather_code: 61,
      is_day: 0,
    },
  };
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

  it('geocodes the city, then reads the current weather', async () => {
    const fetchFn = vi.fn(async (url: URL | RequestInfo) => (String(url).includes('geocoding') ? json(geo) : json(forecast)));
    const report = await new OpenMeteoProvider(fetchFn as typeof fetch).get({ city: 'Poznan' });
    expect(report).toMatchObject({
      location: { name: 'Poznań', country: 'Poland', timezone: 'Europe/Warsaw' },
      current: { temperatureC: 2.4, isDay: false, description: 'Rain', windSpeedMs: 4.2 },
      station: 'rain',
    });
    const forecastUrl = String(fetchFn.mock.calls[1]![0]);
    expect(forecastUrl).toContain('wind_speed_unit=ms');
    expect(forecastUrl).not.toContain('appid'); // no API key anywhere
  });

  it('returns null for an unknown city', async () => {
    const provider = new OpenMeteoProvider((async () => json({})) as unknown as typeof fetch);
    expect(await provider.get({ city: 'Atlantis' })).toBeNull();
  });

  it('is cached for 10 minutes per city', async () => {
    let now = 0;
    const get = vi.fn(async () => null);
    const service = new WeatherService({ get }, () => now);
    await service.get({ city: 'Poznań' });
    await service.get({ city: ' poznań ' });
    expect(get).toHaveBeenCalledTimes(1);
    now = 10 * 60 * 1000;
    await service.get({ city: 'Poznań' });
    expect(get).toHaveBeenCalledTimes(2);
  });
});
