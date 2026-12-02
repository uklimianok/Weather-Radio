import type { Db } from '../../db/pool.ts';
import type { HistoryEntry } from '../../../shared/types.ts';
import type { StationId } from '../../../shared/stations.ts';

export interface TrackRow {
  id: number;
  artist: string;
  title: string;
  durationSec: number;
  explicit: boolean;
}

export class TracksRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async forStation(stationId: StationId): Promise<TrackRow[]> {
    const { rows } = await this.db.query<TrackRow>(
      `SELECT t.id::int AS id, t.artist, t.title, t.duration_sec AS "durationSec", t.explicit
         FROM tracks t JOIN station_tracks st ON st.track_id = t.id
        WHERE st.station_id = $1`,
      [stationId],
    );
    return rows;
  }

  async filePath(trackId: number): Promise<string | null> {
    const { rows } = await this.db.query<{ filePath: string }>(
      'SELECT file_path AS "filePath" FROM tracks WHERE id = $1',
      [trackId],
    );
    return rows[0]?.filePath ?? null;
  }

  async addHistory(stationId: StationId, track: TrackRow): Promise<void> {
    await this.db.query('INSERT INTO play_history (station_id, track_id, artist, title) VALUES ($1, $2, $3, $4)', [
      stationId,
      track.id,
      track.artist,
      track.title,
    ]);
  }

  async history(stationId: StationId, limit = 20): Promise<HistoryEntry[]> {
    const { rows } = await this.db.query<{ artist: string; title: string; playedAt: Date }>(
      `SELECT artist, title, played_at AS "playedAt" FROM play_history
        WHERE station_id = $1 ORDER BY played_at DESC LIMIT $2`,
      [stationId, limit],
    );
    return rows.map((r) => ({ artist: r.artist, title: r.title, playedAt: r.playedAt.toISOString() }));
  }
}
