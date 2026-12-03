import type { ProviderId } from '../../shared/social.ts';
import type { FeedbackCategory } from '../../shared/validation.ts';
import type { Params } from '../../shared/i18n/index.ts';
import type { HistoryEntry, PublicUser, WeatherReport } from '../../shared/types.ts';
import { lang, t, tCode } from './i18n.ts';

/** A failed request. `message` is already in the page language. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  constructor(status: number, body: { error?: string; code?: string; params?: Params }) {
    super(tCode(body.code, body.params, body.error ?? t('misc.error')));
    this.status = status;
    this.code = body.code;
  }
}

async function request<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string; params?: Params };
  if (!res.ok) throw new ApiError(res.status, data);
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

  // sign in with Google / X / Telegram
  providers: () => request<{ providers: ProviderId[] }>('GET', '/api/auth/providers'),
  socialPending: () => request<{ provider: ProviderId; suggestedLogin: string }>('GET', '/api/auth/social/pending'),
  socialComplete: (login: string) => request<{ user: PublicUser }>('POST', '/api/auth/social/complete', { login }),
  socialCancel: () => request<{ ok: true }>('POST', '/api/auth/social/cancel', {}),
  feedback: (category: FeedbackCategory, message: string, contactEmail: string) =>
    request<{ ok: true }>('POST', '/api/feedback', { category, message, contactEmail, language: lang }),
  identities: () => request<{ connected: ProviderId[] }>('GET', '/api/auth/identities'),
};

/** Enabled providers never change while the page is open: ask once. */
let providersOnce: Promise<ProviderId[]> | null = null;
export function enabledProviders(): Promise<ProviderId[]> {
  providersOnce ??= api.providers().then((r) => r.providers).catch(() => []);
  return providersOnce;
}

/** A normal link (not fetch): the browser itself must travel to the provider and back. */
export const socialStartUrl = (provider: ProviderId, mode: 'login' | 'link' = 'login') =>
  `/api/auth/${provider}/start${mode === 'link' ? '?mode=link' : ''}`;
