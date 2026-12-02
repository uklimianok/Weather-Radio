// npm run music <command>
// Manages the music library. See "Adding your music" in README.md.

import { createPool } from '../server/db/pool.ts';
import { loadConfig } from '../server/config.ts';
import { migrate } from '../server/db/migrate.ts';
import { notifyMusicChanged, scanMusic } from '../server/modules/radio/music-library.ts';
import { STATIONS, isStationId, type StationId } from '../shared/stations.ts';

const HELP = `
Usage: npm run music <command>

  scan                              Sync the music folder with the database
  stations                          How many tracks each station has
  list [station|unsorted]           Show tracks (all, one station, or those on no station)
  assign <trackId> <station...>     Also play a track on these stations
  unassign <trackId> <station...>   Stop playing a track on these stations
  explicit <trackId> on|off         Mark a track as explicit (shows an "E" badge)
  rename <trackId> "<artist>" "<title>"   Fix a wrong artist/title

Stations: ${STATIONS.map((s) => s.id).join(', ')}
Note: when calling through npm, put "--" before options that start with "-".
`;

const config = loadConfig({ COOKIE_SECRET: 'x'.repeat(32), ...process.env });
const db = createPool(config.DATABASE_URL);
await migrate(db);
const [command, ...args] = process.argv.slice(2);

function parseStations(names: string[]): StationId[] {
  const bad = names.filter((n) => !isStationId(n));
  if (bad.length || names.length === 0) {
    throw new Error(`Unknown station(s): ${bad.join(', ') || '(none given)'}. Use: ${STATIONS.map((s) => s.id).join(', ')}`);
  }
  return names as StationId[];
}

function parseTrackId(value: string | undefined): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Give a track id (see "npm run music list")');
  return id;
}

const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

try {
  switch (command) {
    case 'scan': {
      console.log(`Scanning ${config.musicDir} …`);
      const r = await scanMusic(db, config.musicDir);
      for (const f of r.added) console.log(`  + ${f}`);
      for (const f of r.removed) console.log(`  - ${f}`);
      for (const s of r.skipped) console.log(`  ! skipped ${s.file}: ${s.reason}`);
      console.log(`\n${r.added.length} added, ${r.removed.length} removed, ${r.kept} unchanged, ${r.skipped.length} skipped.`);
      if (r.unsorted.length) {
        console.log(`${r.unsorted.length} track(s) are on no station yet. Move them into a station folder`);
        console.log(`and scan again, or use "npm run music assign". See them with "npm run music list unsorted".`);
      }
      break;
    }

    case 'stations': {
      const { rows } = await db.query<{ id: string; title: string; n: number; minutes: number }>(
        `SELECT s.id, s.title, count(st.track_id)::int AS n, coalesce(sum(t.duration_sec) / 60, 0)::int AS minutes
           FROM stations s
           LEFT JOIN station_tracks st ON st.station_id = s.id
           LEFT JOIN tracks t ON t.id = st.track_id
          GROUP BY s.id ORDER BY s.sort_order`,
      );
      console.table(rows.map((r) => ({ station: r.id, title: r.title, tracks: r.n, minutes: r.minutes })));
      break;
    }

    case 'list': {
      const filter = args[0];
      if (filter && filter !== 'unsorted') parseStations([filter]);
      const { rows } = await db.query<{
        id: number; artist: string; title: string; duration: number; explicit: boolean; stations: string | null; file: string;
      }>(
        `SELECT t.id::int AS id, t.artist, t.title, t.duration_sec AS duration, t.explicit, t.file_path AS file,
                string_agg(st.station_id || CASE WHEN st.source = 'manual' THEN '*' ELSE '' END, ', ' ORDER BY st.station_id) AS stations
           FROM tracks t LEFT JOIN station_tracks st ON st.track_id = t.id
          GROUP BY t.id
         HAVING $1::text IS NULL
             OR ($1 = 'unsorted' AND count(st.station_id) = 0)
             OR bool_or(st.station_id = $1)
          ORDER BY t.artist, t.title`,
        [filter ?? null],
      );
      console.table(
        rows.map((r) => ({
          id: r.id,
          artist: r.artist,
          title: r.title + (r.explicit ? ' [E]' : ''),
          length: mmss(r.duration),
          stations: r.stations ?? '— unsorted —',
          file: r.file,
        })),
      );
      console.log('* = assigned by hand (kept on every scan)');
      break;
    }

    case 'assign':
    case 'unassign': {
      const id = parseTrackId(args[0]);
      const stations = parseStations(args.slice(1));
      for (const s of stations) {
        if (command === 'assign') {
          // a manual choice wins over a folder one
          await db.query(
            `INSERT INTO station_tracks (station_id, track_id, source) VALUES ($1, $2, 'manual')
             ON CONFLICT (station_id, track_id) DO UPDATE SET source = 'manual'`,
            [s, id],
          );
        } else {
          await db.query('DELETE FROM station_tracks WHERE station_id = $1 AND track_id = $2', [s, id]);
        }
      }
      await notifyMusicChanged(db);
      console.log(`Track ${id} ${command === 'assign' ? 'added to' : 'removed from'}: ${stations.join(', ')}`);
      if (command === 'unassign') {
        console.log('Note: if the file sits in one of these station folders, the next scan puts it back.');
      }
      break;
    }

    case 'explicit': {
      const id = parseTrackId(args[0]);
      if (args[1] !== 'on' && args[1] !== 'off') throw new Error('Use: explicit <trackId> on|off');
      await db.query('UPDATE tracks SET explicit = $2 WHERE id = $1', [id, args[1] === 'on']);
      await notifyMusicChanged(db);
      console.log(`Track ${id}: explicit ${args[1]}`);
      break;
    }

    case 'rename': {
      const id = parseTrackId(args[0]);
      const [artist, title] = [args[1]?.trim(), args[2]?.trim()];
      if (!artist || !title) throw new Error('Use: rename <trackId> "<artist>" "<title>"');
      await db.query('UPDATE tracks SET artist = $2, title = $3 WHERE id = $1', [id, artist, title]);
      await notifyMusicChanged(db);
      console.log(`Track ${id} is now "${artist} — ${title}"`);
      break;
    }

    default:
      console.log(HELP);
  }
} catch (err) {
  console.error(`Error: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
