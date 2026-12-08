import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  isIgnoredNfoFileName,
  isSeasonFolderName,
  isSeasonSubfolderOfParent,
  extractSeasonEpisodeFromPath,
  resolveSeriesRootFolder,
  stripSeasonFolders,
} from '../src/mediaUtils.js';

test('isIgnoredNfoFileName ignores movie.nfo case-insensitively and preserves others', () => {
  assert.equal(isIgnoredNfoFileName('movie.nfo'), true);
  assert.equal(isIgnoredNfoFileName('MOVIE.NFO'), true);
  assert.equal(isIgnoredNfoFileName('Movie.Nfo'), true);
  assert.equal(isIgnoredNfoFileName('Inception.archos.nfo'), false);
  assert.equal(isIgnoredNfoFileName('movie.archos.nfo'), false);
  assert.equal(isIgnoredNfoFileName('tvshow.nfo'), false);
  assert.equal(isIgnoredNfoFileName('my-movie.nfo'), false);
});

test('isSeasonFolderName recognizes common season and disc folders', () => {
  assert.equal(isSeasonFolderName('Season 1'), true);
  assert.equal(isSeasonFolderName('Season 02'), true);
  assert.equal(isSeasonFolderName('Stagione 3'), true);
  assert.equal(isSeasonFolderName('S01'), true);
  assert.equal(isSeasonFolderName('Specials'), true);
  assert.equal(isSeasonFolderName('CD 1'), true);
  assert.equal(isSeasonFolderName('Breaking Bad'), false);
  assert.equal(isSeasonFolderName('Scifi'), false);
});

test('extractSeasonEpisodeFromPath handles SxxExx, 1x02, Ep, Cd X di Y, and Season/01', () => {
  assert.deepEqual(
    extractSeasonEpisodeFromPath('/nas/Show/Show.S02E05.1080p.mkv'),
    {
      matched: true,
      season: 2,
      episode: 5,
      rawShowPart: 'Show.',
      matchSource: 'sxe',
    }
  );

  assert.deepEqual(
    extractSeasonEpisodeFromPath('/nas/Show/Show.1x2.avi'),
    {
      matched: true,
      season: 1,
      episode: 2,
      rawShowPart: 'Show.',
      matchSource: 'sxe',
    }
  );

  assert.deepEqual(
    extractSeasonEpisodeFromPath('/nas/Andromeda/A come Andromeda Cd 2 di 5.avi'),
    {
      matched: true,
      season: 1,
      episode: 2,
      rawShowPart: 'A come Andromeda ',
      matchSource: 'cd_part',
    }
  );

  assert.deepEqual(
    extractSeasonEpisodeFromPath('/nas/Show/Season 03/04 - The Fly.mkv'),
    {
      matched: true,
      season: 3,
      episode: 4,
      rawShowPart: '',
      matchSource: 'folder_numbered',
    }
  );

  assert.equal(
    extractSeasonEpisodeFromPath('/nas/Inception (2010)/Inception.mkv').matched,
    false
  );
});

test('resolveSeriesRootFolder and stripSeasonFolders handle nested categories and seasons without collapsing containers', () => {
  const nasRoot = path.resolve('/tmp/nas-movies');

  // Direct show + season subfolder
  assert.equal(
    resolveSeriesRootFolder(nasRoot, path.join(nasRoot, 'Breaking Bad', 'Season 01')),
    path.join(nasRoot, 'Breaking Bad')
  );

  // Category container ("Scifi" or "CD/SciFi") keeps each series separate
  assert.equal(
    resolveSeriesRootFolder(nasRoot, path.join(nasRoot, 'Scifi', 'Expanse', 'Season 02')),
    path.join(nasRoot, 'Scifi', 'Expanse')
  );
  assert.equal(
    resolveSeriesRootFolder(nasRoot, path.join(nasRoot, 'CD', 'SciFi', 'Foundation', 'S01')),
    path.join(nasRoot, 'CD', 'SciFi', 'Foundation')
  );

  // Known show roots override
  const known = new Set([path.join(nasRoot, 'CD', 'Drama', 'Sopranos').toLowerCase()]);
  assert.equal(
    resolveSeriesRootFolder(
      nasRoot,
      path.join(nasRoot, 'CD', 'Drama', 'Sopranos', 'Extra Disc'),
      known
    ),
    path.join(nasRoot, 'CD', 'Drama', 'Sopranos')
  );

  // Direct child of nasRoot named like S01 doesn't collapse into nasRoot
  assert.equal(
    stripSeasonFolders(nasRoot, path.join(nasRoot, 'S01')),
    path.join(nasRoot, 'S01')
  );
});

test('isSeasonSubfolderOfParent and stripSeasonFolders handle titled season subfolders safely', () => {
  const nasRoot = path.resolve('/tmp/nas-movies');

  assert.equal(isSeasonSubfolderOfParent('Season 01 (2022)', 'Breaking Bad'), true);
  assert.equal(isSeasonSubfolderOfParent('Stagione 2 - 1080p', 'Breaking Bad'), true);
  assert.equal(isSeasonSubfolderOfParent('Breaking Bad - Season 1', 'Breaking Bad'), true);
  assert.equal(isSeasonSubfolderOfParent('Breaking.Bad.S01.1080p', 'Breaking Bad'), true);
  assert.equal(isSeasonSubfolderOfParent('Breaking.Bad.S01', 'Scifi'), false);

  assert.equal(
    stripSeasonFolders(nasRoot, path.join(nasRoot, 'Breaking Bad', 'Breaking Bad - Season 1')),
    path.join(nasRoot, 'Breaking Bad')
  );
  assert.equal(
    stripSeasonFolders(nasRoot, path.join(nasRoot, 'Scifi', 'Breaking.Bad.S01')),
    path.join(nasRoot, 'Scifi', 'Breaking.Bad.S01')
  );
});
