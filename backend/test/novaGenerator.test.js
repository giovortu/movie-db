import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  parseSeasonNumber,
  normalizeManualMeta,
  buildNovaMovieXml,
  buildNovaTvShowXml,
  buildNovaEpisodeXml,
  scanUnmatchedVideos,
  writeNovaFilesToNas,
  writeNovaTvShowFilesToDir,
  renameMediaFileWithCompanions,
} from '../src/novaGenerator.js';
import { parseNfoContent } from '../src/nfoParser.js';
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

test('XML builders round-trip cleanly through parseNfoContent with escaped characters and standard tags', () => {
  const movieXml = buildNovaMovieXml({
    title: 'Dune: Parte Due & Oltre',
    originalTitle: 'Dune: Part Two',
    tagline: 'Long live the fighters <2024>',
    rating: 8.3,
    year: 2024,
    premiered: '2024-02-28',
    outline: 'Paul Atreides si unisce a Chani & ai Fremen.',
    runtime: 166,
    mpaa: 'PG-13',
    directors: ['Denis Villeneuve'],
    writers: ['Jon Spaihts', 'Denis Villeneuve'],
    imdbId: 'tt15239678',
    tmdbId: '693134',
    studios: ['Legendary Pictures'],
    genres: ['Fantascienza', 'Avventura'],
    actors: [{ name: 'Timothée Chalamet', role: 'Paul "Muad\'Dib" Atreides' }],
    posters: ['https://image.tmdb.org/t/p/w342/poster.jpg'],
    backdrops: ['https://image.tmdb.org/t/p/w1280/backdrop.jpg'],
  });
  assert.ok(movieXml.includes('<plot>'));
  assert.ok(movieXml.includes('<outline>'));
  assert.ok(movieXml.includes('<uniqueid type="tmdb" default="true">693134</uniqueid>'));
  assert.ok(movieXml.includes('<uniqueid type="imdb">tt15239678</uniqueid>'));

  const parsedMovie = parseNfoContent(movieXml);
  assert.equal(parsedMovie.kind, 'movie');
  assert.equal(parsedMovie.data.title, 'Dune: Parte Due & Oltre');
  assert.equal(parsedMovie.data.originalTitle, 'Dune: Part Two');
  assert.equal(parsedMovie.data.tagline, 'Long live the fighters <2024>');
  assert.equal(parsedMovie.data.year, 2024);
  assert.equal(parsedMovie.data.premiered, '2024-02-28');
  assert.equal(parsedMovie.data.runtime, 166);
  assert.equal(parsedMovie.data.tmdbId, '693134');
  assert.equal(parsedMovie.data.imdbId, 'tt15239678');
  assert.deepEqual(parsedMovie.data.studios, ['Legendary Pictures']);
  assert.equal(parsedMovie.data.actors[0].role, 'Paul "Muad\'Dib" Atreides');

  const showXml = buildNovaTvShowXml({
    title: 'Severance',
    originalTitle: 'Severance',
    rating: 8.4,
    year: 2022,
    premiered: '2022-02-18',
    plot: 'Surgical memory separation.',
    tmdbId: '95396',
    imdbId: 'tt11280740',
    studios: ['Apple TV+'],
    genres: ['Dramma', 'Fantascienza'],
  });
  assert.ok(showXml.includes('<studio>Apple TV+</studio>'));
  assert.ok(showXml.includes('<year>2022</year>'));
  const parsedShow = parseNfoContent(showXml);
  assert.equal(parsedShow.kind, 'tvshow');
  assert.equal(parsedShow.data.year, 2022);
  assert.deepEqual(parsedShow.data.studios, ['Apple TV+']);
  assert.equal(parsedShow.data.tmdbId, '95396');
  assert.equal(parsedShow.data.imdbId, 'tt11280740');

  const epXml = buildNovaEpisodeXml({
    title: 'Special Episode',
    showTitle: 'Severance',
    season: 0,
    episode: 1,
    plot: 'Special behind-the-scenes.',
    runtime: 42,
    tmdbId: '999001',
    imdbId: 'tt0000001',
    aired: '2022-04-08',
    stillUrl: 'https://image.tmdb.org/t/p/w780/still.jpg',
  });
  const parsedEp = parseNfoContent(epXml);
  assert.equal(parsedEp.kind, 'episodedetails');
  assert.equal(parsedEp.data.season, 0);
  assert.equal(parsedEp.data.episode, 1);
  assert.equal(parsedEp.data.runtime, 42);
  assert.equal(parsedEp.data.tmdbId, '999001');
  assert.equal(parsedEp.data.remotePoster, 'https://image.tmdb.org/t/p/w780/still.jpg');
});

