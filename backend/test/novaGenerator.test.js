import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { scanUnmatchedVideos, writeNovaFilesToNas } from '../src/novaGenerator.js';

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
