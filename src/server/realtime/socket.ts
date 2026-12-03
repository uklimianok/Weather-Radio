// Real-time layer. Think of each handler as a tiny controller: it reads
// WHO is calling from socket.data (filled from the session cookie when the
// connection opened), calls a service, and broadcasts the result.

import type { FastifyInstance } from 'fastify';
import { Server, type Socket } from 'socket.io';
import { STATION_IDS, isStationId, type StationId } from '../../shared/stations.ts';
import type { ClientToServerEvents, ListenerCounts, PublicUser, Result, ServerToClientEvents } from '../../shared/types.ts';
import { AppError } from '../errors.ts';
import { readSessionToken } from '../modules/auth/auth.routes.ts';
import type { AuthService } from '../modules/auth/auth.service.ts';
import type { ChatService } from '../modules/chat/chat.service.ts';
import type { PresenceTracker } from '../modules/presence/presence.ts';
import type { RadioService } from '../modules/radio/radio.service.ts';
import type { UsersRepository } from '../modules/users/users.repository.ts';

interface SocketData {
  user: PublicUser | null;
  stationId: StationId | null;
}

export type IoServer = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
type IoSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

const stationRoom = (id: StationId) => `station:${id}`;
const userRoom = (id: number) => `user:${id}`;

export function createSocketServer(app: FastifyInstance): IoServer {
  return new Server(app.server, { serveClient: false });
}

export function registerSocketHandlers(
  io: IoServer,
  app: FastifyInstance,
  deps: { auth: AuthService; chat: ChatService; radio: RadioService; presence: PresenceTracker; users: UsersRepository },
) {
  const { auth, chat, radio, presence, users } = deps;

  const listenerCounts = (): ListenerCounts =>
    Object.fromEntries(STATION_IDS.map((id) => [id, io.sockets.adapter.rooms.get(stationRoom(id))?.size ?? 0])) as ListenerCounts;

  const broadcastPresence = () => io.emit('presence:update', presence.snapshot());
  const broadcastListeners = () => io.emit('radio:listeners', listenerCounts());

  /** Runs a service call and answers the browser with { ok } or { ok: false, error }. */
  async function handle(socket: IoSocket, ack: unknown, action: () => Promise<void>) {
    const reply = typeof ack === 'function' ? (ack as (r: Result) => void) : () => {};
    try {
      await action();
      reply({ ok: true });
    } catch (err) {
      if (err instanceof AppError) {
        reply({ ok: false, ...err.toJSON() });
      } else {
        app.log.error({ err, socket: socket.id }, 'Socket handler failed');
        reply({ ok: false, ...new AppError(500, 'err.server').toJSON() });
      }
    }
  }

  // Runs once per connection, before 'connection': who is this?
  io.use(async (socket, next) => {
    try {
      socket.data.user = await auth.userFromToken(readSessionToken(app, socket.handshake.headers.cookie));
      socket.data.stationId = null;
      next();
    } catch (err) {
      next(err as Error);
    }
  });

  io.on('connection', async (socket) => {
    const user = socket.data.user;
    presence.connect(socket.id, user);
    if (user) await socket.join(userRoom(user.id));

    socket.emit('chat:history', await chat.history());
    socket.emit('radio:listeners', listenerCounts());
    broadcastPresence();

    socket.on('time:sync', (ack) => {
      if (typeof ack === 'function') ack(Date.now());
    });

    socket.on('radio:tune', async (stationId, ack) => {
      if (stationId !== null && !isStationId(stationId)) return;
      if (socket.data.stationId) await socket.leave(stationRoom(socket.data.stationId));
      socket.data.stationId = stationId;
      if (stationId) await socket.join(stationRoom(stationId));
      if (typeof ack === 'function') ack(stationId ? radio.nowPlaying(stationId) : null);
      broadcastListeners();
    });

    // Every browser gets the messages of all rooms (they are small), so the
    // tabs can show unread counters. The message itself says its room.
    socket.on('chat:send', (input, ack) =>
      handle(socket, ack, async () => {
        io.emit('chat:message', await chat.send(socket.data.user, input));
      }),
    );

    socket.on('chat:delete', (messageId, ack) =>
      handle(socket, ack, async () => {
        io.emit('chat:deleted', await chat.delete(socket.data.user, messageId));
      }),
    );

    socket.on('mod:ban', (input, ack) =>
      handle(socket, ack, async () => {
        const { target, notice } = await chat.ban(socket.data.user, input);
        io.emit('chat:message', notice);
        io.to(userRoom(target.id)).emit('notice', 'notice.banned');
      }),
    );

    socket.on('mod:unban', (input, ack) =>
      handle(socket, ack, async () => {
        const { notice } = await chat.unban(socket.data.user, input);
        io.emit('chat:message', notice);
      }),
    );

    socket.on('disconnect', () => {
      const wentOffline = presence.disconnect(socket.id);
      if (wentOffline) users.touchLastSeen(wentOffline.id).catch((err) => app.log.error(err));
      broadcastPresence();
      if (socket.data.stationId) broadcastListeners();
    });
  });
}
