import type { Db } from '../../db/pool.ts';
import type { PublicUser, Role } from '../../../shared/types.ts';

export interface UserRow extends PublicUser {
  email: string | null;
  /** null for accounts created with Google / X / Telegram */
  passwordHash: string | null;
}

const COLUMNS = `id::int AS id, login, email, role, password_hash AS "passwordHash"`;

export class UsersRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async findById(id: number): Promise<UserRow | null> {
    const { rows } = await this.db.query<UserRow>(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  /** Users may log in with their login or their e-mail. */
  async findByLoginOrEmail(value: string): Promise<UserRow | null> {
    const { rows } = await this.db.query<UserRow>(
      `SELECT ${COLUMNS} FROM users WHERE lower(login) = lower($1) OR lower(email) = lower($1) LIMIT 1`,
      [value],
    );
    return rows[0] ?? null;
  }

  async existsLogin(login: string): Promise<boolean> {
    const { rowCount } = await this.db.query('SELECT 1 FROM users WHERE lower(login) = lower($1)', [login]);
    return (rowCount ?? 0) > 0;
  }

  async existsEmail(email: string): Promise<boolean> {
    const { rowCount } = await this.db.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [email]);
    return (rowCount ?? 0) > 0;
  }

  async create(input: { login: string; email: string | null; passwordHash: string | null }): Promise<PublicUser> {
    const { rows } = await this.db.query<PublicUser>(
      `INSERT INTO users (login, email, password_hash) VALUES ($1, $2, $3)
       RETURNING id::int AS id, login, role`,
      [input.login, input.email, input.passwordHash],
    );
    return rows[0]!;
  }

  async count(): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
    return rows[0]!.n;
  }

  async touchLastSeen(id: number): Promise<void> {
    await this.db.query('UPDATE users SET last_seen_at = now() WHERE id = $1', [id]);
  }

  async setRole(login: string, role: Role): Promise<boolean> {
    const { rowCount } = await this.db.query('UPDATE users SET role = $2 WHERE lower(login) = lower($1)', [login, role]);
    return (rowCount ?? 0) > 0;
  }
}
