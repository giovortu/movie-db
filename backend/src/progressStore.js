import fs from 'node:fs/promises';
import path from 'node:path';

export function normalizeProgressKey(videoPath) {
  if (!videoPath || typeof videoPath !== 'string') return '';
  return videoPath.replace(/\\/g, '/').trim().toLowerCase();
}

export async function loadProgress(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // file missing or unreadable
  }
  return {};
}

export async function saveProgress(filePath, store) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(store, null, 2), 'utf8');
}

export function upsertProgressEntry(store, entry) {
  const videoPath = entry?.videoPath ? String(entry.videoPath).trim() : '';
  const key = normalizeProgressKey(videoPath);
  if (!key) {
    throw new Error('videoPath obbligatorio');
  }

  const positionMs = Math.max(0, Math.round(Number(entry.positionMs) || 0));
  const durationMs = Math.max(0, Math.round(Number(entry.durationMs) || 0));

  // Clear progress if completed (>= 92%) or at/before start (<= 0)
  if (positionMs <= 0 || (durationMs > 0 && positionMs / durationMs >= 0.92)) {
    delete store[key];
    return { completed: true, item: null };
  }

  const saved = {
    videoPath,
    itemId: entry.itemId ? String(entry.itemId) : '',
    type: entry.type === 'tvshow' || entry.type === 'episode' ? entry.type : 'movie',
    title: entry.title ? String(entry.title) : path.basename(videoPath),
    subtitle: entry.subtitle ? String(entry.subtitle) : '',
    season: entry.season !== undefined && entry.season !== null ? Number(entry.season) : null,
    episode: entry.episode !== undefined && entry.episode !== null ? Number(entry.episode) : null,
    posterPath: entry.posterPath ? String(entry.posterPath) : '',
    remotePoster: entry.remotePoster ? String(entry.remotePoster) : '',
    positionMs,
    durationMs,
    updatedAt: entry.updatedAt ? String(entry.updatedAt) : new Date().toISOString(),
  };

  store[key] = saved;
  return { completed: false, item: saved };
}

export function deleteProgressEntry(store, videoPath) {
  const key = normalizeProgressKey(videoPath);
  if (!key || !(key in store)) return false;
  delete store[key];
  return true;
}

export function listProgressEntries(store, limit = 30) {
  return Object.values(store || {})
    .filter((e) => e && e.videoPath && e.positionMs > 0)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    .slice(0, limit);
}
