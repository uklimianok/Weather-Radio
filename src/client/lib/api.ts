import type { HistoryEntry, PublicUser, WeatherReport } from '../../shared/types.ts';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  config: () => request<{ defaultCity: string }>('GET', '/api/config'),
  me: () => request<{ user: PublicUser | null }>('GET', '/api/auth/me'),
  login: (login: string, password: string) =>
    request<{ user: PublicUser }>('POST', '/api/auth/login', { login, password }),
  register: (login: string, email: string, password: string) =>
    request<{ user: PublicUser }>('POST', '/api/auth/register', { login, email, password }),
  logout: () => request<{ ok: true }>('POST', '/api/auth/logout', {}),
  weatherByCity: (city: string) => request<WeatherReport>('GET', `/api/weather?${new URLSearchParams({ city })}`),
  weatherByCoords: (lat: number, lon: number) =>
    request<WeatherReport>('GET', `/api/weather?${new URLSearchParams({ lat: String(lat), lon: String(lon) })}`),
  history: (stationId: string) => request<HistoryEntry[]>('GET', `/api/stations/${encodeURIComponent(stationId)}/history`),
  stats: () => request<{ registered: number }>('GET', '/api/stats'),
};
