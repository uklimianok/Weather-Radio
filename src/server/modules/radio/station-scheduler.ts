import type { StationId } from '../../../shared/stations.ts';
import { shuffle } from './shuffle.ts';
import type { TrackRow } from './tracks.repository.ts';

export interface OnAir {
  track: TrackRow | null;
  startedAt: number;
}

export interface SchedulerDeps {
  loadTracks: (stationId: StationId) => Promise<TrackRow[]>;
  onTrackStart: (stationId: StationId, onAir: OnAir) => void;
  now?: () => number;
  random?: () => number;
  log?: (msg: string, err?: unknown) => void;
}

/** How often an empty station checks for new music (scans also wake it up at once). */
export const EMPTY_RETRY_MS = 60_000;
const ERROR_RETRY_MS = 10_000;

/**
 * One radio station. The server — not the browser — decides what is on air:
 * it shuffles the playlist, remembers WHEN the current track started, and
 * moves to the next track when the current one is over.
 * A browser that tunes in mid-song simply seeks to (now - startedAt).
 *
 * Same idea as v1, but durations come from the database (measured once by
 * "npm run music scan"), so there are no setTimeout(…, 250 * songs) guesses.
 */
export class StationScheduler {
  readonly stationId: StationId;
  private readonly deps: Required<SchedulerDeps>;
  private queue: TrackRow[] = [];
  private current: TrackRow | null = null;
  private startedAt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  // Calls to advance() run one after another, never in parallel.
  private chain: Promise<void> = Promise.resolve();

  constructor(stationId: StationId, deps: SchedulerDeps) {
    this.stationId = stationId;
    this.deps = {
      now: Date.now,
      random: Math.random,
      log: (msg, err) => console.error(msg, err ?? ''),
      ...deps,
    };
  }

  start(): Promise<void> {
    this.stopped = false;
    return this.advance();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  onAir(): OnAir {
    return { track: this.current, startedAt: this.startedAt };
  }

  /**
   * The music library changed. The track on air keeps playing to the end
   * (like real radio); the next one comes from the fresh list.
   * An empty station starts at once.
   */
  musicChanged(): Promise<void> {
    this.queue = [];
    return this.current ? Promise.resolve() : this.advance();
  }

  /** Puts the next track on air. */
  advance(): Promise<void> {
    this.chain = this.chain.then(() => this.doAdvance());
    return this.chain;
  }

  private async doAdvance(): Promise<void> {
    if (this.stopped) return;
    clearTimeout(this.timer);
    const previous = this.current;

    try {
      if (this.queue.length === 0) this.queue = await this.refill(previous);
    } catch (err) {
      this.deps.log(`[radio:${this.stationId}] could not load tracks, retrying`, err);
      this.schedule(ERROR_RETRY_MS);
      return;
    }

    this.current = this.queue.shift() ?? null;
    this.startedAt = this.deps.now();

    if (this.current) {
      this.schedule(this.current.durationSec * 1000);
    } else {
      this.schedule(EMPTY_RETRY_MS);
    }
    // An empty station that stays empty is not news.
    if (this.current || previous) this.deps.onTrackStart(this.stationId, this.onAir());
  }

  private async refill(previous: TrackRow | null): Promise<TrackRow[]> {
    const next = shuffle(await this.deps.loadTracks(this.stationId), this.deps.random);
    // Avoid playing the same song twice in a row across the playlist boundary.
    if (next.length > 1 && previous && next[0]!.id === previous.id) {
      [next[0], next[next.length - 1]] = [next[next.length - 1]!, next[0]!];
    }
    return next;
  }

  private schedule(ms: number): void {
    clearTimeout(this.timer);
    if (!this.stopped) this.timer = setTimeout(() => void this.advance(), ms);
  }
}
