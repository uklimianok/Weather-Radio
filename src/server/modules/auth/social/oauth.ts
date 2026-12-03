// Small building blocks of the OAuth 2.0 / OpenID Connect "authorization code" flow.
//
//  1. We send the browser to the provider with a random `state` and a PKCE
//     `code_challenge` (= SHA-256 of a secret `code_verifier` we keep).
//  2. The provider sends the browser back to us with a one-time `code`.
//  3. Our SERVER trades the code (+ the verifier + our client secret) for tokens.
//
// `state` proves the answer belongs to a sign-in this browser started (CSRF);
// PKCE proves the code is redeemed by whoever started the flow.

import crypto from 'node:crypto';

export const randomToken = (bytes = 32): string => crypto.randomBytes(bytes).toString('base64url');

export function pkceChallenge(verifier: string): string {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

/** Constant-time string comparison (no timing hints about how much matched). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export type Claims = Record<string, unknown>;

/**
 * Reads the claims of an OpenID Connect ID token and checks who issued it,
 * who it is for, and that it hasn't expired.
 *
 * The signature is not checked, on purpose: we receive the token directly from
 * the provider's token endpoint over HTTPS, in an exchange authenticated with
 * our client secret. OpenID Connect Core 1.0, section 3.1.3.7, allows TLS
 * server validation to replace the signature check in exactly this case.
 * (Never use this for ID tokens that come through the browser.)
 */
export function idTokenClaims(idToken: string, expect: { issuers: string[]; audience: string; now?: number }): Claims {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('ID token is not a JWT');
  const claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as Claims;

  if (!expect.issuers.includes(String(claims.iss))) throw new Error(`Unexpected ID token issuer: ${String(claims.iss)}`);
  const aud = claims.aud;
  const audiences = Array.isArray(aud) ? aud.map(String) : [String(aud)];
  if (!audiences.includes(expect.audience)) throw new Error('ID token is meant for another app');
  const nowSec = Math.floor((expect.now ?? Date.now()) / 1000);
  if (typeof claims.exp !== 'number' || claims.exp < nowSec - 60) throw new Error('ID token has expired');
  return claims;
}
