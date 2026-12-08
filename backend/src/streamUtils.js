import fs from 'node:fs/promises';
import path from 'node:path';

const VIDEO_MIME_TYPES = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mk3d': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.qt': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.divx': 'video/x-msvideo',
  '.xvid': 'video/x-msvideo',
  '.ogv': 'video/ogg',
  '.ogg': 'video/ogg',
  '.ogm': 'video/ogg',
  '.ts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.mts': 'video/mp2t',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.mpe': 'video/mpeg',
  '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv',
  '.f4v': 'video/x-flv',
  '.3gp': 'video/3gpp',
};

/**
 * Returns the HTTP Content-Type for a video file extension.
 */
export function getVideoMimeType(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  return VIDEO_MIME_TYPES[ext] || 'application/octet-stream';
}

/**
 * Parses an HTTP Range header ("bytes=start-end", "bytes=start-", "bytes=-suffix")
 * for a file of `fileSize` bytes. Returns `{ start, end }` or `null` if invalid/unsatisfiable.
 */
export function parseByteRange(rangeHeader, fileSize) {
  if (!rangeHeader || typeof rangeHeader !== 'string' || !Number.isFinite(fileSize) || fileSize <= 0) {
    return null;
  }
  const match = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!match) return null;

  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return null;

  let start;
  let end;

  if (rawStart === '') {
    // Suffix byte range: bytes=-500 (last 500 bytes)
    const suffixLen = parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return null;
    start = Math.max(0, fileSize - suffixLen);
    end = fileSize - 1;
  } else {
    start = parseInt(rawStart, 10);
    if (!Number.isFinite(start) || start < 0 || start >= fileSize) return null;
    if (rawEnd === '') {
      end = fileSize - 1;
    } else {
      end = parseInt(rawEnd, 10);
      if (!Number.isFinite(end) || end < start) return null;
      if (end >= fileSize) end = fileSize - 1;
    }
  }

  return { start, end };
}

/**
 * Converts SubRip (.srt) subtitle text into WebVTT (.vtt) format for HTML5 <track>.
 */
export function srtToWebVtt(srtText) {
  const cleaned = String(srtText || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const converted = cleaned.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2 --> $3.$4'
  );

  return `WEBVTT\n\n${converted.trim()}\n`;
}

const LANG_LABEL_MAP = {
  it: { lang: 'it', label: 'Italiano' },
  ita: { lang: 'it', label: 'Italiano' },
  en: { lang: 'en', label: 'English' },
  eng: { lang: 'en', label: 'English' },
  es: { lang: 'es', label: 'Español' },
  spa: { lang: 'es', label: 'Español' },
  fr: { lang: 'fr', label: 'Français' },
  fra: { lang: 'fr', label: 'Français' },
  fre: { lang: 'fr', label: 'Français' },
  de: { lang: 'de', label: 'Deutsch' },
  ger: { lang: 'de', label: 'Deutsch' },
  deu: { lang: 'de', label: 'Deutsch' },
  pt: { lang: 'pt', label: 'Português' },
  por: { lang: 'pt', label: 'Português' },
};

function parseSubtitleTrackMeta(fileName, stemLower) {
  const lower = fileName.toLowerCase();
  const ext = path.extname(lower);
  const withoutExt = lower.slice(0, -ext.length);
  const suffix = withoutExt.slice(stemLower.length); // e.g. "", ".it", ".ita.forced", ".en"
  const tokens = suffix
    .split('.')
    .map((t) => t.trim())
    .filter(Boolean);

  let lang = 'it';
  let label = 'Sottotitoli';
  let isForced = false;

  for (const tok of tokens) {
    if (tok === 'forced') {
      isForced = true;
    } else if (LANG_LABEL_MAP[tok]) {
      lang = LANG_LABEL_MAP[tok].lang;
      label = LANG_LABEL_MAP[tok].label;
    }
  }

  if (isForced) {
    label = `${label} (Forced)`;
  } else if (tokens.length > 0 && label === 'Sottotitoli') {
    label = tokens.join(' ').toUpperCase();
  }

  return { lang, label, ext };
}

/**
 * Finds companion .srt and .vtt subtitle files in the video directory and Subs/Subtitles subfolders.
 */
export async function findSubtitleFilesForVideo(videoPath) {
  const dirPath = path.dirname(videoPath);
  const videoExt = path.extname(videoPath);
  const stemLower = path.basename(videoPath, videoExt).toLowerCase();
  const candidateDirs = [
    dirPath,
    path.join(dirPath, 'Subs'),
    path.join(dirPath, 'Subtitles'),
    path.join(dirPath, 'subs'),
    path.join(dirPath, 'subtitles'),
  ];

  const seenDirs = new Set();
  const seenFiles = new Set();
  const tracks = [];

  for (const dir of candidateDirs) {
    const dirKey = path.resolve(dir).toLowerCase();
    if (seenDirs.has(dirKey)) continue;
    seenDirs.add(dirKey);

    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const lower = entry.name.toLowerCase();
      if (!lower.endsWith('.srt') && !lower.endsWith('.vtt')) continue;
      if (lower !== `${stemLower}.srt` && lower !== `${stemLower}.vtt` && !lower.startsWith(`${stemLower}.`)) {
        continue;
      }

      const fullPath = path.join(dir, entry.name);
      const fileKey = path.resolve(fullPath).toLowerCase();
      if (seenFiles.has(fileKey)) continue;
      seenFiles.add(fileKey);

      const meta = parseSubtitleTrackMeta(entry.name, stemLower);
      tracks.push({
        path: fullPath,
        fileName: entry.name,
        lang: meta.lang,
        label: meta.label,
        ext: meta.ext,
      });
    }
  }

  // Sort Italian tracks first, then .vtt before .srt, then filename
  tracks.sort((a, b) => {
    const aIt = a.lang === 'it' ? 0 : 1;
    const bIt = b.lang === 'it' ? 0 : 1;
    if (aIt !== bIt) return aIt - bIt;
    if (a.ext !== b.ext) return a.ext === '.vtt' ? -1 : 1;
    return a.fileName.localeCompare(b.fileName, 'it');
  });

  return tracks;
}

/**
 * Builds a multi-entry M3U playlist string for external players like VLC / Kodi / IINA.
 */
export function buildMultiM3uPlaylist(entries = []) {
  const lines = ['#EXTM3U'];
  for (const entry of entries) {
    if (!entry?.streamUrl) continue;
    const safeTitle = String(entry.title || 'Stream').replace(/[\r\n]+/g, ' ').trim();
    lines.push(`#EXTINF:-1,${safeTitle}`);
    lines.push(entry.streamUrl);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Builds an M3U playlist string for external players like VLC / Kodi / IINA.
 */
export function buildM3uPlaylist({ title = 'Stream', streamUrl }) {
  return buildMultiM3uPlaylist([{ title, streamUrl }]);
}
