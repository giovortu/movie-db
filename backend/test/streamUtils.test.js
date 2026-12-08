import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  getVideoMimeType,
  parseByteRange,
  srtToWebVtt,
  findSubtitleFilesForVideo,
  buildM3uPlaylist,
  buildMultiM3uPlaylist,
} from '../src/streamUtils.js';

test('getVideoMimeType maps common video extensions accurately', () => {
  assert.equal(getVideoMimeType('/nas/movie.mp4'), 'video/mp4');
  assert.equal(getVideoMimeType('/nas/movie.m4v'), 'video/mp4');
  assert.equal(getVideoMimeType('/nas/movie.mkv'), 'video/x-matroska');
  assert.equal(getVideoMimeType('/nas/movie.avi'), 'video/x-msvideo');
  assert.equal(getVideoMimeType('/nas/movie.webm'), 'video/webm');
  assert.equal(getVideoMimeType('/nas/movie.unknown'), 'application/octet-stream');
});

test('parseByteRange parses valid ranges and rejects invalid ones', () => {
  assert.deepEqual(parseByteRange('bytes=0-999', 5000), { start: 0, end: 999 });
  assert.deepEqual(parseByteRange('bytes=500-', 5000), { start: 500, end: 4999 });
  assert.deepEqual(parseByteRange('bytes=-200', 5000), { start: 4800, end: 4999 });
  assert.deepEqual(parseByteRange('bytes=100-9999', 5000), { start: 100, end: 4999 });

  assert.equal(parseByteRange('bytes=6000-7000', 5000), null);
  assert.equal(parseByteRange('bytes=500-200', 5000), null);
  assert.equal(parseByteRange('bytes=-', 5000), null);
  assert.equal(parseByteRange('invalid', 5000), null);
});

test('srtToWebVtt strips BOM, normalizes CRLF, and converts timestamps', () => {
  const srt = '\uFEFF1\r\n00:01:23,456 --> 00:01:25,789\r\nCiao mondo!\r\n';
  const vtt = srtToWebVtt(srt);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:01:23.456 --> 00:01:25.789'));
  assert.ok(vtt.includes('Ciao mondo!'));
  assert.equal(vtt.includes('\r'), false);
});

test('findSubtitleFilesForVideo finds companion subtitles in video dir and Subs folder', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'movdb-subs-'));
  try {
    const videoPath = path.join(tmp, 'Inception.mkv');
    await fs.writeFile(videoPath, 'vid');
    await fs.writeFile(path.join(tmp, 'Inception.it.srt'), 'sub-it');
    await fs.writeFile(path.join(tmp, 'Inception.en.vtt'), 'sub-en');
    await fs.mkdir(path.join(tmp, 'Subs'), { recursive: true });
    await fs.writeFile(path.join(tmp, 'Subs', 'Inception.ita.forced.srt'), 'sub-forced');
    await fs.writeFile(path.join(tmp, 'OtherMovie.srt'), 'unrelated');

    const tracks = await findSubtitleFilesForVideo(videoPath);
    assert.equal(tracks.length, 3);
    // Italian tracks sorted first
    assert.equal(tracks[0].lang, 'it');
    assert.equal(tracks[1].lang, 'it');
    assert.equal(tracks[2].lang, 'en');
    assert.equal(
      tracks.some((t) => t.fileName === 'OtherMovie.srt'),
      false
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('buildM3uPlaylist generates valid M3U playlist', () => {
  const m3u = buildM3uPlaylist({
    title: 'Inception\n2010',
    streamUrl: 'http://localhost:3005/api/stream?path=%2Fnas%2FInception.mkv',
  });
  assert.equal(
    m3u,
    '#EXTM3U\n#EXTINF:-1,Inception 2010\nhttp://localhost:3005/api/stream?path=%2Fnas%2FInception.mkv\n'
  );
});

test('buildMultiM3uPlaylist generates multi-episode M3U playlist', () => {
  const m3u = buildMultiM3uPlaylist([
    { title: 'Show - S01E01 - Pilot', streamUrl: 'http://localhost:3005/api/stream?path=1' },
    { title: 'Show - S01E02 - Next', streamUrl: 'http://localhost:3005/api/stream?path=2' },
    { title: 'Missing URL' },
  ]);
  assert.equal(
    m3u,
    '#EXTM3U\n#EXTINF:-1,Show - S01E01 - Pilot\nhttp://localhost:3005/api/stream?path=1\n#EXTINF:-1,Show - S01E02 - Next\nhttp://localhost:3005/api/stream?path=2\n'
  );
});
