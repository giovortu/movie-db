import fs from 'node:fs/promises';
import path from 'node:path';

export function normalizeProgressKey(videoPath) {
  if (!videoPath || typeof videoPath !== 'string') return '';
  return videoPath.replace(/\\/g, '/').trim().toLowerCase();
}

export function makeItemWatchedKey(itemId) {
  if (!itemId) return '';
  return `item::${String(itemId).trim().toLowerCase()}`;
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

  const prev = store[key] || {};
  const positionMs = Math.max(0, Math.round(Number(entry.positionMs) || 0));
  const durationMs = Math.max(0, Math.round(Number(entry.durationMs ?? prev.durationMs) || 0));
  const nowIso = entry.updatedAt ? String(entry.updatedAt) : new Date().toISOString();

  const buildBase = () => ({
    videoPath,
    itemId: entry.itemId ? String(entry.itemId) : prev.itemId || '',
    type:
      entry.type === 'tvshow' || entry.type === 'episode'
        ? entry.type
        : entry.type === 'movie'
          ? 'movie'
          : prev.type || 'movie',
    title: entry.title ? String(entry.title) : prev.title || path.basename(videoPath),
    subtitle: entry.subtitle !== undefined ? String(entry.subtitle || '') : prev.subtitle || '',
    season:
      entry.season !== undefined && entry.season !== null
        ? Number(entry.season)
        : prev.season ?? null,
    episode:
      entry.episode !== undefined && entry.episode !== null
        ? Number(entry.episode)
        : prev.episode ?? null,
    posterPath: entry.posterPath !== undefined ? String(entry.posterPath || '') : prev.posterPath || '',
    remotePoster:
      entry.remotePoster !== undefined ? String(entry.remotePoster || '') : prev.remotePoster || '',
    durationMs,
    updatedAt: nowIso,
  });

  // >= 92%: mark as watched and remove from "Continua a guardare" (positionMs = 0)
  if (durationMs > 0 && positionMs / durationMs >= 0.92) {
    const saved = {
      ...buildBase(),
      positionMs: 0,
      watched: true,
      watchedAt: nowIso,
    };
    store[key] = saved;
    return { completed: true, watched: true, item: saved };
  }

  // At/before start (<= 0): clear in-progress, preserve watched state if already watched
  if (positionMs <= 0) {
    if (prev.watched) {
      const saved = {
        ...prev,
        positionMs: 0,
        updatedAt: nowIso,
      };
      store[key] = saved;
      return { completed: false, watched: true, item: saved };
    }
    delete store[key];
    return { completed: true, watched: false, item: null };
  }

  const saved = {
    ...buildBase(),
    positionMs,
    watched: false,
    watchedAt: '',
  };

  store[key] = saved;
  return { completed: false, watched: false, item: saved };
}

export function setWatchedEntry(store, entry) {
  const videoPath = entry?.videoPath ? String(entry.videoPath).trim() : '';
  const itemId = entry?.itemId ? String(entry.itemId).trim() : '';
  const key = videoPath ? normalizeProgressKey(videoPath) : makeItemWatchedKey(itemId);
  if (!key) {
    throw new Error('videoPath o itemId obbligatorio');
  }

  const watched = Boolean(entry?.watched);
  const prev = store[key] || {};
  const nowIso = entry.updatedAt ? String(entry.updatedAt) : new Date().toISOString();

  if (!watched) {
    const fallbackItemKey = itemId ? makeItemWatchedKey(itemId) : '';
    if (fallbackItemKey && fallbackItemKey !== key && fallbackItemKey in store) {
      delete store[fallbackItemKey];
    }
    const resetProgress = Boolean(entry?.resetProgress);
    if (!resetProgress && prev.positionMs > 0) {
      store[key] = {
        ...prev,
        watched: false,
        watchedAt: '',
        updatedAt: nowIso,
      };
      return { watched: false, item: store[key] };
    }
    delete store[key];
    return { watched: false, item: null };
  }

  const saved = {
    videoPath,
    itemId: itemId || prev.itemId || '',
    type:
      entry.type === 'tvshow' || entry.type === 'episode'
        ? entry.type
        : entry.type === 'movie'
          ? 'movie'
          : prev.type || 'movie',
    title: entry.title ? String(entry.title) : prev.title || (videoPath ? path.basename(videoPath) : ''),
    subtitle: entry.subtitle !== undefined ? String(entry.subtitle || '') : prev.subtitle || '',
    season:
      entry.season !== undefined && entry.season !== null
        ? Number(entry.season)
        : prev.season ?? null,
    episode:
      entry.episode !== undefined && entry.episode !== null
        ? Number(entry.episode)
        : prev.episode ?? null,
    posterPath: entry.posterPath !== undefined ? String(entry.posterPath || '') : prev.posterPath || '',
    remotePoster:
      entry.remotePoster !== undefined ? String(entry.remotePoster || '') : prev.remotePoster || '',
    positionMs: 0,
    durationMs: Math.max(0, Math.round(Number(entry.durationMs ?? prev.durationMs) || 0)),
    watched: true,
    watchedAt: nowIso,
    updatedAt: nowIso,
  };

  store[key] = saved;
  return { watched: true, item: saved };
}

export function deleteProgressEntry(store, videoPath, { clearWatched = false } = {}) {
  const key = normalizeProgressKey(videoPath);
  if (!key || !(key in store)) return false;
  if (!clearWatched && store[key]?.watched) {
    store[key] = { ...store[key], positionMs: 0 };
    return true;
  }
  delete store[key];
  return true;
}

export function listProgressEntries(store, limit = 30) {
  return Object.values(store || {})
    .filter((e) => e && e.videoPath && !e.watched && e.positionMs > 0)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    .slice(0, limit);
}

export function listWatchedEntries(store) {
  return Object.values(store || {})
    .filter((e) => e && e.watched === true)
    .sort((a, b) =>
      String(b.watchedAt || b.updatedAt || '').localeCompare(String(a.watchedAt || a.updatedAt || ''))
    );
}

export function buildWatchedLookup(store) {
  const watchedKeys = new Set();
  const inProgressByKey = new Map();
  for (const [k, entry] of Object.entries(store || {})) {
    if (!entry) continue;
    if (entry.watched) {
      watchedKeys.add(k);
      if (entry.videoPath) watchedKeys.add(normalizeProgressKey(entry.videoPath));
    } else if (entry.positionMs > 0) {
      inProgressByKey.set(k, entry);
      if (entry.videoPath) inProgressByKey.set(normalizeProgressKey(entry.videoPath), entry);
    }
  }
  return { watchedKeys, inProgressByKey };
}
