import type { Presence, PublicUser } from '../../../shared/types.ts';

/**
 * Who is on the site right now. One entry per open connection (tab).
 * This replaces the five parallel arrays of v1 with a single Map,
 * so a user's login and role can never get out of line again.
 */
export class PresenceTracker {
  private readonly connections = new Map<string, PublicUser | null>();

  connect(socketId: string, user: PublicUser | null): void {
    this.connections.set(socketId, user);
  }

  /** Returns the user if this was their LAST open tab (they are now offline). */
  disconnect(socketId: string): PublicUser | null {
    const user = this.connections.get(socketId) ?? null;
    this.connections.delete(socketId);
    if (!user) return null;
    for (const other of this.connections.values()) if (other?.id === user.id) return null;
    return user;
  }

  snapshot(): Presence {
    let guests = 0;
    const online = new Map<number, PublicUser>();
    for (const user of this.connections.values()) {
      if (user) online.set(user.id, user);
      else guests++;
    }
    return {
      guests,
      online: [...online.values()].sort((a, b) => a.login.localeCompare(b.login)),
    };
  }
}
