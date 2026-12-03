import crypto from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { registerSchema, loginRequestSchema, firstIssue } from '../../../shared/validation.ts';
import type { PublicUser } from '../../../shared/types.ts';
import { badRequest, conflict, unauthorized } from '../../errors.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import type { SessionsRepository } from './sessions.repository.ts';

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// A real hash of a random password. Used when the login does not exist so
// that "unknown login" and "wrong password" take the same time to answer.
const DUMMY_HASH_PROMISE = hash(crypto.randomUUID());

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export interface LoginResult {
  user: PublicUser;
  /** Goes into the cookie. Only its hash is stored in the database. */
  token: string;
  expiresAt: Date;
}

export class AuthService {
  private readonly users: UsersRepository;
  private readonly sessions: SessionsRepository;

  constructor(users: UsersRepository, sessions: SessionsRepository) {
    this.users = users;
    this.sessions = sessions;
  }

  async register(input: unknown): Promise<LoginResult> {
    const parsed = registerSchema.safeParse(input);
    if (!parsed.success) throw badRequest(firstIssue(parsed.error));
    const { login, email, password } = parsed.data;

    // Friendly messages for the common case...
    if (await this.users.existsLogin(login)) throw conflict('err.loginTaken');
    if (await this.users.existsEmail(email)) throw conflict('err.emailTaken');

    // ...and the unique indexes catch the rare race between two sign-ups.
    let user: PublicUser;
    try {
      user = await this.users.create({ login, email, passwordHash: await hash(password) });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw conflict('err.loginOrEmailTaken');
      throw err;
    }
    return this.startSession(user);
  }

  async login(input: unknown): Promise<LoginResult> {
    const parsed = loginRequestSchema.safeParse(input);
    if (!parsed.success) throw badRequest(firstIssue(parsed.error));

    const row = await this.users.findByLoginOrEmail(parsed.data.login);
    // Accounts made with Google/X/Telegram have no password: they always fail here,
    // after the same amount of work as a wrong password.
    const passwordOk = await verify(row?.passwordHash ?? (await DUMMY_HASH_PROMISE), parsed.data.password);
    // One message for every case, so nobody can probe which logins exist.
    if (!row || !row.passwordHash || !passwordOk) throw unauthorized('err.wrongCredentials');

    return this.startSession({ id: row.id, login: row.login, role: row.role });
  }

  async logout(token: string | undefined): Promise<void> {
    if (token) await this.sessions.delete(hashToken(token));
  }

  async userFromToken(token: string | undefined): Promise<PublicUser | null> {
    if (!token) return null;
    return this.sessions.findUser(hashToken(token));
  }

  /** Logs a user in (used by password login, registration and social sign-in). */
  async startSession(user: PublicUser): Promise<LoginResult> {
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await this.sessions.create(hashToken(token), user.id, expiresAt);
    return { user, token, expiresAt };
  }
}
