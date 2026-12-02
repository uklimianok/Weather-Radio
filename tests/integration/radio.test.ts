import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '../../src/server/db/pool.ts';
import { scanMusic } from '../../src/server/modules/radio/music-library.ts';
import type { NowPlaying } from '../../src/shared/types.ts';
import { TEST_DATABASE_URL, call, connect, makeTempMusicDir, nextEvent, resetDatabase, startApp, writeWav, type Running } from './helpers.ts';

const db = createPool(TEST_DATABASE_URL);
let musicDir: string;

const stationsOf = async (file: string) =>
  (
    await db.query<{ station_id: string }>(
      `SELECT st.station_id FROM station_tracks st JOIN tracks t ON t.id = st.track_id WHERE t.file_path = $1 ORDER BY 1`,
      [file],
    )
  ).rows.map((r) => r.station_id);

beforeAll(async () => {
  await resetDatabase();
  musicDir = await makeTempMusicDir();
  await writeWav(path.join(musicDir, 'sun', 'Sunny Band - Morning.wav'), 30);
  await writeWav(path.join(musicDir, 'sun', 'Sunny Band - Noon.wav'), 30);
  await writeWav(path.join(musicDir, 'rain', 'Rainy - Drops.wav'), 30);
  await writeWav(path.join(musicDir, 'all', 'Everywhere - Anthem.wav'), 30);
  await writeWav(path.join(musicDir, 'loose.wav'), 30);
});
afterAll(() => db.end());

describe('music scan', () => {
  it('sorts tracks by folder and reads artist/title from the file name', async () => {
    const report = await scanMusic(db, musicDir);
    expect(report.added).toHaveLength(5);
    expect(report.unsorted).toEqual(['loose.wav']);
    expect(await stationsOf('sun/Sunny Band - Morning.wav')).toEqual(['sun']);
    expect(await stationsOf('all/Everywhere - Anthem.wav')).toHaveLength(6);
    const { rows } = await db.query(`SELECT artist, title, round(duration_sec) AS d FROM tracks WHERE file_path = 'rain/Rainy - Drops.wav'`);
    expect(rows[0]).toEqual({ artist: 'Rainy', title: 'Drops', d: 30 });
  });

  it('keeps manual assignments on rescan and follows moved/deleted files', async () => {
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM tracks WHERE file_path = 'loose.wav'`);
    await db.query(`INSERT INTO station_tracks (station_id, track_id, source) VALUES ('storm', $1, 'manual')`, [rows[0]!.id]);

    // move a file from the "sun" folder to the "moon" folder
    await fs.mkdir(path.join(musicDir, 'moon'), { recursive: true });
    await fs.rename(path.join(musicDir, 'sun', 'Sunny Band - Noon.wav'), path.join(musicDir, 'moon', 'Sunny Band - Noon.wav'));
    const report = await scanMusic(db, musicDir);

    expect(report.removed).toEqual(['sun/Sunny Band - Noon.wav']);
    expect(report.added).toEqual(['moon/Sunny Band - Noon.wav']);
    expect(await stationsOf('moon/Sunny Band - Noon.wav')).toEqual(['moon']);
    expect(await stationsOf('loose.wav')).toEqual(['storm']); // manual survives
    expect(report.unsorted).toEqual([]);
  });

  it('skips files it cannot read instead of crashing', async () => {
    await fs.writeFile(path.join(musicDir, 'rain', 'broken.mp3'), 'not really audio');
    const report = await scanMusic(db, musicDir);
    expect(report.skipped.map((s) => s.file)).toEqual(['rain/broken.mp3']);
    await fs.rm(path.join(musicDir, 'rain', 'broken.mp3'));
  });
});

describe('live radio', () => {
  let r: Running;
  beforeAll(async () => {
    r = await startApp({ musicDir, startRadio: true });
  });
  afterAll(() => r.close());

  it('tells a listener what is on air and when it started', async () => {
    const { socket } = await connect(r.url);
    const np = (await call(socket, 'radio:tune', 'rain')) as NowPlaying;
    expect(np.stationId).toBe('rain');
    expect(['Drops', 'Anthem']).toContain(np.track!.title);
    expect(np.track!.url).toMatch(/^\/media\/\d+$/);
    expect(Date.now() - np.startedAt).toBeLessThan(5000);
    socket.disconnect();
  });

  it('two listeners of a station hear the same track from the same start time', async () => {
    const a = (await connect(r.url)).socket;
    const b = (await connect(r.url)).socket;
    const npA = (await call(a, 'radio:tune', 'sun')) as NowPlaying;
    const npB = (await call(b, 'radio:tune', 'sun')) as NowPlaying;
    expect(npB).toEqual(npA);
    a.disconnect();
    b.disconnect();
  });

  it('counts listeners per station', async () => {
    const a = (await connect(r.url)).socket;
    const watcher = (await connect(r.url)).socket;
    const counts = nextEvent(watcher, 'radio:listeners');
    await call(a, 'radio:tune', 'storm');
    expect((await counts).storm).toBe(1);
    const after = nextEvent(watcher, 'radio:listeners');
    a.disconnect();
    expect((await after).storm).toBe(0);
    watcher.disconnect();
  });

  it('serves audio by track id with Range support, and nothing else', async () => {
    const { socket } = await connect(r.url);
    const np = (await call(socket, 'radio:tune', 'sun')) as NowPlaying;
    socket.disconnect();
    const res = await fetch(`${r.url}${np.track!.url}`, { headers: { range: 'bytes=0-99' } });
    expect(res.status).toBe(206);
    expect((await res.arrayBuffer()).byteLength).toBe(100);
    expect((await fetch(`${r.url}/media/999999`)).status).toBe(404);
    expect((await fetch(`${r.url}/media/..%2F..%2Fpackage.json`)).status).toBe(404);
    expect((await fetch(`${r.url}/sun/Sunny%20Band%20-%20Morning.wav`)).status).toBe(404);
  });

  it('records what was played', async () => {
    const history = (await (await fetch(`${r.url}/api/stations/rain/history`)).json()) as unknown[];
    expect(history.length).toBeGreaterThanOrEqual(1);
    expect((await fetch(`${r.url}/api/stations/nope/history`)).status).toBe(404);
  });
});
