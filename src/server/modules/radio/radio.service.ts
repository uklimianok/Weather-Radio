import pg from 'pg';
import { STATION_IDS, type StationId } from '../../../shared/stations.ts';
import type { NowPlaying } from '../../../shared/types.ts';
import { StationScheduler, type OnAir } from './station-scheduler.ts';
import type { TracksRepository } from './tracks.repository.ts';

/** The PostgreSQL channel "npm run music …" notifies after changing the library. */
export const MUSIC_CHANGED_CHANNEL = 'music_changed';

export function toNowPlaying(stationId: StationId, onAir: OnAir): NowPlaying {
  const t = onAir.track;
  return {
    stationId,
    startedAt: onAir.startedAt,
    track: t && {
      id: t.id,
      artist: t.artist,
      title: t.title,
      durationSec: t.durationSec,
      explicit: t.explicit,
      url: `/media/${t.id}`,
    },
  };
}

/** Owns the six station schedulers. */
export class RadioService {
  private readonly schedulers = new Map<StationId, StationScheduler>();
  private readonly tracks: TracksRepository;
  private listener: pg.Client | null = null;

  constructor(tracks: TracksRepository, onTrackStart: (np: NowPlaying) => void, opts: { now?: () => number } = {}) {
    this.tracks = tracks;
    for (const id of STATION_IDS) {
      this.schedulers.set(
        id,
        new StationScheduler(id, {
          loadTracks: (stationId) => tracks.forStation(stationId),
          onTrackStart: (stationId, onAir) => {
            if (onAir.track) {
              tracks.addHistory(stationId, onAir.track).catch((err) => console.error('History write failed', err));
            }
            onTrackStart(toNowPlaying(stationId, onAir));
          },
          ...(opts.now ? { now: opts.now } : {}),
        }),
      );
    }
  }

  async start(): Promise<void> {
    await Promise.all([...this.schedulers.values()].map((s) => s.start()));
  }

  /**
   * LISTEN for library changes, so a scan in another terminal is picked up
   * without restarting the server. Uses its own connection because a LISTEN
   * connection must stay open (pool connections are returned and reused).
   */
  async listenForMusicChanges(connectionString: string): Promise<void> {
    const client = new pg.Client({ connectionString });
    await client.connect();
    client.on('notification', () => void this.musicChanged());
    client.on('error', (err) => console.error('Music-change listener failed', err));
    await client.query(`LISTEN ${MUSIC_CHANGED_CHANNEL}`);
    this.listener = client;
  }

  async musicChanged(): Promise<void> {
    await Promise.all([...this.schedulers.values()].map((s) => s.musicChanged()));
  }

  nowPlaying(stationId: StationId): NowPlaying {
    return toNowPlaying(stationId, this.schedulers.get(stationId)!.onAir());
  }

  history(stationId: StationId) {
    return this.tracks.history(stationId);
  }

  async stop(): Promise<void> {
    for (const s of this.schedulers.values()) s.stop();
    await this.listener?.end();
    this.listener = null;
  }
}
