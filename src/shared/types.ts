// Data shapes and the full list of Socket.IO events.
// Socket.IO takes these interfaces as generics, so a typo in an event
// name or a wrong payload is a compile error on BOTH sides.

import type { StationId } from './stations.ts';

export type Role = 'user' | 'moderator' | 'admin';

/** Higher number = more power. Used for "can X moderate Y?" checks. */
export const ROLE_RANK: Record<Role, number> = { user: 1, moderator: 2, admin: 3 };

export interface PublicUser {
  id: number;
  login: string;
  role: Role;
}

export interface ChatMessage {
  id: number;
  /** null for messages written by the system (e.g. ban notices) */
  author: PublicUser | null;
  text: string;
  sentAt: string; // ISO 8601, UTC
}

export interface TrackInfo {
  id: number;
  artist: string;
  title: string;
  durationSec: number;
  explicit: boolean;
  url: string;
}

export interface NowPlaying {
  stationId: StationId;
  /** null when the station has no music yet */
  track: TrackInfo | null;
  /** server clock, epoch ms, when the current track started */
  startedAt: number;
}

export type ListenerCounts = Record<StationId, number>;

export interface Presence {
  guests: number;
  online: PublicUser[];
}

export interface HistoryEntry {
  artist: string;
  title: string;
  playedAt: string;
}

export interface WeatherReport {
  location: {
    name: string;
    country: string | null;
    latitude: number;
    longitude: number;
    /** IANA zone, e.g. "Europe/Warsaw" — the browser formats local time with it */
    timezone: string;
  };
  current: {
    temperatureC: number;
    feelsLikeC: number;
    humidity: number;
    pressureHpa: number;
    windSpeedMs: number;
    windDirectionDeg: number;
    weatherCode: number;
    isDay: boolean;
    description: string;
  };
  station: StationId;
  fetchedAt: string;
}

/** Every socket call that changes something answers with one of these. */
export type Result = { ok: true } | { ok: false; error: string };

export interface ServerToClientEvents {
  'radio:nowPlaying': (np: NowPlaying) => void;
  'radio:listeners': (counts: ListenerCounts) => void;
  'chat:history': (messages: ChatMessage[]) => void;
  'chat:message': (message: ChatMessage) => void;
  'chat:deleted': (messageId: number) => void;
  'presence:update': (presence: Presence) => void;
  notice: (text: string) => void;
}

export interface ClientToServerEvents {
  /** Join a station (or leave all with null). Answers with what is playing now. */
  'radio:tune': (stationId: StationId | null, ack: (np: NowPlaying | null) => void) => void;
  /** Clock sync: answers with the server's Date.now(). */
  'time:sync': (ack: (serverNow: number) => void) => void;
  'chat:send': (text: string, ack: (r: Result) => void) => void;
  'chat:delete': (messageId: number, ack: (r: Result) => void) => void;
  'mod:ban': (input: { userId: number; reason: string; minutes: number }, ack: (r: Result) => void) => void;
  'mod:unban': (userId: number, ack: (r: Result) => void) => void;
}
