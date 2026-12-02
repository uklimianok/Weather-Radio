// Syncs the MUSIC_DIR folder with the database.
//
//   music/
//     sun/           → tracks for the "Sunny day" station
//     clouds-day/
//     moon/
//     clouds-night/
//     rain/
//     storm/
//     all/           → tracks for every station
//     anything-else/ → put into the database, but on no station ("unsorted")
//
// A file can only sit in one folder, so to put one track on several stations
// use `npm run music assign <id> <station…>` — those manual choices are
// never touched by a scan.

import fs from 'node:fs/promises';
import path from 'node:path';
import { parseFile } from 'music-metadata';
import type { Db } from '../../db/pool.ts';
import { STATION_IDS, isStationId, type StationId } from '../../../shared/stations.ts';
import { MUSIC_CHANGED_CHANNEL } from './radio.service.ts';

export const AUDIO_EXTENSIONS = new Set(['.mp3', '.ogg', '.oga', '.opus', '.m4a', '.aac', '.flac', '.wav', '.webm']);

export interface ScanReport {
  added: string[];
  removed: string[];
  kept: number;
  skipped: { file: string; reason: string }[];
  unsorted: string[];
}

/** "rain/Linkin Park - Numb.mp3" → ["rain"]; "all/x.mp3" → all six; "x.mp3" → [] */
export function stationsForPath(relativePath: string): StationId[] {
  const top = relativePath.split('/')[0]!.toLowerCase();
  if (!relativePath.includes('/')) return [];
  if (top === 'all') return [...STATION_IDS];
  return isStationId(top) ? [top] : [];
}

/** Used when a file has no tags: "Artist - Title.mp3" → { artist, title } */
export function guessFromFileName(relativePath: string): { artist: string; title: string } {
  const base = path.posix.basename(relativePath).replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  const dash = base.split(/\s+[-–—]\s+/);
  if (dash.length >= 2) return { artist: dash[0]!.trim(), title: dash.slice(1).join(' - ').trim() };
  return { artist: 'Unknown artist', title: base };
}

async function listAudioFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        out.push(path.relative(root, full).split(path.sep).join('/'));
      }
    }
  }
  await walk(root);
  return out.sort();
}

export async function scanMusic(db: Db, musicDir: string, log: (msg: string) => void = () => {}): Promise<ScanReport> {
  await fs.mkdir(musicDir, { recursive: true });
  const files = await listAudioFiles(musicDir);
  const { rows: known } = await db.query<{ id: number; filePath: string }>(
    'SELECT id::int AS id, file_path AS "filePath" FROM tracks',
  );
  const knownPaths = new Map(known.map((t) => [t.filePath, t.id]));
  const report: ScanReport = { added: [], removed: [], kept: 0, skipped: [], unsorted: [] };

  // 1. Read tags only for NEW files (reading hundreds of MP3s takes time).
  const newTracks: { filePath: string; artist: string; title: string; durationSec: number }[] = [];
  for (const file of files) {
    if (knownPaths.has(file)) {
      report.kept++;
      continue;
    }
    try {
      const meta = await parseFile(path.join(musicDir, file), { duration: true, skipCovers: true });
      const durationSec = meta.format.duration;
      if (!durationSec || durationSec <= 0) {
        report.skipped.push({ file, reason: 'could not read the duration' });
        continue;
      }
      const guess = guessFromFileName(file);
      newTracks.push({
        filePath: file,
        artist: meta.common.artist?.trim() || guess.artist,
        title: meta.common.title?.trim() || guess.title,
        durationSec,
      });
    } catch (err) {
      report.skipped.push({ file, reason: (err as Error).message });
    }
  }

  // 2. Write everything in one transaction.
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    const onDisk = new Set(files);
    for (const [filePath, id] of knownPaths) {
      if (!onDisk.has(filePath)) {
        await client.query('DELETE FROM tracks WHERE id = $1', [id]); // cascades to station_tracks
        report.removed.push(filePath);
      }
    }

    for (const t of newTracks) {
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO tracks (file_path, artist, title, duration_sec) VALUES ($1, $2, $3, $4) RETURNING id::int AS id`,
        [t.filePath, t.artist, t.title, t.durationSec],
      );
      knownPaths.set(t.filePath, rows[0]!.id);
      report.added.push(t.filePath);
    }

    // Folder-based assignments are rebuilt from scratch; manual ones stay.
    await client.query(`DELETE FROM station_tracks WHERE source = 'folder'`);
    for (const file of files) {
      const id = knownPaths.get(file);
      if (id === undefined) continue; // skipped file
      const stations = stationsForPath(file);
      for (const station of stations) {
        await client.query(
          `INSERT INTO station_tracks (station_id, track_id, source) VALUES ($1, $2, 'folder')
           ON CONFLICT (station_id, track_id) DO NOTHING`,
          [station, id],
        );
      }
    }

    // "Unsorted" = on no station at all (neither by folder nor by hand).
    const unsorted = await client.query<{ filePath: string }>(
      `SELECT file_path AS "filePath" FROM tracks t
        WHERE NOT EXISTS (SELECT 1 FROM station_tracks st WHERE st.track_id = t.id) ORDER BY file_path`,
    );
    report.unsorted = unsorted.rows.map((r) => r.filePath);

    await client.query(`NOTIFY ${MUSIC_CHANGED_CHANNEL}`); // delivered on COMMIT
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  log(`Scan finished: ${report.added.length} added, ${report.removed.length} removed, ${report.kept} unchanged.`);
  return report;
}

export async function notifyMusicChanged(db: Db): Promise<void> {
  await db.query(`NOTIFY ${MUSIC_CHANGED_CHANNEL}`);
}
