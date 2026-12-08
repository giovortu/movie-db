import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { scanUnmatchedVideos, writeNovaFilesToNas, writeNovaTvShowFilesToDir } from '../src/novaGenerator.js';
import { scanNasDirectory } from '../src/scanner.js';

async function writeFixture(filePath, content = '') {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, 'utf8');
}

test('scanUnmatchedVideos ignores movie.nfo and detects disk tvshow NFO for episodes', async () => {
  const nasRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-nova-'));
  try {
    const showDir = path.join(nasRoot, 'Pluribus');
    await writeFixture(
      path.join(showDir, 'Pluribus-tvshow.archos.nfo'),
      `<tvshow><title>Pluribus</title><tmdbid>225171</tmdbid></tvshow>`
    );
    await writeFixture(
      path.join(showDir, 'movie.nfo'),
      `<movie><title>Wrong Movie NFO</title><year>2020</year></movie>`
    );
    await writeFixture(path.join(showDir, 'Season 01', '01 - Pilot.mkv'), 'video');

    const unmatched = await scanUnmatchedVideos(nasRoot, []);
    assert.equal(unmatched.length, 1);
    assert.equal(unmatched[0].status, 'missing_nfo');
    assert.equal(unmatched[0].detectedType, 'episode');
    assert.equal(unmatched[0].parsedTitle, 'Pluribus');
    assert.equal(unmatched[0].matchedShow?.tmdbId, '225171');
    assert.equal(unmatched[0].season, 1);
    assert.equal(unmatched[0].episode, 1);
    assert.equal(unmatched[0].existingStdData, null);
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('writeNovaFilesToNas writes episode NFO and does not duplicate existing *-tvshow.archos.nfo', async () => {
  const nasRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-write-'));
  try {
    const showDir = path.join(nasRoot, 'Severance');
    const existingShowNfo = path.join(showDir, 'Scissione-tvshow.archos.nfo');
    await writeFixture(existingShowNfo, `<tvshow><title>Scissione</title></tvshow>`);
    const epVideo = path.join(showDir, 'Severance.S01E01.mkv');
    await writeFixture(epVideo, 'video');

    const res = await writeNovaFilesToNas({
      videoPath: epVideo,
      type: 'episode',
      showMeta: { title: 'Severance', tmdbId: '95396', plot: 'Plot' },
      episodeMeta: { title: 'Good News', showTitle: 'Severance', season: 1, episode: 1, plot: 'Ep plot' },
    });

    assert.equal(res.nfoPath, path.join(showDir, 'Severance.S01E01.archos.nfo'));
    assert.equal(res.showNfoPath, existingShowNfo);
    const files = await fs.readdir(showDir);
    const showNfos = files.filter((f) => f.endsWith('-tvshow.archos.nfo'));
    assert.equal(showNfos.length, 1);
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('writeNovaFilesToNas creates overall series NFO in root series folder when episodes are in season subfolders', async () => {
  const nasRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-seasons-'));
  try {
    const showDir = path.join(nasRoot, 'Breaking Bad');
    const ep1 = path.join(showDir, 'Season 01', 'Breaking.Bad.S01E01.mkv');
    const ep2 = path.join(showDir, 'Season 02 (2009)', 'Breaking.Bad.S02E01.mkv');
    await writeFixture(ep1, 'v1');
    await writeFixture(ep2, 'v2');

    // Even if a stale tvshow NFO was inside Season 01, overall show NFO must be created in showDir
    await writeFixture(
      path.join(showDir, 'Season 01', 'Old-tvshow.archos.nfo'),
      `<tvshow><title>Old</title></tvshow>`
    );

    const showMeta = {
      title: 'Breaking Bad',
      tmdbId: '1396',
      imdbId: 'tt0903747',
      plot: 'A chemistry teacher turns to cooking meth.',
    };

    const res1 = await writeNovaFilesToNas({
      videoPath: ep1,
      type: 'episode',
      showMeta,
      episodeMeta: {
        title: 'Pilot',
        showTitle: 'Breaking Bad',
        season: 1,
        episode: 1,
        plot: 'Pilot plot',
      },
      nasRoot,
    });

    const res2 = await writeNovaFilesToNas({
      videoPath: ep2,
      type: 'episode',
      showMeta,
      episodeMeta: {
        title: 'Seven Thirty-Seven',
        showTitle: 'Breaking Bad',
        season: 2,
        episode: 1,
        plot: 'S2E1 plot',
      },
      nasRoot,
    });

    const expectedOverallShowNfo = path.join(showDir, 'Breaking Bad-tvshow.archos.nfo');
    assert.equal(res1.showNfoPath, expectedOverallShowNfo);
    assert.equal(res2.showNfoPath, expectedOverallShowNfo);

    const rootEntries = await fs.readdir(showDir);
    assert.ok(rootEntries.includes('Breaking Bad-tvshow.archos.nfo'));

    const s2Entries = await fs.readdir(path.join(showDir, 'Season 02 (2009)'));
    assert.ok(s2Entries.includes('Breaking.Bad.S02E01.archos.nfo'));
    assert.equal(
      s2Entries.some((f) => f.endsWith('-tvshow.archos.nfo')),
      false
    );

    const lib = await scanNasDirectory(nasRoot);
    assert.equal(lib.stats.tvShowsCount, 1);
    assert.equal(lib.items[0].nfoPath, expectedOverallShowNfo);
    assert.equal(lib.items[0].seasonCount, 2);
    assert.equal(lib.items[0].episodeCount, 2);
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('writeNovaFilesToNas creates overall series NFO for titled season subfolder (Show/Show - Season 1)', async () => {
  const nasRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-titled-season-'));
  try {
    const showDir = path.join(nasRoot, 'Dark');
    const ep1 = path.join(showDir, 'Dark - Season 1', 'Dark.S01E01.mkv');
    await writeFixture(ep1, 'v1');

    const res = await writeNovaFilesToNas({
      videoPath: ep1,
      type: 'episode',
      showMeta: { title: 'Dark', tmdbId: '70523', plot: 'Time travel.' },
      episodeMeta: { title: 'Secrets', showTitle: 'Dark', season: 1, episode: 1, plot: 'Ep 1' },
      nasRoot,
    });

    assert.equal(res.showNfoPath, path.join(showDir, 'Dark-tvshow.archos.nfo'));
    const rootEntries = await fs.readdir(showDir);
    assert.ok(rootEntries.includes('Dark-tvshow.archos.nfo'));
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('writeNovaTvShowFilesToDir writes show NFO cleanly on a directory with 0 video files', async () => {
  const nasRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-showonly-'));
  try {
    const showDir = path.join(nasRoot, 'Daredevil Born Again');
    await fs.mkdir(showDir, { recursive: true });

    const res = await writeNovaTvShowFilesToDir({
      targetDir: showDir,
      showMeta: {
        title: 'Daredevil: Rinascita',
        tmdbId: '202555',
        plot: 'Matt Murdock.',
      },
      overwriteShowNfo: true,
    });

    assert.equal(res.showNfoPath, path.join(showDir, 'Daredevil Rinascita-tvshow.archos.nfo'));
    const content = await fs.readFile(res.showNfoPath, 'utf8');
    assert.ok(content.includes('<title>Daredevil: Rinascita</title>'));
    assert.ok(content.includes('<tmdbid>202555</tmdbid>'));
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('writeNovaFilesToNas handles an existing .archos.nfo path without duplicating .archos', async () => {
  const nasRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-nfotarget-'));
  try {
    const nfoTarget = path.join(nasRoot, 'Fantastic Beasts.archos.nfo');
    await writeFixture(nfoTarget, '<movie><title>Old</title></movie>');

    const res = await writeNovaFilesToNas({
      videoPath: nfoTarget,
      type: 'movie',
      movieMeta: {
        title: 'Animali fantastici e dove trovarli',
        year: 2016,
        tmdbId: '259316',
        outline: 'Newt Scamander...',
      },
    });

    assert.equal(res.nfoPath, nfoTarget);
    const entries = await fs.readdir(nasRoot);
    assert.deepEqual(entries, ['Fantastic Beasts.archos.nfo']);
    const content = await fs.readFile(nfoTarget, 'utf8');
    assert.ok(content.includes('<title>Animali fantastici e dove trovarli</title>'));
    assert.ok(content.includes('<tmdbid>259316</tmdbid>'));
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});
