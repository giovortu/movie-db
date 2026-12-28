import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  normalizeFavoriteKey,
  loadFavorites,
  saveFavorites,
  setFavoriteEntry,
  deleteFavoriteEntry,
  listFavoriteEntries,
  buildFavoriteLookup,
} from '../src/favoritesStore.js';

test('normalizeFavoriteKey trims and lowercases itemId', () => {
  assert.equal(normalizeFavoriteKey('  Movie-123  '), 'movie-123');
});

test('favoritesStore adds, orders, persists, looks up, and removes favorites', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-fav-'));
  const filePath = path.join(tmpDir, 'favorites.json');
  try {
    const store = {};
    const r1 = setFavoriteEntry(store, {
      itemId: 'movie-1',
      type: 'movie',
      title: 'Matrix',
      favorite: true,
      addedAt: '2026-12-28T10:00:00.000Z',
    });
    assert.equal(r1.favorite, true);
    assert.equal(r1.item.title, 'Matrix');

    setFavoriteEntry(store, {
      itemId: 'tv-2',
      type: 'tvshow',
      title: 'Dark',
      favorite: true,
      addedAt: '2026-12-28T12:00:00.000Z',
    });

    await saveFavorites(filePath, store);
    const loaded = await loadFavorites(filePath);
    const listed = listFavoriteEntries(loaded);
    assert.equal(listed.length, 2);
    assert.equal(listed[0].itemId, 'tv-2'); // newest first

    const lookup = buildFavoriteLookup(loaded);
    assert.equal(lookup.has(normalizeFavoriteKey('MOVIE-1')), true);

    const removedRes = setFavoriteEntry(loaded, { itemId: 'movie-1', favorite: false });
    assert.equal(removedRes.favorite, false);
    assert.equal(removedRes.removed, true);
    assert.equal(listFavoriteEntries(loaded).length, 1);

    assert.equal(deleteFavoriteEntry(loaded, 'tv-2'), true);
    assert.equal(deleteFavoriteEntry(loaded, 'tv-2'), false);
    assert.equal(listFavoriteEntries(loaded).length, 0);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
