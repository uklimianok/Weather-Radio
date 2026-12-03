import { banSchema, chatSendSchema, firstIssue, unbanSchema } from '../../../shared/validation.ts';
import { ROLE_RANK, canFormat, type ChatHistory, type ChatMessage, type PublicUser } from '../../../shared/types.ts';
import { translate, type Key, type Params } from '../../../shared/i18n/index.ts';
import type { StationId } from '../../../shared/stations.ts';
import { badRequest, forbidden, notFound, tooManyRequests, unauthorized } from '../../errors.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import type { BansRepository } from './bans.repository.ts';
import type { ChatRepository } from './chat.repository.ts';

const RATE_WINDOW_MS = 10_000;
const RATE_MAX_MESSAGES = 5;

/**
 * All chat rules live here. The socket layer only passes in WHO is acting
 * (taken from the server-side session, never from the message body)
 * and WHAT they want.
 */
export class ChatService {
  private readonly chat: ChatRepository;
  private readonly bans: BansRepository;
  private readonly users: UsersRepository;
  private readonly now: () => number;
  private readonly sendTimes = new Map<number, number[]>();

  constructor(deps: { chat: ChatRepository; bans: BansRepository; users: UsersRepository; now?: () => number }) {
    this.chat = deps.chat;
    this.bans = deps.bans;
    this.users = deps.users;
    this.now = deps.now ?? Date.now;
  }

  /** The latest messages of all six rooms, sent once when a browser connects. */
  history(): Promise<ChatHistory> {
    return this.chat.recentByRoom();
  }

  async send(user: PublicUser | null, input: unknown): Promise<ChatMessage> {
    if (!user) throw unauthorized('err.loginToChat');

    const parsed = chatSendSchema.safeParse(input);
    if (!parsed.success) throw badRequest(firstIssue(parsed.error));

    const ban = await this.bans.findActive(user.id);
    if (ban) {
      const left = Math.max(1, Math.ceil((ban.expiresAt.getTime() - this.now()) / 60_000));
      throw forbidden('err.banned', { duration: left, reason: ban.reason });
    }

    const { room, text, replyTo } = parsed.data;
    if (replyTo !== undefined) {
      const original = await this.chat.findById(replyTo); // null if missing or deleted
      if (!original || original.room !== room) throw badRequest('err.replyGone');
    }

    // One flood limit across all rooms, so spam can't be spread over six rooms.
    this.checkRate(user.id);

    // Formatting is a moderator/admin privilege. The role is read fresh from the
    // database (a demoted moderator loses it at once) and stored with the message.
    const fresh = await this.users.findById(user.id);
    if (!fresh) throw unauthorized();

    // The text is stored exactly as typed. Making it safe for HTML is the
    // browser's job: it builds elements from parsed data and text nodes,
    // never from innerHTML.
    return this.chat.insert(user.id, room, text, { replyTo: replyTo ?? null, formatted: canFormat(fresh.role) });
  }

  async delete(actor: PublicUser | null, messageId: unknown): Promise<number> {
    const mod = await this.requireModerator(actor);
    if (typeof messageId !== 'number') throw badRequest();

    const message = await this.chat.findById(messageId);
    if (!message) throw notFound('err.messageNotFound');
    if (message.author && message.author.id !== mod.id && ROLE_RANK[message.author.role] >= ROLE_RANK[mod.role]) {
      throw forbidden('err.cannotDeleteHigher');
    }
    await this.chat.softDelete(messageId, mod.id);
    return messageId;
  }

  async ban(actor: PublicUser | null, input: unknown): Promise<{ target: PublicUser; notice: ChatMessage }> {
    const mod = await this.requireModerator(actor);
    const parsed = banSchema.safeParse(input);
    if (!parsed.success) throw badRequest(firstIssue(parsed.error));
    const { userId, reason, minutes, room } = parsed.data;

    const target = await this.users.findById(userId);
    if (!target) throw notFound('err.userNotFound');
    if (target.id === mod.id) throw badRequest('err.cannotBanSelf');
    if (ROLE_RANK[target.role] >= ROLE_RANK[mod.role]) throw forbidden('err.cannotBanHigher');

    await this.bans.create({ userId, reason, minutes, createdBy: mod.id });
    // The ban covers every room; the notice goes where the trouble was.
    const notice = await this.systemMessage(room, 'sys.banned', { target: target.login, mod: mod.login, duration: minutes, reason });
    return { target: { id: target.id, login: target.login, role: target.role }, notice };
  }

  async unban(actor: PublicUser | null, input: unknown): Promise<{ target: PublicUser; notice: ChatMessage }> {
    const mod = await this.requireModerator(actor);
    const parsed = unbanSchema.safeParse(input);
    if (!parsed.success) throw badRequest(firstIssue(parsed.error));
    const { userId, room } = parsed.data;
    const target = await this.users.findById(userId);
    if (!target) throw notFound('err.userNotFound');
    if ((await this.bans.revokeActive(userId)) === 0) throw badRequest('err.notBanned', { login: target.login });
    const notice = await this.systemMessage(room, 'sys.unbanned', { target: target.login, mod: mod.login });
    return { target: { id: target.id, login: target.login, role: target.role }, notice };
  }

  /** A system message: stored with its code (for translation) and its English text. */
  private systemMessage(room: StationId, code: Key, params: Params): Promise<ChatMessage> {
    return this.chat.insert(null, room, translate('en', code, params), { system: { code, params } });
  }

  /**
   * The role is re-read from the database: if an admin demoted someone a
   * minute ago, their old browser tab must not keep moderator powers.
   */
  private async requireModerator(actor: PublicUser | null): Promise<PublicUser> {
    if (!actor) throw unauthorized();
    const fresh = await this.users.findById(actor.id);
    if (!fresh || ROLE_RANK[fresh.role] < ROLE_RANK.moderator) throw forbidden('err.modsOnly');
    return { id: fresh.id, login: fresh.login, role: fresh.role };
  }

  private checkRate(userId: number): void {
    const now = this.now();
    const recent = (this.sendTimes.get(userId) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
    if (recent.length >= RATE_MAX_MESSAGES) throw tooManyRequests('err.tooFast');
    recent.push(now);
    this.sendTimes.set(userId, recent);
  }
}
