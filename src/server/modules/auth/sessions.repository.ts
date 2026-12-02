import type { Db } from '../../db/pool.ts';
import type { PublicUser } from '../../../shared/types.ts';

export class SessionsRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async create(tokenHash: string, userId: number, expiresAt: Date): Promise<void> {
    await this.db.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [
      tokenHash,
      userId,
      expiresAt,
    ]);
  }

  async findUser(tokenHash: string): Promise<PublicUser | null> {
    const { rows } = await this.db.query<PublicUser>(
      `SELECT u.id::int AS id, u.login, u.role
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [tokenHash],
    );
    return rows[0] ?? null;
  }

  async delete(tokenHash: string): Promise<void> {
    await this.db.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
  }

  async deleteExpired(): Promise<number> {
    const { rowCount } = await this.db.query('DELETE FROM sessions WHERE expires_at <= now()');
    return rowCount ?? 0;
  }
}
