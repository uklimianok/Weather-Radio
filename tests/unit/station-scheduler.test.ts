import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_RETRY_MS, StationScheduler, type OnAir } from '../../src/server/modules/radio/station-scheduler.ts';
import type { TrackRow } from '../../src/server/modules/radio/tracks.repository.ts';
import { shuffle } from '../../src/server/modules/radio/shuffle.ts';

const track = (id: number, durationSec = 60): TrackRow => ({ id, artist: `A${id}`, title: `T${id}`, durationSec, explicit: false });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(tracks: TrackRow[]) {
  let library = tracks;
  const played: OnAir[] = [];
  const scheduler = new StationScheduler('sun', {
    loadTracks: async () => library,
    onTrackStart: (_id, onAir) => played.push(onAir),
    now: () => Date.now(),
    log: () => {},
  });
  return { scheduler, played, setLibrary: (t: TrackRow[]) => (library = t) };
}

describe('StationScheduler', () => {
  it('plays every track once per round, moving on exactly when a track ends', async () => {
    const { scheduler, played } = setup([track(1, 30), track(2, 40), track(3, 50)]);
    await scheduler.start();
    expect(played).toHaveLength(1);

    const first = played[0]!.track!;
    await vi.advanceTimersByTimeAsync(first.durationSec * 1000 - 1);
    expect(played).toHaveLength(1); // not yet
    await vi.advanceTimersByTimeAsync(1);
    expect(played).toHaveLength(2);
    expect(played[1]!.startedAt - played[0]!.startedAt).toBe(first.durationSec * 1000);

    await vi.advanceTimersByTimeAsync(played[1]!.track!.durationSec * 1000);
    expect(new Set(played.map((p) => p.track!.id))).toEqual(new Set([1, 2, 3]));
    scheduler.stop();
  });

  it('never plays the same song twice in a row across a reshuffle', async () => {
    const { scheduler, played } = setup([track(1, 10), track(2, 10)]);
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(10_000 * 40);
    for (let i = 1; i < played.length; i++) expect(played[i]!.track!.id).not.toBe(played[i - 1]!.track!.id);
    scheduler.stop();
  });

  it('an empty station waits, and starts as soon as music arrives', async () => {
    const { scheduler, played, setLibrary } = setup([]);
    await scheduler.start();
    expect(scheduler.onAir().track).toBeNull();
    expect(played).toHaveLength(0); // "still empty" is not broadcast

    setLibrary([track(7)]);
    await scheduler.musicChanged();
    expect(scheduler.onAir().track?.id).toBe(7);
    expect(played).toHaveLength(1);
    scheduler.stop();
  });

  it('an empty station also rechecks on its own every minute', async () => {
    const { scheduler, setLibrary } = setup([]);
    await scheduler.start();
    setLibrary([track(9)]);
    await vi.advanceTimersByTimeAsync(EMPTY_RETRY_MS);
    expect(scheduler.onAir().track?.id).toBe(9);
    scheduler.stop();
  });

  it('a library change does not cut the current song', async () => {
    const { scheduler, setLibrary } = setup([track(1, 100)]);
    await scheduler.start();
    setLibrary([track(2, 100)]);
    await scheduler.musicChanged();
    expect(scheduler.onAir().track?.id).toBe(1);
    await vi.advanceTimersByTimeAsync(100_000);
    expect(scheduler.onAir().track?.id).toBe(2);
    scheduler.stop();
  });

  it('survives a database error and retries', async () => {
    let fail = true;
    const scheduler = new StationScheduler('rain', {
      loadTracks: async () => {
        if (fail) throw new Error('db down');
        return [track(5)];
      },
      onTrackStart: () => {},
      log: () => {},
    });
    await scheduler.start();
    expect(scheduler.onAir().track).toBeNull();
    fail = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(scheduler.onAir().track?.id).toBe(5);
    scheduler.stop();
  });
});

describe('shuffle (Fisher–Yates)', () => {
  it('returns a permutation and does not touch the input', () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const out = shuffle(input);
    expect([...out].sort()).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('is deterministic with a fixed random source', () => {
    expect(shuffle([1, 2, 3, 4], () => 0)).toEqual([2, 3, 4, 1]);
  });
});
