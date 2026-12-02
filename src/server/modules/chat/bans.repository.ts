import type { Db } from '../../db/pool.ts';

export interface ActiveBan {
  reason: string;
  expiresAt: Date;
}

export class BansRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /**
   * The ban that ends last, if any is still running.
   * The database compares the times, so there are no time-zone tricks
   * like the getTimezoneOffset() juggling in v1.
   */
  async findActive(userId: number): Promise<ActiveBan | null> {
    const { rows } = await this.db.query<ActiveBan>(
      `SELECT reason, expires_at AS "expiresAt" FROM bans
        WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
        ORDER BY expires_at DESC LIMIT 1`,
      [userId],
    );
    return rows[0] ?? null;
  }

  async create(input: { userId: number; reason: string; minutes: number; createdBy: number }): Promise<Date> {
    const { rows } = await this.db.query<{ expiresAt: Date }>(
      `INSERT INTO bans (user_id, reason, created_by, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(mins => $4))
       RETURNING expires_at AS "expiresAt"`,
      [input.userId, input.reason, input.createdBy, input.minutes],
    );
    return rows[0]!.expiresAt;
  }

  async revokeActive(userId: number): Promise<number> {
    const { rowCount } = await this.db.query(
      'UPDATE bans SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()',
      [userId],
    );
    return rowCount ?? 0;
  }
}