test('parseSeasonNumber preserves 0 (Specials) and falls back cleanly on invalid inputs', () => {
  assert.equal(parseSeasonNumber(0), 0);
  assert.equal(parseSeasonNumber('0'), 0);
  assert.equal(parseSeasonNumber(2), 2);
  assert.equal(parseSeasonNumber(''), 1);
  assert.equal(parseSeasonNumber(null), 1);
  assert.equal(parseSeasonNumber(undefined), 1);
  assert.equal(parseSeasonNumber(-1), 1);
});

test('writeNovaFilesToNas keeps separate *-tvshow.archos.nfo for multiple loose TV shows in nasRoot', async () => {
  const nasRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-loose-shows-'));
  try {
    const epA = path.join(nasRoot, 'ShowA.S01E01.mkv');
    const epB = path.join(nasRoot, 'ShowB.S00E01.mkv');
    await writeFixture(epA, 'a');
    await writeFixture(epB, 'b');

    const resA = await writeNovaFilesToNas({
      videoPath: epA,
      type: 'episode',
      showMeta: { title: 'Show A', tmdbId: '1001', plot: 'Plot A' },
      episodeMeta: { title: 'Ep A1', showTitle: 'Show A', season: 1, episode: 1, plot: 'A1' },
      nasRoot,
    });

    const resB = await writeNovaFilesToNas({
      videoPath: epB,
      type: 'episode',
      showMeta: { title: 'Show B', tmdbId: '2002', plot: 'Plot B' },
      episodeMeta: { title: 'Special B', showTitle: 'Show B', season: 0, episode: 1, plot: 'B0' },
      nasRoot,
    });

    assert.equal(resA.showNfoPath, path.join(nasRoot, 'Show A-tvshow.archos.nfo'));
    assert.equal(resB.showNfoPath, path.join(nasRoot, 'Show B-tvshow.archos.nfo'));

    const entries = await fs.readdir(nasRoot);
    assert.ok(entries.includes('Show A-tvshow.archos.nfo'));
    assert.ok(entries.includes('Show B-tvshow.archos.nfo'));

    const epBXml = await fs.readFile(resB.nfoPath, 'utf8');
    assert.ok(epBXml.includes('<season>0</season>'));
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('writeNovaTvShowFilesToDir with overwriteShowNfo cleans up stale differently-named show NFO in dedicated folder', async () => {
  const nasRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-rename-show-'));
  try {
    const showDir = path.join(nasRoot, 'MyShow');
    const oldNfo = path.join(showDir, 'Wrong Title-tvshow.archos.nfo');
    await writeFixture(oldNfo, '<tvshow><title>Wrong Title</title></tvshow>');

    const res = await writeNovaTvShowFilesToDir({
      targetDir: showDir,
      showMeta: { title: 'Correct Title', tmdbId: '555', plot: 'Updated plot' },
      overwriteShowNfo: true,
      nasRoot,
    });

    assert.equal(res.showNfoPath, path.join(showDir, 'Correct Title-tvshow.archos.nfo'));
    const entries = await fs.readdir(showDir);
    assert.deepEqual(entries, ['Correct Title-tvshow.archos.nfo']);
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('scanUnmatchedVideos ignores Sample.mkv and does not bleed root *-tvshow.archos.nfo into movie subfolders', async () => {
  const nasRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-root-bleed-'));
  try {
    await writeFixture(
      path.join(nasRoot, 'Daredevil Rinascita-tvshow.archos.nfo'),
      `<tvshow><title>Daredevil: Rinascita</title><year>2025</year><tmdbid>202555</tmdbid></tvshow>`
    );
    const movieDir = path.join(nasRoot, 'Haxan.1922.(Fantasy-Horror-Multisubs).720p.x264-Classics');
    await writeFixture(path.join(movieDir, 'Sample.mkv'), 'sample');
    await writeFixture(path.join(movieDir, 'Haxan.1922.720p.mkv'), 'movie');

    const unmatched = await scanUnmatchedVideos(nasRoot, []);
    assert.equal(unmatched.length, 1);
    assert.equal(unmatched[0].fileName, 'Haxan.1922.720p.mkv');
    assert.equal(unmatched[0].detectedType, 'movie');
    assert.equal(unmatched[0].parsedTitle, 'Haxan');
    assert.equal(unmatched[0].parsedYear, 1922);
    assert.equal(unmatched[0].matchedShow, null);
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('normalizeManualMeta parses CSV lists, multiline actors, and standalone movie NFO scans cleanly', async () => {
  const meta = normalizeManualMeta({
    title: 'Obscure Indie Film',
    originalTitle: 'Obscure Indie Original',
    tagline: 'Not on TMDb',
    year: '1979',
    premiered: '1979-10-12',
    rating: '8.25',
    runtime: '98',
    mpaa: 'VM14',
    outline: 'A rare film with no TMDb entry.',
    directors: 'Director A, Director B, Director A',
    writers: 'Writer X, Writer Y',
    genres: 'Dramma, Horror',
    studios: 'Indie Studio',
    actors: 'Mario Rossi - Protagonista\nGiulia Bianchi (Antagonista)\nSolo Nome',
    imdbId: 'tt0099999',
  });

  assert.equal(meta.year, 1979);
  assert.equal(meta.rating, 8.3);
  assert.equal(meta.runtime, 98);
  assert.deepEqual(meta.directors, ['Director A', 'Director B']);
  assert.deepEqual(meta.writers, ['Writer X', 'Writer Y']);
  assert.deepEqual(meta.genres, ['Dramma', 'Horror']);
  assert.deepEqual(meta.studios, ['Indie Studio']);
  assert.deepEqual(meta.actors, [
    { name: 'Mario Rossi', role: 'Protagonista' },
    { name: 'Giulia Bianchi', role: 'Antagonista' },
    { name: 'Solo Nome', role: '' },
  ]);

  const nasRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-manual-nfo-'));
  try {
    const movieDir = path.join(nasRoot, 'Obscure Indie Film (1979)');
    await fs.mkdir(movieDir, { recursive: true });
    const nfoTarget = path.join(movieDir, 'Obscure Indie Film.archos.nfo');
    const writeRes = await writeNovaFilesToNas({
      videoPath: nfoTarget,
      type: 'movie',
      movieMeta: meta,
      nasRoot,
    });
    assert.equal(writeRes.nfoPath, nfoTarget);

    const lib = await scanNasDirectory(nasRoot);
    assert.equal(lib.stats.moviesCount, 1);
    assert.equal(lib.items[0].title, 'Obscure Indie Film');
    assert.equal(lib.items[0].originalTitle, 'Obscure Indie Original');
    assert.equal(lib.items[0].year, 1979);
    assert.equal(lib.items[0].videoPath, '');
    assert.equal(lib.items[0].actors.length, 3);
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('renameMediaFileWithCompanions renames video, NFO, artwork, and subtitles while preserving extension', async () => {
  const nasRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-rename-file-'));
  try {
    const dir = path.join(nasRoot, 'MovieDir');
    const oldVideo = path.join(dir, 'Old.Movie.2020.mkv');
    await writeFixture(oldVideo, 'video');
    await writeFixture(path.join(dir, 'Old.Movie.2020.archos.nfo'), '<movie><title>Old</title></movie>');
    await writeFixture(path.join(dir, 'Old.Movie.2020-poster.archos.jpg'), 'poster');
    await writeFixture(path.join(dir, 'Old.Movie.2020-fanart.archos.jpg'), 'fanart');
    await writeFixture(path.join(dir, 'Old.Movie.2020.it.srt'), '1\n00:00:01,000 --> 00:00:02,000\nCiao');
    await writeFixture(path.join(dir, 'Other.Movie.mkv'), 'other');

    // Reject path traversal
    await assert.rejects(
      () => renameMediaFileWithCompanions(oldVideo, '../Escape'),
      /separatori di percorso/
    );

    // Reject collision with existing file
    await assert.rejects(
      () => renameMediaFileWithCompanions(oldVideo, 'Other.Movie'),
      /Esiste già/
    );

    const res = await renameMediaFileWithCompanions(oldVideo, 'Clean Movie (2020)');
    assert.equal(res.renamed, true);
    assert.equal(res.newFileName, 'Clean Movie (2020).mkv');
    assert.equal(res.newStem, 'Clean Movie (2020)');
    assert.equal(res.renamedCompanions.length, 4);

    const entries = (await fs.readdir(dir)).sort();
    assert.deepEqual(entries, [
      'Clean Movie (2020)-fanart.archos.jpg',
      'Clean Movie (2020)-poster.archos.jpg',
      'Clean Movie (2020).archos.nfo',
      'Clean Movie (2020).it.srt',
      'Clean Movie (2020).mkv',
      'Other.Movie.mkv',
    ]);
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});
