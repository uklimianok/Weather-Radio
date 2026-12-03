// Data shapes and the full list of Socket.IO events.
// Socket.IO takes these interfaces as generics, so a typo in an event
// name or a wrong payload is a compile error on BOTH sides.

import type { StationId } from './stations.ts';

export type Role = 'user' | 'moderator' | 'admin';

/** Higher number = more power. Used for "can X moderate Y?" checks. */
export const ROLE_RANK: Record<Role, number> = { user: 1, moderator: 2, admin: 3 };

/** Who may format chat messages with BB-code (everyone may use smileys). */
export const canFormat = (role: Role | undefined | null): boolean => !!role && ROLE_RANK[role] >= ROLE_RANK.moderator;

export interface PublicUser {
  id: number;
  login: string;
  role: Role;
}

/** A short quote of the message being answered. */
export interface ReplyPreview {
  id: number;
  /** login of the original author, or null when the original is a system message */
  author: string | null;
  /** the original text without formatting (shortened), or null if it was deleted */
  text: string | null;
}

export interface ChatMessage {
  id: number;
  /** chat rooms have the same ids as the stations */
  room: StationId;
  /** null for messages written by the system (e.g. ban notices) */
  author: PublicUser | null;
  text: string;
  /** true: show BB-code formatting (the author was a moderator/admin); false: show the text as typed */
  formatted: boolean;
  sentAt: string; // ISO 8601, UTC
  replyTo: ReplyPreview | null;
  /** for system messages: what happened, so each reader can see it in their language */
  system?: { code: string; params: Record<string, string | number> } | null;
}

/** The latest messages of every room. */
export type ChatHistory = Record<StationId, ChatMessage[]>;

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

/**
 * Every socket call that changes something answers with one of these.
 * On failure: `code` + `params` for a translated message, `error` = English text.
 */
export type Result =
  | { ok: true }
  | { ok: false; error: string; code?: string; params?: Record<string, string | number> };

export interface ServerToClientEvents {
  'radio:nowPlaying': (np: NowPlaying) => void;
  'radio:listeners': (counts: ListenerCounts) => void;
  'chat:history': (history: ChatHistory) => void;
  'chat:message': (message: ChatMessage) => void;
  'chat:deleted': (messageId: number) => void;
  'presence:update': (presence: Presence) => void;
  /** a personal notice, as a translation key (e.g. "notice.banned") */
  notice: (code: string) => void;
}

export interface ClientToServerEvents {
  /** Join a station (or leave all with null). Answers with what is playing now. */
  'radio:tune': (stationId: StationId | null, ack: (np: NowPlaying | null) => void) => void;
  /** Clock sync: answers with the server's Date.now(). */
  'time:sync': (ack: (serverNow: number) => void) => void;
  'chat:send': (input: { room: StationId; text: string; replyTo?: number }, ack: (r: Result) => void) => void;
  'chat:delete': (messageId: number, ack: (r: Result) => void) => void;
  /** `room` = where the ban notice is posted (the ban itself covers every room) */
  'mod:ban': (input: { userId: number; reason: string; minutes: number; room?: StationId }, ack: (r: Result) => void) => void;
  'mod:unban': (input: { userId: number; room?: StationId }, ack: (r: Result) => void) => void;
}
