import type { Db } from '../../db/pool.ts';
import { feedbackSchema, firstIssue, type FeedbackCategory } from '../../../shared/validation.ts';
import type { PublicUser } from '../../../shared/types.ts';
import { badRequest, tooManyRequests } from '../../errors.ts';
import type { Mailer } from './mailer.ts';

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 3;

const CATEGORY_TITLE: Record<FeedbackCategory, string> = {
  bug: 'Bug report',
  suggestion: 'Suggestion',
  other: 'Message',
};

export interface FeedbackRow {
  id: number;
  category: FeedbackCategory;
  message: string;
  contactEmail: string | null;
  login: string | null;
  createdAt: Date;
  emailedAt: Date | null;
}

export class FeedbackService {
  private readonly db: Db;
  private readonly mailer: Mailer | null;
  private readonly log: (msg: string, err?: unknown) => void;
  private readonly recent = new Map<string, number[]>();

  constructor(deps: { db: Db; mailer: Mailer | null; log?: (msg: string, err?: unknown) => void }) {
    this.db = deps.db;
    this.mailer = deps.mailer;
    this.log = deps.log ?? ((msg, err) => console.error(msg, err ?? ''));
  }

  /**
   * Saves the message first (so it is never lost), then e-mails it.
   * A mail problem is logged, not shown to the sender: their message is safe.
   */
  async submit(user: PublicUser | null, input: unknown, ip: string): Promise<{ emailed: boolean }> {
    const parsed = feedbackSchema.safeParse(input);
    if (!parsed.success) throw badRequest(firstIssue(parsed.error));
    const { category, message, contactEmail, language } = parsed.data;
    this.checkRate(user ? `user:${user.id}` : `ip:${ip}`);

    // A logged-in user's own e-mail is the natural reply address.
    let replyTo = contactEmail || null;
    if (!replyTo && user) {
      const { rows } = await this.db.query<{ email: string | null }>('SELECT email FROM users WHERE id = $1', [user.id]);
      replyTo = rows[0]?.email ?? null;
    }

    const { rows } = await this.db.query<{ id: number }>(
      `INSERT INTO feedback (user_id, category, message, contact_email, language)
       VALUES ($1, $2, $3, $4, $5) RETURNING id::int AS id`,
      [user?.id ?? null, category, message, replyTo, language ?? null],
    );
    const id = rows[0]!.id;

    if (!this.mailer) return { emailed: false };
    try {
      const who = user ? `${user.login} (${user.role}, user #${user.id})` : 'a guest';
      await this.mailer.send({
        subject: `[Weather Radio] ${CATEGORY_TITLE[category]} from ${user ? user.login : 'a guest'}`,
        text: [
          `${CATEGORY_TITLE[category]} #${id} from ${who}`,
          `Reply to: ${replyTo ?? '(no e-mail given)'}`,
          `Language: ${language ?? 'unknown'}`,
          '',
          message,
        ].join('\n'),
        ...(replyTo ? { replyTo } : {}),
      });
      await this.db.query('UPDATE feedback SET emailed_at = now() WHERE id = $1', [id]);
      return { emailed: true };
    } catch (err) {
      this.log(`Feedback #${id} was saved but could not be e-mailed`, err);
      return { emailed: false };
    }
  }

  async latest(limit = 20): Promise<FeedbackRow[]> {
    const { rows } = await this.db.query<FeedbackRow>(
      `SELECT f.id::int AS id, f.category, f.message, f.contact_email AS "contactEmail", u.login,
              f.created_at AS "createdAt", f.emailed_at AS "emailedAt"
         FROM feedback f LEFT JOIN users u ON u.id = f.user_id
        ORDER BY f.created_at DESC LIMIT $1`,
      [limit],
    );
    return rows;
  }

  private checkRate(key: string): void {
    const now = Date.now();
    const times = (this.recent.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
    if (times.length >= MAX_PER_WINDOW) throw tooManyRequests('err.feedbackTooMany');
    times.push(now);
    this.recent.set(key, times);
  }
}
