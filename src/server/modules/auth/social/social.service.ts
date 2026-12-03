import { loginSchema, firstIssue } from '../../../../shared/validation.ts';
import { RESERVED_LOGINS } from '../../../../shared/validation.ts';
import type { AuthErrorCode, ProviderId } from '../../../../shared/social.ts';
import type { PublicUser } from '../../../../shared/types.ts';
import { badRequest, conflict } from '../../../errors.ts';
import type { UsersRepository } from '../../users/users.repository.ts';
import type { AuthService, LoginResult } from '../auth.service.ts';
import type { IdentitiesRepository } from './identities.repository.ts';
import { pkceChallenge } from './oauth.ts';
import type { Provider, SocialProfile, TokenResponse } from './providers.ts';

export type SignInOutcome =
  | { kind: 'session'; login: LoginResult } // known account → logged in
  | { kind: 'linked'; provider: ProviderId } // connected to the logged-in user
  | { kind: 'new' } // first visit → the user picks a chat login next
  | { kind: 'error'; code: AuthErrorCode };

export class SocialAuthService {
  private readonly providers: Map<ProviderId, Provider>;
  private readonly identities: IdentitiesRepository;
  private readonly users: UsersRepository;
  private readonly auth: AuthService;
  private readonly publicUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(deps: {
    providers: Map<ProviderId, Provider>;
    identities: IdentitiesRepository;
    users: UsersRepository;
    auth: AuthService;
    publicUrl: string;
    fetchFn?: typeof fetch;
  }) {
    this.providers = deps.providers;
    this.identities = deps.identities;
    this.users = deps.users;
    this.auth = deps.auth;
    this.publicUrl = deps.publicUrl;
    this.fetchFn = deps.fetchFn ?? fetch;
  }

  enabled(): ProviderId[] {
    return [...this.providers.keys()];
  }

  provider(id: string): Provider | null {
    return this.providers.get(id as ProviderId) ?? null;
  }

  redirectUri(id: ProviderId): string {
    return `${this.publicUrl}/api/auth/${id}/callback`;
  }

  /** Where to send the browser to start signing in. */
  authorizeUrl(p: Provider, state: string, verifier: string): string {
    const url = new URL(p.authorizeUrl);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: p.clientId,
      redirect_uri: this.redirectUri(p.id),
      scope: p.scope,
      state,
      code_challenge: pkceChallenge(verifier),
      code_challenge_method: 'S256',
      ...(p.id === 'google' ? { prompt: 'select_account' } : {}),
    }).toString();
    return url.toString();
  }

  /** Server-to-server: trade the one-time code for tokens, then find out who the user is. */
  async exchange(p: Provider, code: string, verifier: string): Promise<SocialProfile> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri(p.id),
      client_id: p.clientId,
      code_verifier: verifier,
      ...(p.clientAuth === 'body' ? { client_secret: p.clientSecret } : {}),
    });
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
    if (p.clientAuth === 'basic') {
      headers.authorization = `Basic ${Buffer.from(`${p.clientId}:${p.clientSecret}`).toString('base64')}`;
    }
    const res = await this.fetchFn(p.tokenUrl, { method: 'POST', headers, body, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`${p.id} token endpoint answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return p.profile((await res.json()) as TokenResponse, this.fetchFn);
  }

  /**
   * What to do with a confirmed provider account.
   *
   * Deliberately NOT done: "the Google e-mail matches an existing user, so log
   * into that user". Our sign-up does not verify e-mails, so an attacker could
   * register victim@gmail.com with a password first and later share the
   * account with the real owner ("pre-account takeover"). Existing users
   * connect providers themselves, while logged in, from Settings.
   */
  async signIn(profile: SocialProfile, current: PublicUser | null, mode: 'login' | 'link'): Promise<SignInOutcome> {
    const owner = await this.identities.findUser(profile.provider, profile.providerUserId);

    if (mode === 'link') {
      if (!current) return { kind: 'error', code: 'login_required' };
      if (owner) return owner.id === current.id ? { kind: 'linked', provider: profile.provider } : { kind: 'error', code: 'taken' };
      const ok = await this.identities.link(current.id, profile.provider, profile.providerUserId);
      return ok ? { kind: 'linked', provider: profile.provider } : { kind: 'error', code: 'taken' };
    }

    if (owner) return { kind: 'session', login: await this.auth.startSession(owner) };
    return { kind: 'new' };
  }

  connectedProviders(userId: number): Promise<ProviderId[]> {
    return this.identities.providersOf(userId);
  }

  /** A login suggestion from the provider's name: "Jan Kowalski" → "Jan_Kowalski". */
  async suggestLogin(profile: SocialProfile): Promise<string> {
    let base = (profile.displayName ?? '')
      .normalize('NFKC')
      .replace(/\s+/g, '_')
      .replace(/[^\p{L}\p{N}_-]/gu, '')
      .slice(0, 16);
    if (base.length < 3 || RESERVED_LOGINS.includes(base.toLowerCase())) base = `listener${base}`.slice(0, 16);
    if (!(await this.users.existsLogin(base))) return base;
    for (let i = 2; i < 1000; i++) {
      const candidate = `${base}${i}`;
      if (!(await this.users.existsLogin(candidate))) return candidate;
    }
    return `${base}${Date.now() % 10000}`;
  }

  /** The last step of a first sign-in: the user picked a chat login. */
  async completeSignup(profile: SocialProfile, rawLogin: unknown): Promise<LoginResult> {
    const parsed = loginSchema.safeParse(rawLogin);
    if (!parsed.success) throw badRequest(firstIssue(parsed.error));
    const login = parsed.data;
    if (await this.users.existsLogin(login)) throw conflict('err.loginTaken');

    // Someone may have finished signing up with this account in another tab meanwhile.
    const owner = await this.identities.findUser(profile.provider, profile.providerUserId);
    if (owner) return this.auth.startSession(owner);

    // Keep a verified e-mail only if no other account uses it (see signIn above).
    const email = profile.verifiedEmail && !(await this.users.existsEmail(profile.verifiedEmail)) ? profile.verifiedEmail : null;
    try {
      const user = await this.identities.createUserWithIdentity({
        login,
        email,
        provider: profile.provider,
        providerUserId: profile.providerUserId,
      });
      return this.auth.startSession(user);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw conflict('err.loginTaken');
      throw err;
    }
  }
}
