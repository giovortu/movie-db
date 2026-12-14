import path from 'node:path';
import crypto from 'node:crypto';

export const VIDEO_EXTENSIONS = new Set([
  '.mkv',
  '.mp4',
  '.avi',
  '.m4v',
  '.mov',
  '.wmv',
  '.ts',
  '.m2ts',
  '.mts',
  '.iso',
  '.webm',
  '.mpg',
  '.mpeg',
  '.mpe',
  '.mp2',
  '.mpv',
  '.mpv2',
  '.mp2v',
  '.m2v',
  '.flv',
  '.f4v',
  '.divx',
  '.xvid',
  '.ogv',
  '.ogm',
  '.ogg',
  '.vob',
  '.ifo',
  '.3gp',
  '.3g2',
  '.asf',
  '.rm',
  '.rmvb',
  '.tp',
  '.trp',
  '.evo',
  '.dat',
  '.nsv',
  '.wtv',
  '.dvr-ms',
  '.mk3d',
  '.qt',
  '.viv',
  '.h264',
  '.h265',
  '.hevc',
  '.av1',
  '.vp9',
  '.bivx',
  '.pva',
  '.nuv',
]);

export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

export const IGNORED_DIRS = new Set([
  'subs',
  'subtitles',
  'featurettes',
  'extras',
  'sample',
  'samples',
  'behind the scenes',
  'deleted scenes',
  'interviews',
  'scenes',
  'shorts',
  'trailers',
  'other',
  'novels',
  'books',
  'ost',
  'soundtrack',
  '.recycle',
  '$recycle.bin',
  'system volume information',
]);

export const MAX_SCAN_DEPTH = 12;

export function makeId(input) {
  return crypto.createHash('md5').update(String(input).toLowerCase()).digest('hex').slice(0, 16);
}

/**
 * Extracts clean tt\d+ IMDb ID if valid
 */
export function normalizeImdbId(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const m = raw.match(/(tt\d{5,10})/i);
  return m ? m[1].toLowerCase() : '';
}

/**
 * Normalizes a series title for matching across seasons/releases
 */
