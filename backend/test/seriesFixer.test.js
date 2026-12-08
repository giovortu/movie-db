import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fixSeriesInLibrary } from '../src/seriesFixer.js';

test('fixSeriesInLibrary transitively merges 3+ split TV show cards', async () => {
  const nasRoot = '/tmp/nas';
  const lib = {
    nasRoot,
    stats: {},
    items: [
      {
        id: 'a',
        type: 'tvshow',
        title: 'La Casa di Carta',
        tmdbId: '71446',
        imdbId: '',
        folderPath: path.join(nasRoot, 'La Casa di Carta S01'),
        episodes: [{ id: 'e1', title: 'Ep 1', season: 1, episode: 1, videoPath: '/tmp/nas/s1e1.mkv' }],
      },
      {
        id: 'b',
        type: 'tvshow',
        title: 'La Casa di Carta',
        tmdbId: '',
        imdbId: 'tt6468322',
        folderPath: path.join(nasRoot, 'La Casa di Carta S02'),
        episodes: [{ id: 'e2', title: 'Ep 2', season: 2, episode: 1, videoPath: '/tmp/nas/s2e1.mkv' }],
      },
      {
        id: 'c',
        type: 'tvshow',
        title: 'Money Heist',
        tmdbId: '',
        imdbId: 'tt6468322',
        folderPath: path.join(nasRoot, 'Money Heist S03'),
        episodes: [{ id: 'e3', title: 'Ep 3', season: 3, episode: 1, videoPath: '/tmp/nas/s3e1.mkv' }],
      },
    ],
  };

  const { library, report } = await fixSeriesInLibrary(lib);
  assert.equal(library.stats.tvShowsCount, 1);
  assert.equal(library.items[0].episodeCount, 3);
  assert.equal(library.items[0].seasonCount, 3);
  assert.equal(report.mergedSeriesCardsCount, 2);
});

test('fixSeriesInLibrary removes movie conflicts sharing TV folder or movie.nfo and preserves multi-part videoPaths', async () => {
  const nasRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-fixer-'));
  try {
    const showDir = path.join(nasRoot, 'Andor');
    const movieDir = path.join(nasRoot, 'Andromeda');
    const lib = {
      nasRoot,
      stats: {},
      items: [
        {
          id: 'tv1',
          type: 'tvshow',
          title: 'Andor',
          tmdbId: '83867',
          folderPath: showDir,
          folderPaths: [showDir],
          episodes: [
            { id: 'ep1', title: 'Kassa', season: 1, episode: 1, videoPath: path.join(showDir, 'Andor.S01E01.mkv') },
          ],
        },
        {
          id: 'ghost1',
          type: 'movie',
          title: 'Ghost inside Andor',
          folderPath: path.join(showDir, 'Season 01'),
          nfoPath: path.join(showDir, 'Season 01', 'movie.nfo'),
          videoPath: path.join(showDir, 'Andor.S01E01.mkv'),
        },
        {
          id: 'm1',
          type: 'movie',
          title: 'A come Andromeda',
          tmdbId: '999',
          folderPath: movieDir,
          nfoPath: path.join(movieDir, 'CD1.archos.nfo'),
          videoPath: path.join(movieDir, 'CD1.avi'),
          hasArchosNfo: true,
        },
        {
          id: 'm2',
          type: 'movie',
          title: 'A come Andromeda',
          tmdbId: '999',
          folderPath: movieDir,
          nfoPath: path.join(movieDir, 'CD2.archos.nfo'),
          videoPath: path.join(movieDir, 'CD2.avi'),
          hasArchosNfo: true,
        },
      ],
    };

    const { library, report } = await fixSeriesInLibrary(lib);
    assert.equal(report.removedMovieConflictsCount, 1);
    assert.equal(report.mergedMovieCardsCount, 1);
    assert.equal(library.stats.tvShowsCount, 1);
    assert.equal(library.stats.moviesCount, 1);
    const mergedMovie = library.items.find((x) => x.type === 'movie');
    assert.deepEqual(mergedMovie.videoPaths, [
      path.join(movieDir, 'CD1.avi'),
      path.join(movieDir, 'CD2.avi'),
    ]);
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});
