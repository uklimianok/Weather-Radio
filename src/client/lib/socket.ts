import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/types.ts';

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

// Same origin as the page; the session cookie travels with the handshake.
export const socket: AppSocket = io({ withCredentials: true });

/**
 * After login/logout the cookie changes, but an open WebSocket still
 * belongs to the old identity. Reconnecting makes the server read the
 * new cookie — simple and impossible to get out of sync.
 */
export function reconnectSocket(): void {
  socket.disconnect();
  socket.connect();
}
