import type { Db } from '../../db/pool.ts';
import { stripBbcode } from '../../../shared/bbcode.ts';
import { STATION_IDS, type StationId } from '../../../shared/stations.ts';
import type { ChatHistory, ChatMessage, PublicUser, Role } from '../../../shared/types.ts';

interface MessageRow {
  id: number;
  room: StationId;
  text: string;
  formatted: boolean;
  system: { code: string; params: Record<string, string | number> } | null;
  sentAt: Date;
  authorId: number | null;
  authorLogin: string | null;
  authorRole: Role | null;
  replyId: number | null;
  replyAuthor: string | null;
  replyText: string | null; // null when the original was deleted
  replyFormatted: boolean | null;
}

const QUOTE_LENGTH = 120;

// The message, its author, and — for replies — the original message and its author.
const SELECT = `
  SELECT m.id::int AS id, m.room, m.text, m.formatted, m.system, m.sent_at AS "sentAt",
         u.id::int AS "authorId", u.login AS "authorLogin", u.role AS "authorRole",
         r.id::int AS "replyId", ru.login AS "replyAuthor", r.formatted AS "replyFormatted",
         CASE WHEN r.deleted_at IS NULL THEN r.text END AS "replyText"
    FROM chat_messages m
    LEFT JOIN users u ON u.id = m.user_id
    LEFT JOIN chat_messages r ON r.id = m.reply_to
    LEFT JOIN users ru ON ru.id = r.user_id`;

/** A short one-line quote; formatting tags are removed only where they were real formatting. */
function quote(text: string, formatted: boolean): string {
  const plain = (formatted ? stripBbcode(text) : text).replace(/\s+/g, ' ').trim();
  return plain.length > QUOTE_LENGTH ? `${plain.slice(0, QUOTE_LENGTH - 1)}…` : plain;
}

function toMessage(r: MessageRow): ChatMessage {
  const author: PublicUser | null =
    r.authorId === null ? null : { id: r.authorId, login: r.authorLogin!, role: r.authorRole! };
  const replyTo =
    r.replyId === null
      ? null
      : { id: r.replyId, author: r.replyAuthor, text: r.replyText === null ? null : quote(r.replyText, !!r.replyFormatted) };
  return {
    id: r.id,
    room: r.room,
    text: r.text,
    formatted: r.formatted,
    sentAt: r.sentAt.toISOString(),
    author,
    replyTo,
    system: r.system,
  };
}

export class ChatRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /**
   * The latest visible messages of EVERY room, oldest first, in one query.
   * row_number() numbers the messages inside each room (PARTITION BY room),
   * so "WHERE n <= 100" keeps the newest 100 per room.
   */
  async recentByRoom(perRoom = 100): Promise<ChatHistory> {
    const { rows } = await this.db.query<MessageRow>(
      `SELECT id, room, text, formatted, system, "sentAt", "authorId", "authorLogin", "authorRole", "replyId", "replyAuthor", "replyText" FROM (
         SELECT t.*, row_number() OVER (PARTITION BY t.room ORDER BY t."sentAt" DESC, t.id DESC) AS n
           FROM (${SELECT} WHERE m.deleted_at IS NULL) t
       ) ranked
       WHERE n <= $1
       ORDER BY "sentAt", id`,
      [perRoom],
    );
    const history = Object.fromEntries(STATION_IDS.map((id) => [id, [] as ChatMessage[]])) as ChatHistory;
    for (const row of rows) history[row.room].push(toMessage(row));
    return history;
  }

  /** userId = null writes a system message. */
  async insert(
    userId: number | null,
    room: StationId,
    text: string,
    opts: { replyTo?: number | null; formatted?: boolean; system?: ChatMessage['system'] } = {},
  ): Promise<ChatMessage> {
    const { rows } = await this.db.query<{ id: number }>(
      `INSERT INTO chat_messages (user_id, room, text, reply_to, formatted, system)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id::int AS id`,
      [userId, room, text, opts.replyTo ?? null, opts.formatted ?? false, opts.system ?? null],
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
