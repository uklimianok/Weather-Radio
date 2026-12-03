import type { Db } from '../../../db/pool.ts';
import type { PublicUser } from '../../../../shared/types.ts';
import type { ProviderId } from '../../../../shared/social.ts';

export class IdentitiesRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** The user this Google/X/Telegram account belongs to, if any. */
  async findUser(provider: ProviderId, providerUserId: string): Promise<PublicUser | null> {
    const { rows } = await this.db.query<PublicUser>(
      `SELECT u.id::int AS id, u.login, u.role
         FROM user_identities i JOIN users u ON u.id = i.user_id
        WHERE i.provider = $1 AND i.provider_user_id = $2`,
      [provider, providerUserId],
    );
    return rows[0] ?? null;
  }

  async providersOf(userId: number): Promise<ProviderId[]> {
    const { rows } = await this.db.query<{ provider: ProviderId }>(
      'SELECT provider FROM user_identities WHERE user_id = $1 ORDER BY provider',
      [userId],
    );
    return rows.map((r) => r.provider);
  }

  /** Returns false if the provider account or this user's slot for the provider is already taken. */
  async link(userId: number, provider: ProviderId, providerUserId: string): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `INSERT INTO user_identities (provider, provider_user_id, user_id) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [provider, providerUserId, userId],
    );
    return (rowCount ?? 0) > 0;
  }

  /** New user + identity in one transaction: either both exist afterwards, or neither. */
  async createUserWithIdentity(input: {
    login: string;
    email: string | null;
    provider: ProviderId;
    providerUserId: string;
  }): Promise<PublicUser> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<PublicUser>(
        `INSERT INTO users (login, email, password_hash) VALUES ($1, $2, NULL)
         RETURNING id::int AS id, login, role`,
        [input.login, input.email],
      );
      const user = rows[0]!;
      await client.query('INSERT INTO user_identities (provider, provider_user_id, user_id) VALUES ($1, $2, $3)', [
        input.provider,
        input.providerUserId,
        user.id,
      ]);
      await client.query('COMMIT');
      return user;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}
