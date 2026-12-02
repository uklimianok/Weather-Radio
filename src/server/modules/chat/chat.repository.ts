import type { Db } from '../../db/pool.ts';
import type { ChatMessage, PublicUser, Role } from '../../../shared/types.ts';

interface MessageRow {
  id: number;
  text: string;
  sentAt: Date;
  authorId: number | null;
  authorLogin: string | null;
  authorRole: Role | null;
}

const SELECT = `
  SELECT m.id::int AS id, m.text, m.sent_at AS "sentAt",
         u.id::int AS "authorId", u.login AS "authorLogin", u.role AS "authorRole"
    FROM chat_messages m
    LEFT JOIN users u ON u.id = m.user_id`;

function toMessage(r: MessageRow): ChatMessage {
  const author: PublicUser | null =
    r.authorId === null ? null : { id: r.authorId, login: r.authorLogin!, role: r.authorRole! };
  return { id: r.id, text: r.text, sentAt: r.sentAt.toISOString(), author };
}

export class ChatRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** The latest visible messages, oldest first. */
  async recent(limit = 100): Promise<ChatMessage[]> {
    const { rows } = await this.db.query<MessageRow>(
      `SELECT * FROM (${SELECT} WHERE m.deleted_at IS NULL ORDER BY m.sent_at DESC, m.id DESC LIMIT $1) t
       ORDER BY "sentAt", id`,
      [limit],
    );
    return rows.map(toMessage);
  }

  /** userId = null writes a system message. */
  async insert(userId: number | null, text: string): Promise<ChatMessage> {
    const { rows } = await this.db.query<{ id: number }>(
      'INSERT INTO chat_messages (user_id, text) VALUES ($1, $2) RETURNING id::int AS id',
      [userId, text],
    );
    return (await this.findById(rows[0]!.id))!;
  }

  async findById(id: number): Promise<ChatMessage | null> {
    const { rows } = await this.db.query<MessageRow>(`${SELECT} WHERE m.id = $1 AND m.deleted_at IS NULL`, [id]);
    return rows[0] ? toMessage(rows[0]) : null;
  }

  async softDelete(id: number, deletedBy: number): Promise<boolean> {
    const { rowCount } = await this.db.query(
      'UPDATE chat_messages SET deleted_at = now(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL',
      [id, deletedBy],
    );
    return (rowCount ?? 0) > 0;
  }
}
