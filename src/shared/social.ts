// Sign-in providers, shared by server and browser.

export const PROVIDERS = [
  { id: 'google', title: 'Google' },
  { id: 'x', title: 'X' },
  { id: 'telegram', title: 'Telegram' },
] as const;

export type ProviderId = (typeof PROVIDERS)[number]['id'];

export const isProviderId = (v: unknown): v is ProviderId => PROVIDERS.some((p) => p.id === v);

export const providerTitle = (id: ProviderId): string => PROVIDERS.find((p) => p.id === id)!.title;

/**
 * Reasons the server sends back as /?auth_error=<code> after a failed sign-in.
 * The browser shows them with the translation key "auth.err.<code>".
 */
export const AUTH_ERROR_CODES = ['cancelled', 'expired', 'provider', 'taken', 'login_required', 'disabled'] as const;

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];

export const isAuthErrorCode = (v: unknown): v is AuthErrorCode =>
  (AUTH_ERROR_CODES as readonly unknown[]).includes(v);
