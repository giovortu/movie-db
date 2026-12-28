import fs from 'node:fs/promises';
import path from 'node:path';

export function normalizeFavoriteKey(itemId) {
  if (!itemId || typeof itemId !== 'string') return '';
  return itemId.trim().toLowerCase();
}

export async function loadFavorites(filePath) {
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

export async function saveFavorites(filePath, store) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(store, null, 2), 'utf8');
}

export function setFavoriteEntry(store, entry) {
  const itemId = entry?.itemId ? String(entry.itemId).trim() : '';
  const key = normalizeFavoriteKey(itemId);
  if (!key) {
    throw new Error('itemId obbligatorio');
  }

  const favorite = Boolean(entry?.favorite);
  if (!favorite) {
    const existed = key in store;
    delete store[key];
    return { favorite: false, removed: existed, item: null };
  }

  const prev = store[key] || {};
  const addedAt = entry.addedAt
    ? String(entry.addedAt)
    : prev.addedAt || new Date().toISOString();

  const saved = {
    itemId,
    type: entry.type === 'tvshow' ? 'tvshow' : entry.type === 'movie' ? 'movie' : prev.type || 'movie',
    title: entry.title ? String(entry.title) : prev.title || '',
    posterPath: entry.posterPath !== undefined ? String(entry.posterPath || '') : prev.posterPath || '',
    remotePoster:
      entry.remotePoster !== undefined ? String(entry.remotePoster || '') : prev.remotePoster || '',
    addedAt,
  };

  store[key] = saved;
  return { favorite: true, removed: false, item: saved };
}

export function deleteFavoriteEntry(store, itemId) {
  const key = normalizeFavoriteKey(itemId);
  if (!key || !(key in store)) return false;
  delete store[key];
  return true;
}

export function listFavoriteEntries(store) {
  return Object.values(store || {})
    .filter((e) => e && e.itemId)
    .sort((a, b) => String(b.addedAt || '').localeCompare(String(a.addedAt || '')));
}

export function buildFavoriteLookup(store) {
  const byKey = new Map();
  for (const [k, entry] of Object.entries(store || {})) {
    if (!entry || !entry.itemId) continue;
    byKey.set(k, entry);
    byKey.set(normalizeFavoriteKey(entry.itemId), entry);
  }
  return byKey;
}
