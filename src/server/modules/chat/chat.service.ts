import { banSchema, chatTextSchema, firstIssue } from '../../../shared/validation.ts';
import { ROLE_RANK, type ChatMessage, type PublicUser } from '../../../shared/types.ts';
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

  history(): Promise<ChatMessage[]> {
    return this.chat.recent();
  }

  async send(user: PublicUser | null, rawText: unknown): Promise<ChatMessage> {
    if (!user) throw unauthorized('Log in to use the chat');

    const parsed = chatTextSchema.safeParse(rawText);
    if (!parsed.success) throw badRequest(firstIssue(parsed.error));

    const ban = await this.bans.findActive(user.id);
    if (ban) {
      const left = Math.max(1, Math.ceil((ban.expiresAt.getTime() - this.now()) / 60_000));
      throw forbidden(`You are banned from the chat for ${formatDuration(left)} more. Reason: ${ban.reason}`);
    }

    this.checkRate(user.id);
    // The text is stored exactly as typed. Making it safe for HTML is the
    // browser's job (it renders with textContent, never innerHTML).
    return this.chat.insert(user.id, parsed.data);
  }

  async delete(actor: PublicUser | null, messageId: unknown): Promise<number> {
    const mod = await this.requireModerator(actor);
    if (typeof messageId !== 'number') throw badRequest('Bad message id');

    const message = await this.chat.findById(messageId);
    if (!message) throw notFound('Message not found');
    if (message.author && message.author.id !== mod.id && ROLE_RANK[message.author.role] >= ROLE_RANK[mod.role]) {
      throw forbidden('You cannot delete messages of users with your role or higher');
    }
    await this.chat.softDelete(messageId, mod.id);
    return messageId;
  }

  async ban(actor: PublicUser | null, input: unknown): Promise<{ target: PublicUser; notice: ChatMessage }> {
    const mod = await this.requireModerator(actor);
    const parsed = banSchema.safeParse(input);
    if (!parsed.success) throw badRequest(firstIssue(parsed.error));
    const { userId, reason, minutes } = parsed.data;

    const target = await this.users.findById(userId);
    if (!target) throw notFound('User not found');
    if (target.id === mod.id) throw badRequest('You cannot ban yourself');
    if (ROLE_RANK[target.role] >= ROLE_RANK[mod.role]) throw forbidden('You cannot ban users with your role or higher');

    await this.bans.create({ userId, reason, minutes, createdBy: mod.id });
    const notice = await this.chat.insert(null, `${target.login} was banned by ${mod.login} for ${formatMinutes(minutes)}. Reason: ${reason}`);
    return { target: { id: target.id, login: target.login, role: target.role }, notice };
  }

  async unban(actor: PublicUser | null, userId: unknown): Promise<{ target: PublicUser; notice: ChatMessage }> {
    const mod = await this.requireModerator(actor);
    if (typeof userId !== 'number') throw badRequest('Bad user id');
    const target = await this.users.findById(userId);
    if (!target) throw notFound('User not found');
    if ((await this.bans.revokeActive(userId)) === 0) throw badRequest(`${target.login} is not banned`);
    const notice = await this.chat.insert(null, `${target.login} was unbanned by ${mod.login}.`);
    return { target: { id: target.id, login: target.login, role: target.role }, notice };
  }

  /**
   * The role is re-read from the database: if an admin demoted someone a
   * minute ago, their old browser tab must not keep moderator powers.
   */
  private async requireModerator(actor: PublicUser | null): Promise<PublicUser> {
    if (!actor) throw unauthorized();
    const fresh = await this.users.findById(actor.id);
    if (!fresh || ROLE_RANK[fresh.role] < ROLE_RANK.moderator) throw forbidden('Only moderators can do that');
    return { id: fresh.id, login: fresh.login, role: fresh.role };
  }

  private checkRate(userId: number): void {
    const now = this.now();
    const recent = (this.sendTimes.get(userId) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
    if (recent.length >= RATE_MAX_MESSAGES) throw tooManyRequests('You are sending messages too fast');
    recent.push(now);
    this.sendTimes.set(userId, recent);
  }
}

/** "45 minutes", "3 hours", "2 days" — rounded up, for "time left" messages. */
export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.ceil(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.ceil(minutes / (60 * 24));
  return `${days} day${days === 1 ? '' : 's'}`;
}

export function formatMinutes(minutes: number): string {
  if (minutes % (60 * 24) === 0) return `${minutes / (60 * 24)} day(s)`;
  if (minutes % 60 === 0) return `${minutes / 60} hour(s)`;
  return `${minutes} minute(s)`;
}