export function normalizeSeriesTitle(title = '') {
  return String(title || '')
    .toLowerCase()
    .replace(/(?:^|[\s._:-]+)(?:season|stagione|stag\.?)\s*\d+.*$/i, '')
    .replace(/(?:^|[\s._:-]+)s\d{1,2}(?:$|[\s._-].*)$/i, '')
    .replace(/(?:^|[\s._:-]+)\d{1,2}[°ªa]\s*stagione.*$/i, '')
    .replace(/\s+\b(19\d{2}|20\d{2})\b$/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Cleans up a raw filename or folder name into a human-readable title and optional year
 */
export function parseCleanFilename(rawName) {
  const ext = path.extname(rawName).toLowerCase();
  const withoutExt = VIDEO_EXTENSIONS.has(ext) ? rawName.slice(0, -ext.length) : rawName;
  const base = withoutExt.replace(/^\[[^\]]+\]\s*/, '');
  const yearMatch = base.match(/[\(\[\.\s](19\d{2}|20\d{2})[\)\]\.\s]/);
  const year = yearMatch ? parseInt(yearMatch[1], 10) : null;
  let titlePart = yearMatch ? base.slice(0, yearMatch.index) : base;
  titlePart = titlePart
    .replace(/[\._]/g, ' ')
    .replace(/\s*-\s*Season\s*\d+.*$/i, '')
    .replace(/\s+S\d{2}.*$/i, '')
    .replace(/[\(\[\{].*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    title: titlePart || rawName,
    year,
  };
}

/**
 * Globally ignores generic `movie.nfo` files (`.archos.nfo` already holds movie/series metadata).
 */
export function isIgnoredNfoFileName(fileName) {
  return String(fileName || '').toLowerCase() === 'movie.nfo';
}

/**
 * Ignores scene sample video clips such as `Sample.mkv`, `Movie.2022.sample.mkv`, `Movie-sample.mp4`, `sample-movie.avi`.
 */
export function isSampleVideoFileName(fileName) {
  const stem = stripMediaExtension(String(fileName || '')).trim().toLowerCase();
  if (!stem) return false;
  return /^(?:sample\d*|sample[._-].+|.+[._-]sample\d*)$/.test(stem);
}

const SEASON_FOLDER_RE =
  /^(?:(?:season|stagione|stag\.?|s|cd|disc|disk|dvd|part|parte)\s*\d+|\d{1,2}[°ªa]\s*stagione|specials?|extras?)(?:\s*(?:[-–([]|\(\d{4}\)).*)?$/i;

const SEASON_MARKER_RE =
  /(?:\b(?:season|stagione|stag\.?)\s*(\d{1,2})\b|\bS(\d{1,2})\b|\b(\d{1,2})[°ªa]\s*stagione\b)/i;

export function isSeasonFolderName(folderName) {
  return SEASON_FOLDER_RE.test(String(folderName || '').trim());
}

/**
 * Returns true if `folderName` is a season/disc subfolder of `parentName`, either because
 * it's a pure season folder name ("Season 01 (2022)", "Stagione 2 - 1080p", "S01")
 * or because it carries a season marker and shares the normalized title of `parentName`
 * (e.g. "Breaking Bad/Breaking Bad - Season 1" or "Breaking Bad/Breaking.Bad.S01.1080p").
 */
export function isSeasonSubfolderOfParent(folderName, parentName = '') {
  const trimmed = String(folderName || '').trim();
  if (!trimmed) return false;
  if (isSeasonFolderName(trimmed)) return true;

  if (parentName && SEASON_MARKER_RE.test(trimmed)) {
    const normChild = normalizeSeriesTitle(trimmed);
    const normParent = normalizeSeriesTitle(parentName);
    if (normChild && normParent && normChild === normParent) {
      return true;
    }
  }
  return false;
}

/**
 * Extracts integer season number from a folder name like "Season 02", "Stagione 3", "S01", "1a Stagione", "Specials".
 */
export function extractSeasonFromFolderName(folderName) {
  const trimmed = String(folderName || '').trim();
  if (!trimmed) return null;
  if (/^specials?(?:\b.*)?$/i.test(trimmed)) return 0;
  const m = trimmed.match(SEASON_MARKER_RE);
  if (m) {
    const num = m[1] || m[2] || m[3];
    if (num) return parseInt(num, 10);
  }
  return null;
}

/**
 * Strips trailing `.archos.nfo`, `.nfo`, or video extension to get the file stem.
 */
export function stripMediaExtension(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.archos.nfo')) return fileName.slice(0, -'.archos.nfo'.length);
  if (lower.endsWith('.nfo')) return fileName.slice(0, -'.nfo'.length);
  const ext = path.extname(fileName);
  return ext ? fileName.slice(0, -ext.length) : fileName;
}

/**
 * Extracts season and episode numbers from a video/nfo path using filename and parent folder patterns.
 */
export function extractSeasonEpisodeFromPath(filePath) {
  const fileName = path.basename(filePath);
  const dirName = path.basename(path.dirname(filePath));
  const stem = stripMediaExtension(fileName);
  const folderSeason = extractSeasonFromFolderName(dirName);

  // 1. S01E02, S1.E2, S01E02-E03, S01E02E03
  const sxeMatch =
    stem.match(/\bS(\d{1,2})[\.\s_-]*E(\d{1,3})(?:[-–\s_]*E?\d{1,3})?\b/i) ||
    stem.match(/\b(\d{1,2})x(\d{1,3})\b/i);
  if (sxeMatch) {
    return {
      matched: true,
      season: parseInt(sxeMatch[1], 10),
      episode: parseInt(sxeMatch[2], 10),
      rawShowPart: stem.slice(0, sxeMatch.index),
      matchSource: 'sxe',
    };
  }

  // 2. Cd 1 di 5 / Part 2 of 4 / Ep 3 of 6
  const cdPartMatch = stem.match(
    /\b(?:Cd|Parte?|Ep(?:isode|isodio)?)\s*(\d{1,2})\s*(?:di|of)\s*(\d{1,2})\b/i
  );
  if (cdPartMatch) {
    return {
      matched: true,
      season: folderSeason ?? 1,
      episode: parseInt(cdPartMatch[1], 10),
      rawShowPart: stem.slice(0, cdPartMatch.index),
      matchSource: 'cd_part',
    };
  }

  // 3. Standalone Ep 03 / Episodio 3 / E03 (requires either season folder or non-empty prefix)
  const epOnlyMatch = stem.match(/\b(?:Ep(?:isode|isodio)?\.?\s*|E)(\d{1,3})\b/i);
  if (epOnlyMatch && (folderSeason !== null || epOnlyMatch.index > 0)) {
    return {
      matched: true,
      season: folderSeason ?? 1,
      episode: parseInt(epOnlyMatch[1], 10),
      rawShowPart: stem.slice(0, epOnlyMatch.index),
      matchSource: 'ep_only',
    };
  }

  // 4. Numbered file inside a season folder: "01 - Pilot.mkv" or "02.Title.mkv"
  if (folderSeason !== null) {
    const leadingNumMatch = stem.match(/^(\d{1,3})\s*[-–._\s]+(.+)$/);
    if (leadingNumMatch) {
      return {
        matched: true,
        season: folderSeason,
        episode: parseInt(leadingNumMatch[1], 10),
        rawShowPart: '',
        matchSource: 'folder_numbered',
      };
    }
  }

  return {
    matched: false,
    season: null,
    episode: null,
    rawShowPart: stem,
    matchSource: null,
  };
}

/**
 * Climbs upward past season/disc subfolders without ever escaping into or past nasRoot.
 */
export function stripSeasonFolders(nasRoot, dirPath) {
  const normRoot = path.resolve(nasRoot).toLowerCase();
  let cur = path.resolve(dirPath);

  while (cur.toLowerCase() !== normRoot) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    if (parent.toLowerCase() === normRoot) {
      // Do not collapse a direct child of nasRoot into nasRoot itself
      break;
    }
    if (isSeasonSubfolderOfParent(path.basename(cur), path.basename(parent))) {
      cur = parent;
    } else {
      break;
    }
  }

  return cur;
}

/**
 * Determines the actual series root folder inside nasRoot, walking up past season subfolders
 * or matching against known show roots without collapsing generic category folders.
 */
export function resolveSeriesRootFolder(nasRoot, targetDirPath, knownShowRoots = null) {
  if (!targetDirPath) return nasRoot;
  const resolvedRoot = path.resolve(nasRoot);
  const resolvedTarget = path.resolve(targetDirPath);
  const normRoot = resolvedRoot.toLowerCase();
  const normTarget = resolvedTarget.toLowerCase();

  if (normTarget === normRoot || !normTarget.startsWith(normRoot + path.sep)) {
    return resolvedTarget;
  }

  if (knownShowRoots && knownShowRoots.size > 0) {
    let cur = resolvedTarget;
    while (cur.toLowerCase() !== normRoot) {
      const curLower = cur.toLowerCase();
      if (knownShowRoots instanceof Map) {
        if (knownShowRoots.has(curLower)) return knownShowRoots.get(curLower);
      } else if (knownShowRoots.has(curLower)) {
        return cur;
      }
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }

  return stripSeasonFolders(nasRoot, resolvedTarget);
}
