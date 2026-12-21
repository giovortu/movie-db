import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { scanNasDirectory } from '../src/scanner.js';

async function makeTempNas() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'movdb-scan-'));
}

async function writeFixture(filePath, content = '') {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, 'utf8');
}

test('ignores movie.nfo inside a TV series folder (no ghost movie created)', async () => {
  const nasRoot = await makeTempNas();
  try {
    const showDir = path.join(nasRoot, 'Severance');
    await writeFixture(
      path.join(showDir, 'Severance-tvshow.archos.nfo'),
      `<tvshow><title>Severance</title><tmdbid>95396</tmdbid></tvshow>`
    );
    await writeFixture(
      path.join(showDir, 'Severance.S01E01.archos.nfo'),
      `<episodedetails><title>Pilot</title><showtitle>Severance</showtitle><season>1</season><episode>1</episode></episodedetails>`
    );
    await writeFixture(path.join(showDir, 'Severance.S01E01.mkv'), 'video');
    // Stray movie.nfo inside series folder
    await writeFixture(
      path.join(showDir, 'movie.nfo'),
      `<movie><title>Stray Ghost Movie</title><year>2022</year></movie>`
    );

    const lib = await scanNasDirectory(nasRoot);
    assert.equal(lib.stats.moviesCount, 0);
    assert.equal(lib.stats.tvShowsCount, 1);
    assert.equal(lib.items[0].title, 'Severance');
    assert.equal(lib.items[0].episodeCount, 1);
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('groups multi-season TV series and ignores movie.nfo in each season folder', async () => {
  const nasRoot = await makeTempNas();
  try {
    const showDir = path.join(nasRoot, 'The Expanse');
    await writeFixture(
      path.join(showDir, 'The Expanse-tvshow.archos.nfo'),
      `<tvshow><title>The Expanse</title><tmdbid>63639</tmdbid><plot>Space opera.</plot></tvshow>`
    );
    await writeFixture(
      path.join(showDir, 'Season 01', 'Expanse.S01E01.archos.nfo'),
      `<episodedetails><title>Dulcinea</title><showtitle>The Expanse</showtitle><season>1</season><episode>1</episode></episodedetails>`
    );
    await writeFixture(path.join(showDir, 'Season 01', 'Expanse.S01E01.mkv'), 'v1');
    await writeFixture(
      path.join(showDir, 'Season 01', 'movie.nfo'),
      `<movie><title>Ghost S1</title></movie>`
    );
    await writeFixture(
      path.join(showDir, 'Season 02', 'Expanse.S02E01.archos.nfo'),
      `<episodedetails><title>Safe</title><showtitle>The Expanse</showtitle><season>2</season><episode>1</episode></episodedetails>`
    );
    await writeFixture(path.join(showDir, 'Season 02', 'Expanse.S02E01.mkv'), 'v2');
    await writeFixture(
      path.join(showDir, 'Season 02', 'movie.nfo'),
      `<movie><title>Ghost S2</title></movie>`
    );

    const lib = await scanNasDirectory(nasRoot);
    assert.equal(lib.stats.moviesCount, 0);
    assert.equal(lib.stats.tvShowsCount, 1);
    assert.equal(lib.items[0].seasonCount, 2);
    assert.equal(lib.items[0].episodeCount, 2);
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('ignores movie.nfo in movie folders (no duplicate movie cards)', async () => {
  const nasRoot = await makeTempNas();
  try {
    const movieDir = path.join(nasRoot, 'Inception (2010)');
    await writeFixture(
      path.join(movieDir, 'Inception.archos.nfo'),
      `<movie><title>Inception</title><year>2010</year><tmdbid>27205</tmdbid></movie>`
    );
    await writeFixture(path.join(movieDir, 'Inception.mkv'), 'video');
    await writeFixture(
      path.join(movieDir, 'movie.nfo'),
      `<movie><title>Inception Legacy</title><year>2010</year></movie>`
    );

    const lib = await scanNasDirectory(nasRoot);
    assert.equal(lib.stats.moviesCount, 1);
    assert.equal(lib.items[0].title, 'Inception');
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('keeps distinct TV shows under non-CD category folders separate', async () => {
  const nasRoot = await makeTempNas();
  try {
    await writeFixture(
      path.join(nasRoot, 'Scifi', 'ShowA', 'ShowA-tvshow.archos.nfo'),
      `<tvshow><title>Show Alpha</title><tmdbid>101</tmdbid></tvshow>`
    );
    await writeFixture(
      path.join(nasRoot, 'Scifi', 'ShowA', 'ShowA.S01E01.archos.nfo'),
      `<episodedetails><title>Ep 1</title><showtitle>Show Alpha</showtitle><season>1</season><episode>1</episode></episodedetails>`
    );
    await writeFixture(
      path.join(nasRoot, 'Scifi', 'ShowB', 'ShowB-tvshow.archos.nfo'),
      `<tvshow><title>Show Beta</title><tmdbid>202</tmdbid></tvshow>`
    );
    await writeFixture(
      path.join(nasRoot, 'Scifi', 'ShowB', 'ShowB.S01E01.archos.nfo'),
      `<episodedetails><title>Ep 1</title><showtitle>Show Beta</showtitle><season>1</season><episode>1</episode></episodedetails>`
    );

    const lib = await scanNasDirectory(nasRoot);
    assert.equal(lib.stats.tvShowsCount, 2);
    const titles = lib.items.map((x) => x.title).sort();
    assert.deepEqual(titles, ['Show Alpha', 'Show Beta']);
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('separates loose episodes in NAS root by show title and recovers missing S/E from filename', async () => {
  const nasRoot = await makeTempNas();
  try {
    await writeFixture(
      path.join(nasRoot, 'Dark.S01E01.archos.nfo'),
      `<episodedetails><title>Secrets</title><showtitle>Dark</showtitle></episodedetails>`
    );
    await writeFixture(path.join(nasRoot, 'Dark.S01E01.mkv'), 'd1');
    await writeFixture(
      path.join(nasRoot, 'Chernobyl.S01E02.archos.nfo'),
      `<episodedetails><title>Please Remain Calm</title><showtitle>Chernobyl</showtitle></episodedetails>`
    );
    await writeFixture(path.join(nasRoot, 'Chernobyl.S01E02.mkv'), 'c2');

    const lib = await scanNasDirectory(nasRoot);
    assert.equal(lib.stats.tvShowsCount, 2);
    const dark = lib.items.find((x) => x.title === 'Dark');
    const chernobyl = lib.items.find((x) => x.title === 'Chernobyl');
    assert.ok(dark && chernobyl);
    assert.equal(dark.episodes[0].season, 1);
    assert.equal(dark.episodes[0].episode, 1);
    assert.equal(chernobyl.episodes[0].season, 1);
    assert.equal(chernobyl.episodes[0].episode, 2);
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('does not steal another item poster/fanart in NAS root or shared folders', async () => {
  const nasRoot = await makeTempNas();
  try {
    await writeFixture(
      path.join(nasRoot, '28 Giorni Dopo.archos.nfo'),
      `<movie><title>28 Giorni Dopo</title><year>2002</year></movie>`
    );
    await writeFixture(path.join(nasRoot, '28 Giorni Dopo.mkv'), 'movie');
    await writeFixture(path.join(nasRoot, '28 Giorni Dopo-poster.archos.jpg'), 'poster');
    await writeFixture(path.join(nasRoot, '28 Giorni Dopo-fanart.archos.jpg'), 'fanart');

    await writeFixture(
      path.join(nasRoot, 'Daredevil Born Again-tvshow.archos.nfo'),
      `<tvshow><title>Daredevil: Born Again</title><tmdbid>202555</tmdbid></tvshow>`
    );

    const lib = await scanNasDirectory(nasRoot);
    const movie = lib.items.find((x) => x.type === 'movie');
    const show = lib.items.find((x) => x.type === 'tvshow');
    assert.ok(movie && show);
    assert.equal(movie.posterPath, path.join(nasRoot, '28 Giorni Dopo-poster.archos.jpg'));
    assert.equal(show.posterPath, '');
    assert.equal(show.fanartPath, '');
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});

test('uses video file timestamp instead of newer NFO timestamp for movies, TV shows, and standalone NFOs', async () => {
  const nasRoot = await makeTempNas();
  try {
    const movieDate = new Date('2022-03-10T12:00:00.000Z');
    const ep1Date = new Date('2023-01-15T10:00:00.000Z');
    const ep2Date = new Date('2024-06-20T18:30:00.000Z');
    const unindexedEpDate = new Date('2023-09-05T08:15:00.000Z');
    const newerNfoDate = new Date('2026-12-20T12:00:00.000Z');

    // 1. Movie with older .mkv and newer .archos.nfo
    const movieDir = path.join(nasRoot, 'OlderMovie (2022)');
    const movieVideo = path.join(movieDir, 'OlderMovie.mkv');
    const movieNfo = path.join(movieDir, 'OlderMovie.archos.nfo');
    await writeFixture(movieVideo, 'video');
    await writeFixture(movieNfo, `<movie><title>Older Movie</title><year>2022</year></movie>`);
    await fs.utimes(movieVideo, movieDate, movieDate);
    await fs.utimes(movieNfo, newerNfoDate, newerNfoDate);

    // 2. TV show with older episode .mkv files and newer tvshow/episode .archos.nfo files
    const showDir = path.join(nasRoot, 'ShowWithEpisodes');
    const showNfo = path.join(showDir, 'ShowWithEpisodes-tvshow.archos.nfo');
    const ep1Video = path.join(showDir, 'Show.S01E01.mkv');
    const ep1Nfo = path.join(showDir, 'Show.S01E01.archos.nfo');
    const ep2Video = path.join(showDir, 'Show.S01E02.mkv');
    const ep2Nfo = path.join(showDir, 'Show.S01E02.archos.nfo');
    await writeFixture(showNfo, `<tvshow><title>Show With Episodes</title></tvshow>`);
    await writeFixture(ep1Video, 'v1');
    await writeFixture(ep1Nfo, `<episodedetails><title>Ep 1</title><showtitle>Show With Episodes</showtitle><season>1</season><episode>1</episode></episodedetails>`);
    await writeFixture(ep2Video, 'v2');
    await writeFixture(ep2Nfo, `<episodedetails><title>Ep 2</title><showtitle>Show With Episodes</showtitle><season>1</season><episode>2</episode></episodedetails>`);
    await fs.utimes(showNfo, newerNfoDate, newerNfoDate);
    await fs.utimes(ep1Video, ep1Date, ep1Date);
    await fs.utimes(ep1Nfo, newerNfoDate, newerNfoDate);
    await fs.utimes(ep2Video, ep2Date, ep2Date);
    await fs.utimes(ep2Nfo, newerNfoDate, newerNfoDate);

    // 3. TV show with only tvshow.archos.nfo and unindexed video in Season 01/
    const unindexedShowDir = path.join(nasRoot, 'UnindexedShow');
    const unindexedShowNfo = path.join(unindexedShowDir, 'UnindexedShow-tvshow.archos.nfo');
    const unindexedVideo = path.join(unindexedShowDir, 'Season 01', 'Unindexed.S01E01.mkv');
    await writeFixture(unindexedShowNfo, `<tvshow><title>Unindexed Show</title></tvshow>`);
    await writeFixture(unindexedVideo, 'v');
    await fs.utimes(unindexedShowNfo, newerNfoDate, newerNfoDate);
    await fs.utimes(unindexedVideo, unindexedEpDate, unindexedEpDate);

    // 4. Standalone NFO without any video file
    const standaloneDir = path.join(nasRoot, 'StandaloneMovie');
    const standaloneNfo = path.join(standaloneDir, 'StandaloneMovie.archos.nfo');
    await writeFixture(standaloneNfo, `<movie><title>Standalone Movie</title><year>2025</year></movie>`);
    await fs.utimes(standaloneNfo, newerNfoDate, newerNfoDate);

    const lib = await scanNasDirectory(nasRoot);
    assert.equal(lib.timestampSource, 'video');

    const movie = lib.items.find((x) => x.title === 'Older Movie');
    assert.ok(movie);
    assert.ok(Math.abs(movie.fileTimestampMs - movieDate.getTime()) <= 1000);
    assert.equal(movie.fileDate.slice(0, 10), '2022-03-10');

    const show = lib.items.find((x) => x.title === 'Show With Episodes');
    assert.ok(show);
    assert.ok(Math.abs(show.fileTimestampMs - ep2Date.getTime()) <= 1000);
    assert.equal(show.fileDate.slice(0, 10), '2024-06-20');
    assert.ok(Math.abs(show.episodes[0].fileTimestampMs - ep1Date.getTime()) <= 1000);
    assert.ok(Math.abs(show.episodes[1].fileTimestampMs - ep2Date.getTime()) <= 1000);

    const unindexedShow = lib.items.find((x) => x.title === 'Unindexed Show');
    assert.ok(unindexedShow);
    assert.ok(Math.abs(unindexedShow.fileTimestampMs - unindexedEpDate.getTime()) <= 1000);
    assert.equal(unindexedShow.fileDate.slice(0, 10), '2023-09-05');

    const standalone = lib.items.find((x) => x.title === 'Standalone Movie');
    assert.ok(standalone);
    assert.equal(standalone.fileTimestampMs, 0);
    assert.equal(standalone.fileDate, '');
  } finally {
    await fs.rm(nasRoot, { recursive: true, force: true });
  }
});
