import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  normalizeProgressKey,
  loadProgress,
  saveProgress,
  upsertProgressEntry,
  setWatchedEntry,
  deleteProgressEntry,
  listProgressEntries,
  listWatchedEntries,
  buildWatchedLookup,
} from '../src/progressStore.js';

test('normalizeProgressKey normalizes slashes and casing', () => {
  assert.equal(
    normalizeProgressKey('\\\\storagepi\\NAS\\Movies\\Film.mkv'),
    '//storagepi/nas/movies/film.mkv'
  );
});

test('upsertProgressEntry saves, sorts, marks >= 92% as watched, and persists to disk', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-prog-'));
  const filePath = path.join(tmpDir, 'watch-progress.json');
  try {
    const store = {};
    const r1 = upsertProgressEntry(store, {
      videoPath: '/nas/MovieA.mkv',
      itemId: 'm1',
      type: 'movie',
      title: 'Movie A',
      positionMs: 120000,
      durationMs: 600000,
      updatedAt: '2026-12-08T10:00:00.000Z',
    });
    assert.equal(r1.completed, false);
    assert.equal(r1.watched, false);
    assert.equal(r1.item.title, 'Movie A');

    upsertProgressEntry(store, {
      videoPath: '/nas/Show/S01E01.mkv',
      itemId: 'tv1',
      type: 'episode',
      title: 'Show',
      subtitle: 'S01E01 - Pilot',
      season: 1,
      episode: 1,
      positionMs: 50000,
      durationMs: 300000,
      updatedAt: '2026-12-08T12:00:00.000Z',
    });

    const listed = listProgressEntries(store);
    assert.equal(listed.length, 2);
    assert.equal(listed[0].itemId, 'tv1'); // newest first

    await saveProgress(filePath, store);
    const loaded = await loadProgress(filePath);
    assert.equal(listProgressEntries(loaded).length, 2);

    // >= 92% marks completed & watched, removes from Continue Watching
    const done = upsertProgressEntry(loaded, {
      videoPath: '/nas/MovieA.mkv',
      positionMs: 560000,
      durationMs: 600000,
    });
    assert.equal(done.completed, true);
    assert.equal(done.watched, true);
    assert.equal(listProgressEntries(loaded).length, 1);
    assert.equal(listWatchedEntries(loaded).length, 1);
    assert.equal(listWatchedEntries(loaded)[0].title, 'Movie A');

    const { watchedKeys } = buildWatchedLookup(loaded);
    assert.equal(watchedKeys.has(normalizeProgressKey('/nas/MovieA.mkv')), true);

    // Manual toggle watched on episode and unwatch on movie
    const epDone = setWatchedEntry(loaded, {
      videoPath: '/nas/Show/S01E01.mkv',
      itemId: 'tv1',
      type: 'episode',
      title: 'Show',
      watched: true,
    });
    assert.equal(epDone.watched, true);
    assert.equal(listProgressEntries(loaded).length, 0);
    assert.equal(listWatchedEntries(loaded).length, 2);

    const movieUnwatched = setWatchedEntry(loaded, {
      videoPath: '/nas/MovieA.mkv',
      watched: false,
    });
    assert.equal(movieUnwatched.watched, false);
    assert.equal(listWatchedEntries(loaded).length, 1);

    assert.equal(deleteProgressEntry(loaded, '/nas/Show/S01E01.mkv', { clearWatched: true }), true);
    assert.equal(listWatchedEntries(loaded).length, 0);

    // resetProgress clears both in-progress position and any fallback itemId watched entry
    upsertProgressEntry(loaded, {
      videoPath: '/nas/MovieB.mkv',
      itemId: 'm2',
      positionMs: 90000,
      durationMs: 600000,
    });
    setWatchedEntry(loaded, { itemId: 'm2', watched: true });
    const resetRes = setWatchedEntry(loaded, {
      videoPath: '/nas/MovieB.mkv',
      itemId: 'm2',
      watched: false,
      resetProgress: true,
    });
    assert.equal(resetRes.watched, false);
    assert.equal(resetRes.item, null);
    assert.equal(listProgressEntries(loaded).length, 0);
    assert.equal(listWatchedEntries(loaded).length, 0);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
