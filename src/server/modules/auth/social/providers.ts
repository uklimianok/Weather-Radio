// The three sign-in providers. Each one is the same authorization-code flow
// with PKCE; they differ only in URLs, scopes and how we learn who the user is.
//
//   Google    OpenID Connect — the ID token says who the user is (+ verified e-mail)
//   Telegram  OpenID Connect (the 2026 "Log In With Telegram") — same idea, no e-mail
//   X         plain OAuth 2.0 — we ask GET /2/users/me with the access token, no e-mail

import type { Config } from '../../../config.ts';
import type { ProviderId } from '../../../../shared/social.ts';
import { idTokenClaims, type Claims } from './oauth.ts';

export interface SocialProfile {
  provider: ProviderId;
  /** the provider's stable id for this person — never changes, unlike names */
  providerUserId: string;
  /** only when the provider vouches for it (Google with email_verified) */
  verifiedEmail: string | null;
  /** something to suggest as a chat login */
  displayName: string | null;
}

export interface TokenResponse {
  access_token?: string;
  id_token?: string;
}

export interface Provider {
  id: ProviderId;
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  /** Google wants the secret in the form body; X and Telegram want HTTP Basic auth */
  clientAuth: 'body' | 'basic';
  profile(tokens: TokenResponse, fetchFn: typeof fetch): Promise<SocialProfile>;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

function requireIdToken(tokens: TokenResponse): string {
  if (!tokens.id_token) throw new Error('The provider sent no ID token');
  return tokens.id_token;
}

export function configuredProviders(config: Config): Map<ProviderId, Provider> {
  const list: Provider[] = [];

  if (config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET) {
    const clientId = config.GOOGLE_CLIENT_ID;
    list.push({
      id: 'google',
      clientId,
      clientSecret: config.GOOGLE_CLIENT_SECRET,
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      scope: 'openid email profile',
      clientAuth: 'body',
      async profile(tokens) {
        const c: Claims = idTokenClaims(requireIdToken(tokens), {
          issuers: ['https://accounts.google.com', 'accounts.google.com'],
          audience: clientId,
        });
        return {
          provider: 'google',
          providerUserId: String(c.sub),
          verifiedEmail: c.email_verified === true ? str(c.email) : null,
          displayName: str(c.given_name) ?? str(c.name) ?? str(c.email)?.split('@')[0] ?? null,
        };
      },
    });
  }

  if (config.X_CLIENT_ID && config.X_CLIENT_SECRET) {
    list.push({
      id: 'x',
      clientId: config.X_CLIENT_ID,
      clientSecret: config.X_CLIENT_SECRET,
      authorizeUrl: 'https://x.com/i/oauth2/authorize',
      tokenUrl: 'https://api.x.com/2/oauth2/token',
      scope: 'users.read tweet.read', // /2/users/me needs both
      clientAuth: 'basic',
      async profile(tokens, fetchFn) {
        if (!tokens.access_token) throw new Error('X sent no access token');
        const res = await fetchFn('https://api.x.com/2/users/me', {
          headers: { authorization: `Bearer ${tokens.access_token}` },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw new Error(`X /2/users/me answered ${res.status}`);
        const body = (await res.json()) as { data?: { id?: string; username?: string; name?: string } };
        if (!body.data?.id) throw new Error('X sent no user id');
        return {
          provider: 'x',
          providerUserId: body.data.id,
          verifiedEmail: null,
          displayName: str(body.data.username) ?? str(body.data.name),
        };
      },
    });
  }

  if (config.TELEGRAM_CLIENT_ID && config.TELEGRAM_CLIENT_SECRET) {
    const clientId = config.TELEGRAM_CLIENT_ID;
    list.push({
      id: 'telegram',
      clientId,
      clientSecret: config.TELEGRAM_CLIENT_SECRET,
      authorizeUrl: 'https://oauth.telegram.org/auth',
      tokenUrl: 'https://oauth.telegram.org/token',
      scope: 'openid profile', // not "phone": we don't need anyone's number
      clientAuth: 'basic',
      async profile(tokens) {
        const c = idTokenClaims(requireIdToken(tokens), { issuers: ['https://oauth.telegram.org'], audience: clientId });
        return {
          provider: 'telegram',
          providerUserId: String(c.sub ?? c.id),
          verifiedEmail: null,
          displayName: str(c.preferred_username) ?? str(c.given_name) ?? str(c.name),
        };
      },
    });
  }

  return new Map(list.map((p) => [p.id, p]));
}
