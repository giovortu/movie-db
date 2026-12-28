import express from 'express';
import cors from 'cors';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { scanNasDirectory } from './scanner.js';
import { fixSeriesInLibrary } from './seriesFixer.js';
import {
  VIDEO_EXTENSIONS,
  IGNORED_DIRS,
  makeId,
  resolveSeriesRootFolder,
  extractSeasonEpisodeFromPath,
  normalizeSeriesTitle,
  stripMediaExtension,
  isSampleVideoFileName,
} from './mediaUtils.js';
import {
  getTmdbCredentials,
  parseSeasonNumber,
  normalizeManualMeta,
  sanitizeFilePrefix,
  scanUnmatchedVideos,
  searchTmdb,
  fetchTmdbFullDetails,
  fetchTmdbShowDetails,
  fetchTmdbEpisodeDetails,
  writeNovaFilesToNas,
  writeNovaTvShowFilesToDir,
  resolveTargetShowDir,
  renameMediaFileWithCompanions,
} from './novaGenerator.js';
import {
  getVideoMimeType,
  parseByteRange,
  srtToWebVtt,
  findSubtitleFilesForVideo,
  buildM3uPlaylist,
  buildMultiM3uPlaylist,
} from './streamUtils.js';
import {
  loadProgress,
  saveProgress,
  upsertProgressEntry,
  setWatchedEntry,
  deleteProgressEntry,
  listProgressEntries,
  listWatchedEntries,
  buildWatchedLookup,
  normalizeProgressKey,
  makeItemWatchedKey,
} from './progressStore.js';
import {
  loadFavorites,
  saveFavorites,
  setFavoriteEntry,
  deleteFavoriteEntry,
  listFavoriteEntries,
  buildFavoriteLookup,
  normalizeFavoriteKey,
} from './favoritesStore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Carica variabili d'ambiente da .env (root del progetto e/o cartella backend)
for (const envCandidate of [
  path.resolve(__dirname, '..', '.env'),
  path.resolve(__dirname, '..', '..', '.env'),
]) {
  if (fsSync.existsSync(envCandidate) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envCandidate);
  }
}

const PORT = parseInt(process.env.BACKEND_PORT || process.env.PORT || '3005', 10);
const NAS_ROOT = process.env.NAS_MOVIES_PATH || '\\\\storagepi\\NAS\\Movies';
const NAS_DISPLAY_ROOT = process.env.NAS_DISPLAY_PATH || NAS_ROOT;
const CACHE_FILE = path.join(__dirname, '..', 'data', 'library-cache.json');
const PROGRESS_FILE = path.join(__dirname, '..', 'data', 'watch-progress.json');
const FAVORITES_FILE = path.join(__dirname, '..', 'data', 'favorites.json');
let watchProgress = {};
let favoritesStore = {};

/**
 * Converte automaticamente un percorso salvato in cache (es. \\storagepi\NAS\Movies\...)
 * nel percorso locale effettivo del sistema/container corrente (es. /mnt/nas/movies/...)
 */
function toRuntimeNasPath(storedPath) {
  if (!storedPath || typeof storedPath !== 'string') return '';
  const prefixes = [
    NAS_ROOT,
    NAS_DISPLAY_ROOT,
    '\\\\storagepi\\NAS\\Movies',
    '//storagepi/NAS/Movies',
    '/mnt/nas/movies',
  ].filter(Boolean);

  const normalizedStored = storedPath.replace(/\\/g, '/');
  for (const pref of prefixes) {
    const normPref = pref.replace(/\\/g, '/').replace(/\/+$/, '');
    if (
      normalizedStored.toLowerCase() === normPref.toLowerCase() ||
      normalizedStored.toLowerCase().startsWith(normPref.toLowerCase() + '/')
    ) {
      const rel = normalizedStored.slice(normPref.length).replace(/^\/+/, '');
      return rel ? path.join(NAS_ROOT, ...rel.split('/')) : NAS_ROOT;
    }
  }
  return storedPath;
}

const app = express();
app.use(cors());
app.use(express.json());

// Comprime automaticamente le risposte JSON > 2KB con gzip (OkHttp / browser) per velocizzare TV e mobile
app.use((req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip')) {
    return next();
  }
  const origJson = res.json.bind(res);
  res.json = (body) => {
    const payload = Buffer.from(JSON.stringify(body), 'utf8');
    if (payload.length < 2048) {
      return origJson(body);
    }
    zlib.gzip(payload, (err, compressed) => {
      if (err || res.headersSent) {
        if (!res.headersSent) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.send(payload);
        }
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(compressed.length));
      res.send(compressed);
    });
    return res;
  };
  return next();
});

let library = {
  scannedAt: null,
  nasRoot: NAS_ROOT,
  durationMs: 0,
  stats: {
    totalItems: 0,
    moviesCount: 0,
    tvShowsCount: 0,
    totalEpisodesCount: 0,
    totalNfoFiles: 0,
  },
  items: [],
};

let scanState = {
  isScanning: false,
  progress: null,
  lastError: null,
};

function enrichImageUrls(item) {
  const ver = item.imageVersion ? `&v=${encodeURIComponent(item.imageVersion)}` : '';
  const posterUrl = item.posterPath
    ? `/api/image?path=${encodeURIComponent(item.posterPath)}${ver}`
    : item.remotePoster || '';
  const fanartUrl = item.fanartPath
    ? `/api/image?path=${encodeURIComponent(item.fanartPath)}${ver}`
    : item.remoteFanart || '';
  const logoUrl = item.logoPath
    ? `/api/image?path=${encodeURIComponent(item.logoPath)}${ver}`
    : '';
  return {
    ...item,
    posterUrl,
    fanartUrl,
    logoUrl,
  };
}

function recomputeShowVideoTimestamp(show) {
  let maxTs = 0;
  for (const ep of show.episodes || []) {
    if (!ep.videoPath) continue;
    const ts = ep.fileTimestampMs || 0;
    if (ts > maxTs) maxTs = ts;
  }
  show.fileTimestampMs = maxTs;
  show.fileDate = maxTs > 0 ? new Date(maxTs).toISOString() : '';
}

async function ensureFileTimestamps(items, forceRefresh = false) {
  const targetItems = forceRefresh
    ? items
    : items.filter((item) => !item.fileTimestampMs);
  if (targetItems.length === 0) return false;

  console.log(`[Cache] Aggiornamento datetime dei file video per ${targetItems.length} elementi...`);
  let updatedAny = false;
  const CONCURRENCY = 25;
  for (let i = 0; i < targetItems.length; i += CONCURRENCY) {
    const batch = targetItems.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (item) => {
        if (item.type === 'movie') {
          const seen = new Set();
          const candidates = [];
          for (const raw of [...(item.videoPaths || []), ...(item.videoPath ? [item.videoPath] : [])]) {
            if (!raw) continue;
            const p = toRuntimeNasPath(raw);
            if (!VIDEO_EXTENSIONS.has(path.extname(p).toLowerCase())) continue;
            const key = path.resolve(p).toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              candidates.push(p);
            }
          }

          let maxTs = 0;
          for (const p of candidates) {
            try {
              const st = await fs.stat(p);
              const ts = Math.round(st.mtimeMs || st.birthtimeMs || 0);
              if (ts > maxTs) maxTs = ts;
            } catch {
              // ignore
            }
          }

          const newDate = maxTs > 0 ? new Date(maxTs).toISOString() : '';
          if (item.fileTimestampMs !== maxTs || item.fileDate !== newDate) {
            item.fileTimestampMs = maxTs;
            item.fileDate = newDate;
            updatedAny = true;
          }
        } else if (item.type === 'tvshow') {
          let maxTs = 0;
          const episodes = Array.isArray(item.episodes) ? item.episodes : [];
          for (const ep of episodes) {
            if (!ep.videoPath) {
              if (ep.fileTimestampMs || ep.fileDate) {
                ep.fileTimestampMs = 0;
                ep.fileDate = '';
                updatedAny = true;
              }
              continue;
            }
            const p = toRuntimeNasPath(ep.videoPath);
            if (!VIDEO_EXTENSIONS.has(path.extname(p).toLowerCase())) {
              if (ep.fileTimestampMs || ep.fileDate) {
                ep.fileTimestampMs = 0;
                ep.fileDate = '';
                updatedAny = true;
              }
              continue;
            }
            let ts = 0;
            try {
              const st = await fs.stat(p);
              ts = Math.round(st.mtimeMs || st.birthtimeMs || 0);
            } catch {
              // ignore
            }
            const epDate = ts > 0 ? new Date(ts).toISOString() : '';
            if (ep.fileTimestampMs !== ts || ep.fileDate !== epDate) {
              ep.fileTimestampMs = ts;
              ep.fileDate = epDate;
              updatedAny = true;
            }
            if (ts > maxTs) maxTs = ts;
          }

          if (maxTs === 0 && episodes.length === 0 && item.folderPath) {
            const runtimeFolder = toRuntimeNasPath(item.folderPath);
            if (path.resolve(runtimeFolder).toLowerCase() !== path.resolve(NAS_ROOT).toLowerCase()) {
              const folderVideos = await collectVideoFilesInFolder(runtimeFolder, false, 3);
              for (const fv of folderVideos) {
                try {
                  const st = await fs.stat(fv.fullPath);
                  const ts = Math.round(st.mtimeMs || st.birthtimeMs || 0);
                  if (ts > maxTs) maxTs = ts;
                } catch {
                  // ignore
                }
              }
            }
          }

          const newDate = maxTs > 0 ? new Date(maxTs).toISOString() : '';
          if (item.fileTimestampMs !== maxTs || item.fileDate !== newDate) {
            item.fileTimestampMs = maxTs;
            item.fileDate = newDate;
            updatedAny = true;
          }
        }
      })
    );
  }
  console.log(`[Cache] Datetime dei file video aggiornati con successo.`);
  return forceRefresh || updatedAny;
}

async function loadCache() {
  try {
    const raw = await fs.readFile(CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.items)) {
      library = parsed;
      console.log(
        `[Cache] Caricati ${library.items.length} elementi dalla cache (${library.scannedAt}).`
      );
      const needsVideoTimestampMigration = library.timestampSource !== 'video';
      ensureFileTimestamps(library.items, needsVideoTimestampMigration)
        .then((updated) => {
          if (updated || needsVideoTimestampMigration) {
            library.timestampSource = 'video';
            saveCache(library);
          }
        })
        .catch(() => {});
      return true;
    }
  } catch {
    // Cache non presente
  }
  return false;
}

async function saveCache(data) {
  try {
    await fs.mkdir(path.dirname(CACHE_FILE), { recursive: true });
    await fs.writeFile(CACHE_FILE, JSON.stringify(data), 'utf8');
  } catch (err) {
    console.error('[Cache] Errore salvataggio cache:', err.message);
  }
}

async function triggerScan() {
  if (scanState.isScanning) return;
  scanState.isScanning = true;
  scanState.lastError = null;
  scanState.progress = {
    phase: 'starting',
    message: `Connessione a ${NAS_ROOT}...`,
  };

  try {
    const result = await scanNasDirectory(NAS_ROOT, (prog) => {
      scanState.progress = prog;
    });
    library = result;
    await saveCache(result);
  } catch (err) {
    console.error('[Scanner] Errore durante la scansione:', err);
    scanState.lastError = err.message || 'Errore durante la scansione del NAS';
  } finally {
    scanState.isScanning = false;
  }
}

// Stato del server e della scansione
app.get('/api/status', (_req, res) => {
  res.json({
    isScanning: scanState.isScanning,
    progress: scanState.progress,
    lastError: scanState.lastError,
    scannedAt: library.scannedAt,
    nasRoot: library.nasRoot,
    durationMs: library.durationMs,
    stats: library.stats,
  });
});

// Avvia una nuova scansione del NAS
app.post('/api/scan', (_req, res) => {
  if (scanState.isScanning) {
    return res.status(409).json({
      message: 'Scansione già in corso',
      progress: scanState.progress,
    });
  }
  triggerScan();
  res.json({
    message: 'Scansione avviata',
    progress: scanState.progress,
  });
});

// Unifica le Serie TV e le miniserie/film multi-parte divisi su più card ("Fix series")
app.post('/api/fix-series', async (_req, res) => {
  try {
    const { library: fixedLibrary, report } = await fixSeriesInLibrary(library);
    library = fixedLibrary;
    await saveCache(library);
    const parts = [];
    if (report.totalMergedCards > 0) {
      parts.push(`Unificate ${report.totalMergedCards} card duplicate`);
    }
    if (report.removedMovieConflictsCount > 0) {
      parts.push(`rimossi ${report.removedMovieConflictsCount} conflitti/movie.nfo nelle serie`);
    }
    res.json({
      message:
        parts.length > 0
          ? `${parts.join(' e ')} (${report.mergedTitles.length} titoli consolidati).`
          : 'Tutte le serie risultano già correttamente unificate.',
      report,
      stats: library.stats,
    });
  } catch (err) {
    console.error('[FixSeries] Errore:', err);
    res.status(500).json({ error: err.message || 'Errore durante Fix Series' });
  }
});

// Restituisce i filtri disponibili (generi, registi/autori, attori, studi, anni)
app.get('/api/facets', (_req, res) => {
  const genreCounts = new Map();
  const directorCounts = new Map();
  const writerCounts = new Map();
  const actorCounts = new Map();
  const studioCounts = new Map();
  const yearSet = new Set();

  let moviesCount = 0;
  let tvShowsCount = 0;

  for (const item of library.items) {
    if (item.type === 'movie') moviesCount++;
    else if (item.type === 'tvshow') tvShowsCount++;

    if (item.year) yearSet.add(item.year);

    for (const g of item.genres || []) {
      genreCounts.set(g, (genreCounts.get(g) || 0) + 1);
    }
    for (const d of item.directors || []) {
      directorCounts.set(d, (directorCounts.get(d) || 0) + 1);
    }
    for (const w of item.writers || []) {
      writerCounts.set(w, (writerCounts.get(w) || 0) + 1);
    }
    for (const s of item.studios || []) {
      studioCounts.set(s, (studioCounts.get(s) || 0) + 1);
    }
    for (const a of (item.actors || []).slice(0, 15)) {
      if (a?.name) {
        actorCounts.set(a.name, (actorCounts.get(a.name) || 0) + 1);
      }
    }
  }

  const mapToSortedArray = (map, limit = 200) =>
    Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'it'))
      .slice(0, limit);

  res.json({
    types: {
      all: library.items.length,
      movie: moviesCount,
      tvshow: tvShowsCount,
    },
    genres: mapToSortedArray(genreCounts, 100),
    directors: mapToSortedArray(directorCounts, 300),
    writers: mapToSortedArray(writerCounts, 200),
    actors: mapToSortedArray(actorCounts, 300),
    studios: mapToSortedArray(studioCounts, 150),
    years: Array.from(yearSet).sort((a, b) => b - a),
  });
});

// Ricerca e filtro di film e serie TV
app.get('/api/media', (req, res) => {
  const {
    q = '',
    type = 'all',
    genre = '',
    director = '',
    actor = '',
    studio = '',
    year = '',
    minRating = '',
    favorites = '',
    sort = 'title_asc',
  } = req.query;

  const queryLower = String(q).trim().toLowerCase();
  const genreLower = String(genre).trim().toLowerCase();
  const directorLower = String(director).trim().toLowerCase();
  const actorLower = String(actor).trim().toLowerCase();
  const studioLower = String(studio).trim().toLowerCase();
  const yearNum = year ? parseInt(String(year), 10) : null;
  const minRatingNum = minRating ? parseFloat(String(minRating)) : null;
  const onlyFavorites = String(favorites).toLowerCase() === 'true';
  const favoriteLookup = buildFavoriteLookup(favoritesStore);

  let filtered = library.items.filter((item) => {
    if (type !== 'all' && item.type !== type) return false;
    if (onlyFavorites && !favoriteLookup.has(normalizeFavoriteKey(item.id))) return false;

    if (genreLower) {
      const hasGenre = (item.genres || []).some((g) => g.toLowerCase() === genreLower);
      if (!hasGenre) return false;
    }

    if (directorLower) {
      const hasDirector =
        (item.directors || []).some((d) => d.toLowerCase().includes(directorLower)) ||
        (item.writers || []).some((w) => w.toLowerCase().includes(directorLower));
      if (!hasDirector) return false;
    }

    if (actorLower) {
      const hasActor = (item.actors || []).some((a) =>
        a.name.toLowerCase().includes(actorLower)
      );
      if (!hasActor) return false;
    }

    if (studioLower) {
      const hasStudio = (item.studios || []).some((s) =>
        s.toLowerCase().includes(studioLower)
      );
      if (!hasStudio) return false;
    }

    if (yearNum && item.year !== yearNum) return false;

    if (minRatingNum && (!item.rating || item.rating < minRatingNum)) return false;

    if (queryLower) {
      const inTitle = item.title?.toLowerCase().includes(queryLower);
      const inOrigTitle = item.originalTitle?.toLowerCase().includes(queryLower);
      const inOverview = item.overview?.toLowerCase().includes(queryLower);
      const inTagline = item.tagline?.toLowerCase().includes(queryLower);
      const inDirectors = (item.directors || []).some((d) =>
        d.toLowerCase().includes(queryLower)
      );
      const inWriters = (item.writers || []).some((w) =>
        w.toLowerCase().includes(queryLower)
      );
      const inActors = (item.actors || []).some(
        (a) =>
          a.name.toLowerCase().includes(queryLower) ||
          (a.role && a.role.toLowerCase().includes(queryLower))
      );
      const inGenres = (item.genres || []).some((g) =>
        g.toLowerCase().includes(queryLower)
      );
      const inStudios = (item.studios || []).some((s) =>
        s.toLowerCase().includes(queryLower)
      );
      const inTags = (item.tags || []).some((t) =>
        t.toLowerCase().includes(queryLower)
      );
      const inYear = item.year && String(item.year) === queryLower;
      const inFolder = item.folderPath?.toLowerCase().includes(queryLower);

      if (
        !inTitle &&
        !inOrigTitle &&
        !inOverview &&
        !inTagline &&
        !inDirectors &&
        !inWriters &&
        !inActors &&
        !inGenres &&
        !inStudios &&
        !inTags &&
        !inYear &&
        !inFolder
      ) {
        return false;
      }
    }

    return true;
  });

  // Ordinamento
  filtered.sort((a, b) => {
    switch (sort) {
      case 'added_desc':
        return (
          (b.fileTimestampMs || 0) - (a.fileTimestampMs || 0) ||
          a.title.localeCompare(b.title, 'it')
        );
      case 'added_asc':
        return (
          (a.fileTimestampMs || Number.MAX_SAFE_INTEGER) -
            (b.fileTimestampMs || Number.MAX_SAFE_INTEGER) ||
          a.title.localeCompare(b.title, 'it')
        );
      case 'title_desc':
        return b.title.localeCompare(a.title, 'it', { sensitivity: 'base' });
      case 'year_desc':
        return (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title, 'it');
      case 'year_asc':
        return (a.year || 9999) - (b.year || 9999) || a.title.localeCompare(b.title, 'it');
      case 'rating_desc':
        return (b.rating || 0) - (a.rating || 0) || a.title.localeCompare(b.title, 'it');
      case 'rating_asc':
        return (a.rating || 99) - (b.rating || 99) || a.title.localeCompare(b.title, 'it');
      case 'runtime_desc':
        return (b.runtime || 0) - (a.runtime || 0) || a.title.localeCompare(b.title, 'it');
      case 'title_asc':
      default:
        return a.title.localeCompare(b.title, 'it', { sensitivity: 'base' });
    }
  });

  const { watchedKeys, inProgressByKey } = buildWatchedLookup(watchProgress);

  const isVideoPathWatched = (vp) => {
    if (!vp) return false;
    return (
      watchedKeys.has(normalizeProgressKey(vp)) ||
      watchedKeys.has(normalizeProgressKey(toRuntimeNasPath(vp)))
    );
  };

  const getVideoProgress = (vp) => {
    if (!vp) return null;
    return (
      inProgressByKey.get(normalizeProgressKey(vp)) ||
      inProgressByKey.get(normalizeProgressKey(toRuntimeNasPath(vp))) ||
      null
    );
  };

  const lightItems = filtered.map((item) => {
    const enriched = enrichImageUrls(item);
    // Riduzione payload per la lista principale (gli episodi completi sono in /api/media/:id)
    const { episodes, ...rest } = enriched;
    let watched = false;
    let watchedEpisodesCount = 0;
    let progress = null;

    if (item.type === 'movie') {
      const paths = [
        ...(item.videoPaths || []),
        ...(item.videoPath ? [item.videoPath] : []),
      ];
      watched =
        watchedKeys.has(makeItemWatchedKey(item.id)) ||
        paths.some((vp) => isVideoPathWatched(vp));
      for (const vp of paths) {
        const p = getVideoProgress(vp);
        if (p) {
          progress = p;
          break;
        }
      }
    } else if (item.type === 'tvshow') {
      const eps = Array.isArray(item.episodes) ? item.episodes : [];
      for (const ep of eps) {
        if (ep.videoPath && isVideoPathWatched(ep.videoPath)) {
          watchedEpisodesCount++;
        }
      }
      watched = eps.length > 0 && watchedEpisodesCount >= eps.length;
    }

    const favEntry = favoriteLookup.get(normalizeFavoriteKey(item.id)) || null;

    return {
      ...rest,
      actors: (rest.actors || []).slice(0, 6),
      watched,
      watchedEpisodesCount,
      progress,
      favorite: Boolean(favEntry),
      favoriteAddedAt: favEntry?.addedAt || '',
    };
  });

  res.json({
    total: lightItems.length,
    items: lightItems,
  });
});

async function collectVideoFilesInFolder(rootFolder, isRootNasDir = false, maxDepth = 6) {
  const results = [];
  if (isRootNasDir || !rootFolder) return results;

  const runtimeRootFolder = toRuntimeNasPath(rootFolder);

  async function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name.toLowerCase()) && !entry.name.startsWith('.')) {
          await walk(fullPath, depth + 1);
        }
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        if (lower.startsWith('.')) continue;
        const ext = path.extname(lower);
        if (VIDEO_EXTENSIONS.has(ext) && !isSampleVideoFileName(entry.name)) {
          let sizeBytes = null;
          try {
            const st = await fs.stat(fullPath);
            sizeBytes = st.size;
          } catch {
            // ignore stat error
          }
          results.push({
            name: entry.name,
            fullPath,
            folderPath: dir,
            format: ext.slice(1).toUpperCase(),
            sizeBytes,
          });
        }
      }
    }
  }

  await walk(runtimeRootFolder, 0);
  results.sort((a, b) => a.fullPath.localeCompare(b.fullPath, 'it', { numeric: true }));
  return results;
}

// Dettaglio singolo film o serie TV (inclusi episodi, file video e cast completo)
app.get('/api/media/:id', async (req, res) => {
  const item = library.items.find((x) => x.id === req.params.id);
  if (!item) {
    return res.status(404).json({ error: 'Elemento non trovato' });
  }

  const enriched = enrichImageUrls(item);
  const runtimeFolderPath = toRuntimeNasPath(item.folderPath || '');
  const isRootNasDir =
    path.resolve(runtimeFolderPath || '') === path.resolve(NAS_ROOT);

  let videoFiles = [];
  if (item.type === 'movie') {
    const candidateMoviePaths = Array.from(
      new Set([
        ...(item.videoPaths || []),
        ...(item.videoPath ? [item.videoPath] : []),
      ])
    );
    for (const vp of candidateMoviePaths) {
      const runtimeVp = toRuntimeNasPath(vp);
      let sizeBytes = null;
      try {
        const st = await fs.stat(runtimeVp);
        sizeBytes = st.size;
      } catch {
        // ignore
      }
      videoFiles.push({
        name: path.basename(runtimeVp),
        fullPath: runtimeVp,
        folderPath: path.dirname(runtimeVp),
        format: path.extname(runtimeVp).slice(1).toUpperCase(),
        sizeBytes,
      });
    }
    // Se il film è in una sua sottocartella dedicata, controlla anche eventuali altri file video (es. CD1/CD2 o più versioni)
    if (!isRootNasDir && runtimeFolderPath) {
      const folderVideos = await collectVideoFilesInFolder(runtimeFolderPath, false, 3);
      for (const fv of folderVideos) {
        if (!videoFiles.some((v) => v.fullPath.toLowerCase() === fv.fullPath.toLowerCase())) {
          videoFiles.push(fv);
        }
      }
      if (!enriched.videoPath && videoFiles.length > 0) {
        enriched.videoPath = videoFiles[0].fullPath;
        enriched.videoFileName = videoFiles[0].name;
        enriched.videoFormat = videoFiles[0].format;
      }
    }
  } else if (item.type === 'tvshow') {
    // Raccogli tutti i file video da tutte le cartelle associate alla serie e dagli episodi
    const candidateFolders = Array.from(
      new Set([
        ...(item.folderPaths || []).map(toRuntimeNasPath),
        ...(runtimeFolderPath ? [runtimeFolderPath] : []),
      ].filter(Boolean))
    );

    const seenVideoPaths = new Set();
    const folderVideos = [];

    for (const folder of candidateFolders) {
      const isRoot = path.resolve(folder) === path.resolve(NAS_ROOT);
      if (isRoot) continue;
      const vids = await collectVideoFilesInFolder(folder, false, 6);
      for (const v of vids) {
        const key = v.fullPath.toLowerCase();
        if (!seenVideoPaths.has(key)) {
          seenVideoPaths.add(key);
          folderVideos.push(v);
        }
      }
    }

    // Includi anche eventuali episodi i cui file si trovano nella root del NAS
    for (const ep of enriched.episodes || []) {
      if (ep.videoPath) {
        const runtimeEpVideo = toRuntimeNasPath(ep.videoPath);
        if (!seenVideoPaths.has(runtimeEpVideo.toLowerCase())) {
          let sizeBytes = null;
          try {
            const st = await fs.stat(runtimeEpVideo);
            sizeBytes = st.size;
          } catch {
            // ignore
          }
          seenVideoPaths.add(runtimeEpVideo.toLowerCase());
          folderVideos.push({
            name: ep.videoFileName || path.basename(runtimeEpVideo),
            fullPath: runtimeEpVideo,
            folderPath: path.dirname(runtimeEpVideo),
            format: path.extname(runtimeEpVideo).slice(1).toUpperCase(),
            sizeBytes,
          });
        }
      }
    }

    const sizeByPath = new Map(
      folderVideos.map((v) => [v.fullPath.toLowerCase(), v.sizeBytes])
    );

    const { watchedKeys, inProgressByKey } = buildWatchedLookup(watchProgress);
    const isEpWatched = (vp) =>
      Boolean(
        vp &&
          (watchedKeys.has(normalizeProgressKey(vp)) ||
            watchedKeys.has(normalizeProgressKey(toRuntimeNasPath(vp))))
      );
    const getEpProg = (vp) =>
      vp
        ? inProgressByKey.get(normalizeProgressKey(vp)) ||
          inProgressByKey.get(normalizeProgressKey(toRuntimeNasPath(vp))) ||
          null
        : null;

    if (Array.isArray(enriched.episodes)) {
      enriched.episodes = enriched.episodes.map((ep) => ({
        ...ep,
        sizeBytes: ep.videoPath
          ? sizeByPath.get(toRuntimeNasPath(ep.videoPath).toLowerCase()) ?? null
          : null,
        watched: isEpWatched(ep.videoPath),
        progress: getEpProg(ep.videoPath),
      }));
    }

    videoFiles = folderVideos;
  }

  const { watchedKeys: detailWatchedKeys, inProgressByKey: detailProgressMap } =
    buildWatchedLookup(watchProgress);
  const checkWatchedPath = (vp) =>
    Boolean(
      vp &&
        (detailWatchedKeys.has(normalizeProgressKey(vp)) ||
          detailWatchedKeys.has(normalizeProgressKey(toRuntimeNasPath(vp))))
    );
  const findProgressPath = (vp) =>
    vp
      ? detailProgressMap.get(normalizeProgressKey(vp)) ||
        detailProgressMap.get(normalizeProgressKey(toRuntimeNasPath(vp))) ||
        null
      : null;

  let watched = false;
  let watchedEpisodesCount = 0;
  let progress = null;
  if (item.type === 'movie') {
    const allMoviePaths = [
      ...videoFiles.map((v) => v.fullPath),
      ...(item.videoPaths || []),
      ...(item.videoPath ? [item.videoPath] : []),
    ];
    watched =
      detailWatchedKeys.has(makeItemWatchedKey(item.id)) ||
      allMoviePaths.some((vp) => checkWatchedPath(vp));
    for (const vp of allMoviePaths) {
      const p = findProgressPath(vp);
      if (p) {
        progress = p;
        break;
      }
    }
  } else if (item.type === 'tvshow') {
    const eps = Array.isArray(enriched.episodes) ? enriched.episodes : [];
    watchedEpisodesCount = eps.filter((e) => e.watched).length;
    watched = eps.length > 0 && watchedEpisodesCount >= eps.length;
  }

  const videoFolders = Array.from(
    new Set([
      ...(item.folderPaths || []),
      ...(videoFiles.map((v) => v.folderPath).filter(Boolean)),
      ...(item.folderPath ? [item.folderPath] : []),
    ])
  );

  const favEntry = buildFavoriteLookup(favoritesStore).get(normalizeFavoriteKey(item.id)) || null;

  res.json({
    ...enriched,
    watched,
    watchedEpisodesCount,
    progress,
    favorite: Boolean(favEntry),
    favoriteAddedAt: favEntry?.addedAt || '',
    videoFiles,
    videoFolders,
  });
});

function isSafeNasPath(targetPath) {
  if (!targetPath || typeof targetPath !== 'string') return false;
  const runtimeTarget = toRuntimeNasPath(targetPath);
  const normTarget = path.resolve(runtimeTarget).toLowerCase();
  const normRoot = path.resolve(NAS_ROOT).toLowerCase();
  return normTarget.startsWith(normRoot + path.sep) && normTarget !== normRoot;
}

function extractFileStem(filePath) {
  const base = path.basename(filePath);
  const lower = base.toLowerCase();
  if (lower.endsWith('.archos.nfo')) return base.slice(0, -'.archos.nfo'.length);
  if (lower.endsWith('.nfo')) return base.slice(0, -'.nfo'.length);
  const ext = path.extname(base);
  return ext ? base.slice(0, -ext.length) : base;
}

async function deleteFileIfSafe(filePath, deletedList) {
  if (!filePath) return;
  const runtimePath = toRuntimeNasPath(filePath);
  if (!isSafeNasPath(runtimePath)) return;
  try {
    await fs.unlink(runtimePath);
    deletedList.push(runtimePath);
  } catch {
    // file già rimosso o non accessibile
  }
}

const COMPANION_SUBTITLE_RE =
  /^(?:\.[a-z]{2,3}(?:-[a-z]{2})?)?(?:\.forced)?\.(?:srt|sub|idx|ass|ssa|vtt)$/i;
const COMPANION_EXACT_EXTS = new Set([
  '.nfo',
  '.archos.nfo',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.archos.jpg',
]);

async function deleteCompanionFiles(dirPath, stem, deletedList) {
  if (!dirPath || !stem) return;
  const runtimeDir = toRuntimeNasPath(dirPath);
  if (!isSafeNasPath(path.join(runtimeDir, 'dummy'))) return;
  const stemLower = stem.toLowerCase();
  try {
    const entries = await fs.readdir(runtimeDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const nameLower = entry.name.toLowerCase();
      if (!nameLower.startsWith(stemLower)) continue;
      const suffix = nameLower.slice(stemLower.length);
      const isArtwork =
        suffix.startsWith('-poster') ||
        suffix.startsWith('-fanart') ||
        suffix.startsWith('-backdrop') ||
        suffix.startsWith('-landscape') ||
        suffix.startsWith('-logo') ||
        suffix.startsWith('-thumb');
      const isExactCompanion = COMPANION_EXACT_EXTS.has(suffix);
      const isSubtitle = COMPANION_SUBTITLE_RE.test(suffix);

      if (isArtwork || isExactCompanion || isSubtitle) {
        const full = path.join(runtimeDir, entry.name);
        await deleteFileIfSafe(full, deletedList);
      }
    }
  } catch {
    // ignore
  }
}

async function removeDirIfNoVideosRemain(dirPath, deletedList) {
  if (!dirPath) return;
  const runtimeDir = toRuntimeNasPath(dirPath);
  if (!isSafeNasPath(runtimeDir)) return;
  // Non rimuovere mai cartelle di primo livello condivise come CD o Scifi
  const rel = path.relative(NAS_ROOT, runtimeDir);
  const parts = rel.split(path.sep).filter(Boolean);
  if (parts.length === 1 && ['cd', 'scifi'].includes(parts[0].toLowerCase())) {
    return;
  }
  if (parts.length === 2 && parts[0].toLowerCase() === 'cd') {
    return;
  }

  const remainingVideos = await collectVideoFilesInFolder(runtimeDir, false, 6);
  if (remainingVideos.length === 0) {
    try {
      await fs.rm(runtimeDir, { recursive: true, force: true });
      deletedList.push(runtimeDir);
    } catch {
      // ignore
    }
  }
}

function updateLibraryStats() {
  const moviesCount = library.items.filter((x) => x.type === 'movie').length;
  const tvShows = library.items.filter((x) => x.type === 'tvshow');
  const tvShowsCount = tvShows.length;
  const totalEpisodesCount = tvShows.reduce(
    (acc, s) => acc + (s.episodes?.length || 0),
    0
  );
  library.stats = {
    ...library.stats,
    totalItems: library.items.length,
    moviesCount,
    tvShowsCount,
    totalEpisodesCount,
  };
}

// Elimina un film (o un'intera serie TV) dal database e opzionalmente dal NAS
app.delete('/api/media/:id', async (req, res) => {
  const idx = library.items.findIndex((x) => x.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Elemento non trovato' });
  }

  const item = library.items[idx];
  const deleteFiles = req.query.deleteFiles !== 'false';
  const deletedFiles = [];

  if (deleteFiles) {
    if (item.type === 'movie') {
      const stem = item.videoPath
        ? extractFileStem(item.videoPath)
        : item.nfoPath
          ? extractFileStem(item.nfoPath)
          : '';
      const dirPath = item.videoPath
        ? path.dirname(item.videoPath)
        : item.nfoPath
          ? path.dirname(item.nfoPath)
          : item.folderPath;

      await deleteFileIfSafe(item.videoPath, deletedFiles);
      await deleteFileIfSafe(item.nfoPath, deletedFiles);
      if (stem && dirPath) {
        await deleteCompanionFiles(dirPath, stem, deletedFiles);
      }

      const isRootNasDir =
        path.resolve(item.folderPath || '') === path.resolve(NAS_ROOT);
      if (!isRootNasDir && item.folderPath) {
        // Verifica se nella cartella ci sono altri film nel database
        const otherItemsInSameFolder = library.items.some(
          (other) =>
            other.id !== item.id &&
            other.folderPath &&
            other.folderPath.toLowerCase() === item.folderPath.toLowerCase()
        );
        if (!otherItemsInSameFolder) {
          await removeDirIfNoVideosRemain(item.folderPath, deletedFiles);
        }
      }
    } else if (item.type === 'tvshow') {
      for (const ep of item.episodes || []) {
        const epDir = ep.videoPath
          ? path.dirname(ep.videoPath)
          : ep.nfoPath
            ? path.dirname(ep.nfoPath)
            : '';
        const epStem = ep.videoPath
          ? extractFileStem(ep.videoPath)
          : ep.nfoPath
            ? extractFileStem(ep.nfoPath)
            : '';
        await deleteFileIfSafe(ep.videoPath, deletedFiles);
        await deleteFileIfSafe(ep.nfoPath, deletedFiles);
        if (epDir && epStem) {
          await deleteCompanionFiles(epDir, epStem, deletedFiles);
        }
      }
      await deleteFileIfSafe(item.nfoPath, deletedFiles);
      await deleteFileIfSafe(item.posterPath, deletedFiles);
      await deleteFileIfSafe(item.fanartPath, deletedFiles);

      const candidateFolders = Array.from(
        new Set([
          ...(item.folderPaths || []),
          ...(item.folderPath ? [item.folderPath] : []),
        ])
      );
      for (const folder of candidateFolders) {
        if (path.resolve(folder) !== path.resolve(NAS_ROOT)) {
          await removeDirIfNoVideosRemain(folder, deletedFiles);
        }
      }
    }
  }

  library.items.splice(idx, 1);
  updateLibraryStats();
  await saveCache(library);

  res.json({
    message: `"${item.title}" è stato eliminato.`,
    deletedFiles,
    stats: library.stats,
  });
});

// Elimina un singolo episodio di una serie TV (dal database e opzionalmente i file fisici sul NAS)
app.delete('/api/media/:id/episodes/:episodeId', async (req, res) => {
  const show = library.items.find((x) => x.id === req.params.id && x.type === 'tvshow');
  if (!show) {
    return res.status(404).json({ error: 'Serie TV non trovata' });
  }

  const epIdx = (show.episodes || []).findIndex((e) => e.id === req.params.episodeId);
  if (epIdx === -1) {
    return res.status(404).json({ error: 'Episodio non trovato' });
  }

  const ep = show.episodes[epIdx];
  const deleteFiles = req.query.deleteFiles !== 'false';
  const deletedFiles = [];

  if (deleteFiles) {
    const epDir = ep.videoPath
      ? path.dirname(ep.videoPath)
      : ep.nfoPath
        ? path.dirname(ep.nfoPath)
        : '';
    const epStem = ep.videoPath
      ? extractFileStem(ep.videoPath)
      : ep.nfoPath
        ? extractFileStem(ep.nfoPath)
        : '';

    await deleteFileIfSafe(ep.videoPath, deletedFiles);
    await deleteFileIfSafe(ep.nfoPath, deletedFiles);
    if (epDir && epStem) {
      await deleteCompanionFiles(epDir, epStem, deletedFiles);
    }

    if (epDir && path.resolve(epDir) !== path.resolve(NAS_ROOT)) {
      await removeDirIfNoVideosRemain(epDir, deletedFiles);
    }
  }

  show.episodes.splice(epIdx, 1);
  const seasonsSet = new Set(show.episodes.map((e) => e.season).filter((s) => s > 0));
  show.seasonCount = seasonsSet.size || (show.episodes.length > 0 ? 1 : 0);
  show.episodeCount = show.episodes.length;
  recomputeShowVideoTimestamp(show);

  updateLibraryStats();
  await saveCache(library);

  res.json({
    message: `Episodio S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')} "${ep.title}" eliminato.`,
    deletedFiles,
    episodeCount: show.episodeCount,
    seasonCount: show.seasonCount,
    stats: library.stats,
  });
});

// Elimina uno specifico file video sul NAS (es. episodio senza .nfo o file multiplo)
app.delete('/api/media/:id/video-file', async (req, res) => {
  const item = library.items.find((x) => x.id === req.params.id);
  if (!item) {
    return res.status(404).json({ error: 'Elemento non trovato' });
  }

  const videoPath = req.query.path ? String(req.query.path) : '';
  if (!videoPath || !isSafeNasPath(videoPath)) {
    return res.status(400).json({ error: 'Percorso file video non valido' });
  }

  const deletedFiles = [];
  const dirPath = path.dirname(videoPath);
  const stem = extractFileStem(videoPath);

  await deleteFileIfSafe(videoPath, deletedFiles);
  if (dirPath && stem) {
    await deleteCompanionFiles(dirPath, stem, deletedFiles);
  }

  // Se corrispondeva a un episodio della serie, rimuovilo anche da show.episodes
  if (item.type === 'tvshow' && Array.isArray(item.episodes)) {
    const epIdx = item.episodes.findIndex(
      (e) => e.videoPath && e.videoPath.toLowerCase() === videoPath.toLowerCase()
    );
    if (epIdx !== -1) {
      item.episodes.splice(epIdx, 1);
      const seasonsSet = new Set(item.episodes.map((e) => e.season).filter((s) => s > 0));
      item.seasonCount = seasonsSet.size || (item.episodes.length > 0 ? 1 : 0);
      item.episodeCount = item.episodes.length;
      recomputeShowVideoTimestamp(item);
    }
  }

  updateLibraryStats();
  await saveCache(library);

  res.json({
    message: `File video eliminato: ${path.basename(videoPath)}`,
    deletedFiles,
    stats: library.stats,
  });
});

// Rinomina un file video sul NAS e i suoi file companion (.archos.nfo, .nfo, artwork, sottotitoli)
app.post('/api/media/rename-file', async (req, res) => {
  try {
    const { videoPath = '', newName = '' } = req.body || {};
    const resolvedOldPath = toRuntimeNasPath(videoPath);
    if (!resolvedOldPath || !isSafeNasPath(resolvedOldPath)) {
      return res.status(400).json({ error: 'Percorso file video non valido' });
    }
    const ext = path.extname(resolvedOldPath).toLowerCase();
    if (!VIDEO_EXTENSIONS.has(ext)) {
      return res.status(400).json({ error: 'Formato file video non supportato' });
    }

    const result = await renameMediaFileWithCompanions(resolvedOldPath, newName);

    if (result.renamed) {
      const pathMap = new Map();
      pathMap.set(path.resolve(result.oldVideoPath).toLowerCase(), result.newVideoPath);
      for (const comp of result.renamedCompanions) {
        pathMap.set(path.resolve(comp.oldPath).toLowerCase(), comp.newPath);
      }

      const remap = (p) => {
        if (!p) return p;
        const key = path.resolve(toRuntimeNasPath(p)).toLowerCase();
        return pathMap.get(key) || p;
      };

      const nowMs = Date.now();
      for (const item of library.items) {
        if (item.type === 'movie') {
          const nextVideo = remap(item.videoPath);
          if (nextVideo !== item.videoPath) {
            item.videoPath = nextVideo;
            item.videoFileName = path.basename(nextVideo);
          }
          if (Array.isArray(item.videoPaths)) {
            item.videoPaths = item.videoPaths.map(remap);
          }
          item.nfoPath = remap(item.nfoPath);
          const nextPoster = remap(item.posterPath);
          const nextFanart = remap(item.fanartPath);
          const nextLogo = remap(item.logoPath);
          if (
            nextPoster !== item.posterPath ||
            nextFanart !== item.fanartPath ||
            nextLogo !== item.logoPath
          ) {
            item.posterPath = nextPoster;
            item.fanartPath = nextFanart;
            item.logoPath = nextLogo;
            item.imageVersion = nowMs;
          }
        } else if (item.type === 'tvshow' && Array.isArray(item.episodes)) {
          for (const ep of item.episodes) {
            const nextEpVideo = remap(ep.videoPath);
            if (nextEpVideo !== ep.videoPath) {
              ep.videoPath = nextEpVideo;
              ep.videoFileName = path.basename(nextEpVideo);
            }
            ep.nfoPath = remap(ep.nfoPath);
          }
        }
      }

      // Migra eventuale avanzamento di visione ("Continua a guardare") al nuovo percorso
      const oldProgressKey = normalizeProgressKey(result.oldVideoPath);
      const rawProgressKey = normalizeProgressKey(videoPath);
      const existingProgress = watchProgress[oldProgressKey] || watchProgress[rawProgressKey];
      if (existingProgress) {
        delete watchProgress[oldProgressKey];
        delete watchProgress[rawProgressKey];
        const newProgressKey = normalizeProgressKey(result.newVideoPath);
        watchProgress[newProgressKey] = {
          ...existingProgress,
          key: newProgressKey,
          videoPath: result.newVideoPath,
        };
        await saveProgress(PROGRESS_FILE, watchProgress);
      }

      await saveCache(library);
    }

    return res.json({
      message: result.renamed
        ? `File rinominato in "${result.newFileName}" (${result.renamedCompanions.length} file associati aggiornati).`
        : 'Il nome del file è rimasto invariato.',
      ...result,
      stats: library.stats,
    });
  } catch (err) {
    console.error('[RenameFile] Errore:', err);
    const status = err.statusCode || 400;
    return res.status(status).json({ error: err.message || 'Errore durante la rinomina del file' });
  }
});

// Scansiona i file video non ancora associati a un file .archos.nfo valido
app.get('/api/unmatched', async (_req, res) => {
  try {
    const creds = getTmdbCredentials();
    const unmatched = await scanUnmatchedVideos(NAS_ROOT, library.items);
    const missingNfoCount = unmatched.filter((x) => x.status === 'missing_nfo').length;
    const missingArchosCount = unmatched.filter((x) => x.status === 'missing_archos').length;
    const incompleteCount = unmatched.filter((x) => x.status === 'incomplete_nfo').length;

    res.json({
      tmdbConfigured: creds.configured,
      hasApiKey: Boolean(creds.apiKey),
      hasReadAccessToken: Boolean(creds.readAccessToken),
      total: unmatched.length,
      missingNfoCount,
      missingArchosCount,
      incompleteCount,
      items: unmatched,
    });
  } catch (err) {
    console.error('[Unmatched] Errore scansione file senza NFO:', err);
    res.status(500).json({ error: err.message || 'Errore scansione file senza NFO' });
  }
});

// Ricerca su TMDb usando TMDB_API_KEY o TMDB_READ_ACCESS_TOKEN da .env
app.get('/api/tmdb/search', async (req, res) => {
  try {
    const { q = '', year = '', type = 'movie' } = req.query;
    if (!String(q).trim()) {
      return res.json({ results: [] });
    }
    const results = await searchTmdb({
      query: String(q).trim(),
      year: year ? String(year).trim() : '',
      type: String(type),
    });
    res.json({ results });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Recupera dettagli completi da TMDb per anteprima/modifica prima del salvataggio
app.get('/api/tmdb/details', async (req, res) => {
  try {
    const { tmdbId = '', type = 'movie', season = '1', episode = '1' } = req.query;
    if (!tmdbId) {
      return res.status(400).json({ error: 'Parametro tmdbId mancante' });
    }
    const details = await fetchTmdbFullDetails({
      tmdbId: String(tmdbId),
      type: String(type),
      season: parseSeasonNumber(season, 1),
      episode: parseInt(String(episode), 10) || 1,
    });
    res.json(details);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

async function upsertGeneratedMediaIntoLibrary({
  resolvedVideoPath,
  type,
  movieMeta,
  showMeta,
  episodeMeta,
  writeResult,
}) {
  let fileTimestampMs = 0;
  if (
    resolvedVideoPath &&
    VIDEO_EXTENSIONS.has(path.extname(resolvedVideoPath).toLowerCase())
  ) {
    try {
      const st = await fs.stat(resolvedVideoPath);
      fileTimestampMs = Math.round(st.mtimeMs || st.birthtimeMs || 0);
    } catch {
      // ignore
    }
  }
  const fileDate = fileTimestampMs > 0 ? new Date(fileTimestampMs).toISOString() : '';
  const dirPath = path.dirname(resolvedVideoPath);
  const ext = path.extname(resolvedVideoPath);
  const resolvedVideoLower = path.resolve(resolvedVideoPath).toLowerCase();

  if (type === 'movie' && movieMeta) {
    // Rimuovi eventuali episodi esistenti che puntano allo stesso file video
    for (let i = library.items.length - 1; i >= 0; i--) {
      const it = library.items[i];
      if (it.type !== 'tvshow' || !Array.isArray(it.episodes)) continue;
      const before = it.episodes.length;
      it.episodes = it.episodes.filter(
        (e) => !e.videoPath || path.resolve(toRuntimeNasPath(e.videoPath)).toLowerCase() !== resolvedVideoLower
      );
      if (it.episodes.length !== before) {
        if (it.episodes.length === 0) {
          library.items.splice(i, 1);
        } else {
          const seasonsSet = new Set(it.episodes.map((e) => e.season).filter((s) => s > 0));
          it.seasonCount = seasonsSet.size || 1;
          it.episodeCount = it.episodes.length;
        }
      }
    }

    const newMovieId = makeId(`movie::${writeResult.nfoPath}`);

    const newMovieEntry = {
      id: newMovieId,
      type: 'movie',
      title: movieMeta.title,
      originalTitle: movieMeta.originalTitle || '',
      tagline: movieMeta.tagline || '',
      overview: movieMeta.outline || movieMeta.overview || '',
      rating: movieMeta.rating ? Number(movieMeta.rating) : null,
      criticRating: null,
      year: movieMeta.year ? Number(movieMeta.year) : null,
      premiered: movieMeta.premiered || '',
      runtime: movieMeta.runtime ? Number(movieMeta.runtime) : null,
      mpaa: movieMeta.mpaa || '',
      imdbId: movieMeta.imdbId || '',
      tmdbId: movieMeta.tmdbId || '',
      directors: movieMeta.directors || [],
      writers: movieMeta.writers || [],
      genres: movieMeta.genres || [],
      studios: movieMeta.studios || [],
      countries: [],
      tags: [],
      actors: movieMeta.actors || [],
      trailers: [],
      posterPath:
        writeResult.posterPath && fsSync.existsSync(writeResult.posterPath)
          ? writeResult.posterPath
          : '',
      fanartPath:
        writeResult.fanartPath && fsSync.existsSync(writeResult.fanartPath)
          ? writeResult.fanartPath
          : '',
      logoPath: '',
      remotePoster: movieMeta.posterUrl || movieMeta.posters?.[0] || '',
      remoteFanart: movieMeta.backdropUrl || movieMeta.backdrops?.[0] || '',
      imageVersion: Date.now(),
      folderPath: dirPath,
      nfoPath: writeResult.nfoPath,
      hasArchosNfo: true,
      videoPath: resolvedVideoPath,
      videoPaths: [resolvedVideoPath],
      videoFileName: path.basename(resolvedVideoPath),
      videoFormat: ext.slice(1).toUpperCase(),
      dateAdded: fileDate,
      fileTimestampMs,
      fileDate,
    };

    const existingIdx = library.items.findIndex(
      (x) =>
        x.type === 'movie' &&
        (x.id === newMovieId ||
          (x.videoPath &&
            path.resolve(toRuntimeNasPath(x.videoPath)).toLowerCase() === resolvedVideoLower))
    );
    if (existingIdx !== -1) {
      library.items[existingIdx] = newMovieEntry;
    } else {
      library.items.push(newMovieEntry);
    }
    return newMovieEntry;
  }

  if (type === 'episode' && episodeMeta) {
    const seriesRoot = resolveSeriesRootFolder(NAS_ROOT, dirPath);
    const normRootLower = path.resolve(NAS_ROOT).toLowerCase();
    const seriesRootLower = path.resolve(seriesRoot).toLowerCase();
    const isRootDir = seriesRootLower === normRootLower;

    // Rimuovi eventuali schede Film esistenti sullo stesso file video (o nella stessa cartella serie dedicata)
    library.items = library.items.filter((x) => {
      if (x.type !== 'movie') return true;
      if (
        x.videoPath &&
        path.resolve(toRuntimeNasPath(x.videoPath)).toLowerCase() === resolvedVideoLower
      ) {
        return false;
      }
      if (
        !isRootDir &&
        x.folderPath &&
        path.resolve(toRuntimeNasPath(x.folderPath)).toLowerCase() === seriesRootLower
      ) {
        return false;
      }
      return true;
    });

    const normShowTitle = normalizeSeriesTitle(showMeta?.title || episodeMeta.showTitle || '');
    let show = library.items.find((x) => {
      if (x.type !== 'tvshow') return false;
      if (showMeta?.tmdbId && x.tmdbId && String(x.tmdbId) === String(showMeta.tmdbId)) {
        return true;
      }
      if (
        !isRootDir &&
        ((x.folderPath &&
          path.resolve(toRuntimeNasPath(x.folderPath)).toLowerCase() === seriesRootLower) ||
          (x.folderPaths || []).some(
            (f) => path.resolve(toRuntimeNasPath(f)).toLowerCase() === seriesRootLower
          ))
      ) {
        return true;
      }
      if (normShowTitle && normalizeSeriesTitle(x.title) === normShowTitle) {
        return true;
      }
      return false;
    });

    const newEp = {
      id: makeId(`ep::${writeResult.nfoPath}`),
      title: episodeMeta.title,
      season: parseSeasonNumber(episodeMeta.season, 1),
      episode: Number(episodeMeta.episode) || 1,
      overview: episodeMeta.plot || '',
      rating: episodeMeta.rating ? Number(episodeMeta.rating) : null,
      aired: episodeMeta.aired || '',
      runtime: episodeMeta.runtime ? Number(episodeMeta.runtime) : null,
      directors: episodeMeta.directors || [],
      writers: episodeMeta.writers || [],
      videoPath: resolvedVideoPath,
      videoFileName: path.basename(resolvedVideoPath),
      nfoPath: writeResult.nfoPath,
      fileTimestampMs,
      fileDate,
    };

    if (!show) {
      const showKeyForId = isRootDir ? `root::${normShowTitle || dirPath}` : seriesRoot;
      show = {
        id: makeId(`tvshow::${showKeyForId}`),
        type: 'tvshow',
        title: showMeta?.title || episodeMeta.showTitle || path.basename(seriesRoot),
        originalTitle: showMeta?.originalTitle || '',
        tagline: '',
        overview: showMeta?.plot || '',
        rating: showMeta?.rating ? Number(showMeta.rating) : null,
        criticRating: null,
        year: showMeta?.year || null,
        premiered: showMeta?.premiered || '',
        runtime: null,
        mpaa: showMeta?.mpaa || '',
        imdbId: showMeta?.imdbId || '',
        tmdbId: showMeta?.tmdbId || '',
        directors: episodeMeta.directors || [],
        writers: episodeMeta.writers || [],
        genres: showMeta?.genres || [],
        studios: showMeta?.studios || [],
        countries: [],
        tags: [],
        actors: showMeta?.actors || [],
        trailers: [],
        posterPath:
          writeResult.posterPath && fsSync.existsSync(writeResult.posterPath)
            ? writeResult.posterPath
            : '',
        fanartPath:
          writeResult.fanartPath && fsSync.existsSync(writeResult.fanartPath)
            ? writeResult.fanartPath
            : '',
        logoPath: '',
        remotePoster: showMeta?.posters?.[0] || '',
        remoteFanart: showMeta?.backdrops?.[0] || '',
        imageVersion: Date.now(),
        folderPath: seriesRoot,
        folderPaths: [seriesRoot],
        nfoPath: writeResult.showNfoPath || writeResult.nfoPath,
        hasArchosNfo: true,
        dateAdded: fileDate,
        fileTimestampMs,
        fileDate,
        episodes: [newEp],
        seasonCount: 1,
        episodeCount: 1,
      };
      library.items.push(show);
    } else {
      const existingFolders = new Set(
        (show.folderPaths || (show.folderPath ? [show.folderPath] : [])).map((f) =>
          f.toLowerCase()
        )
      );
      show.folderPaths = show.folderPaths || (show.folderPath ? [show.folderPath] : []);
      if (!isRootDir && !existingFolders.has(seriesRootLower)) {
        show.folderPaths.push(seriesRoot);
      }
      if (writeResult.posterPath && fsSync.existsSync(writeResult.posterPath)) {
        show.posterPath = writeResult.posterPath;
        show.imageVersion = Date.now();
      }
      if (writeResult.fanartPath && fsSync.existsSync(writeResult.fanartPath)) {
        show.fanartPath = writeResult.fanartPath;
        show.imageVersion = Date.now();
      }
      if (
        writeResult.showNfoPath &&
        (!show.hasArchosNfo ||
          !show.nfoPath ||
          !path.basename(show.nfoPath).toLowerCase().includes('tvshow') ||
          path.dirname(toRuntimeNasPath(show.nfoPath)).toLowerCase() !== seriesRootLower)
      ) {
        show.nfoPath = writeResult.showNfoPath;
        show.hasArchosNfo = true;
      }
      if (showMeta?.tmdbId && !show.tmdbId) show.tmdbId = showMeta.tmdbId;
      if (showMeta?.imdbId && !show.imdbId) show.imdbId = showMeta.imdbId;
      if (showMeta?.plot && !show.overview) show.overview = showMeta.plot;

      show.episodes = (show.episodes || []).filter(
        (e) =>
          e.id !== newEp.id &&
          (!e.videoPath ||
            path.resolve(toRuntimeNasPath(e.videoPath)).toLowerCase() !== resolvedVideoLower)
      );
      show.episodes.push(newEp);
      show.episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
      const seasonsSet = new Set(show.episodes.map((e) => e.season).filter((s) => s > 0));
      show.seasonCount = seasonsSet.size || 1;
      show.episodeCount = show.episodes.length;
      recomputeShowVideoTimestamp(show);
    }
    return show;
  }

  return null;
}

// Genera il file .archos.nfo e le locandine compatibili con Nova Video Player sul NAS
app.post('/api/unmatched/generate', async (req, res) => {
  try {
    const {
      videoPath,
      type = 'movie',
      tmdbId = '',
      season = 1,
      episode = 1,
      customMeta = null,
    } = req.body || {};

    const resolvedVideoPath = toRuntimeNasPath(videoPath);
    if (!resolvedVideoPath || !isSafeNasPath(resolvedVideoPath)) {
      return res.status(400).json({ error: 'Percorso file video non valido' });
    }

    let movieMeta = null;
    let showMeta = null;
    let episodeMeta = null;

    if (tmdbId) {
      const tmdbDetails = await fetchTmdbFullDetails({
        tmdbId: String(tmdbId),
        type,
        season: parseSeasonNumber(season, 1),
        episode: Number(episode) || 1,
      });
      movieMeta = tmdbDetails.movieMeta || null;
      showMeta = tmdbDetails.showMeta || null;
      episodeMeta = tmdbDetails.episodeMeta || null;
    }

    // Applica eventuali modifiche/campi personalizzati o usa customMeta per creazione manuale / conversione da .nfo standard
    const normalizedCustom = customMeta ? normalizeManualMeta(customMeta) : null;
    if (type === 'movie') {
      movieMeta = {
        ...(movieMeta || {}),
        ...(normalizedCustom || {}),
      };
      if (!movieMeta.title) {
        return res.status(400).json({ error: 'Il titolo del film è obbligatorio' });
      }
    } else if (type === 'episode') {
      episodeMeta = {
        ...(episodeMeta || {}),
        ...(normalizedCustom || {}),
        season: parseSeasonNumber(normalizedCustom?.season ?? season ?? episodeMeta?.season, 1),
        episode: Number(normalizedCustom?.episode ?? episode ?? episodeMeta?.episode ?? 1),
      };
      if (!episodeMeta.title) {
        episodeMeta.title = `Episodio ${episodeMeta.episode}`;
      }
      if (normalizedCustom?.showTitle && !episodeMeta.showTitle) {
        episodeMeta.showTitle = normalizedCustom.showTitle;
      }
      if (!showMeta && episodeMeta.showTitle) {
        showMeta = {
          title: episodeMeta.showTitle,
          originalTitle: normalizedCustom?.originalTitle || '',
          plot: episodeMeta.plot || '',
          rating: episodeMeta.rating || null,
          year: normalizedCustom?.year || null,
          premiered: normalizedCustom?.premiered || '',
          mpaa: normalizedCustom?.mpaa || '',
          tmdbId: episodeMeta.tmdbId || '',
          imdbId: episodeMeta.imdbId || '',
          genres: normalizedCustom?.genres || [],
          studios: normalizedCustom?.studios || [],
          actors: episodeMeta.actors || [],
          posters: normalizedCustom?.posters || [],
          backdrops: normalizedCustom?.backdrops || [],
        };
      }
    }

    const writeResult = await writeNovaFilesToNas({
      videoPath: resolvedVideoPath,
      type,
      movieMeta,
      showMeta,
      episodeMeta,
      nasRoot: NAS_ROOT,
    });

    await upsertGeneratedMediaIntoLibrary({
      resolvedVideoPath,
      type,
      movieMeta,
      showMeta,
      episodeMeta,
      writeResult,
    });

    updateLibraryStats();
    await saveCache(library);

    res.json({
      message: `File .archos.nfo e locandine Nova Video Player creati con successo per "${
        movieMeta?.title || episodeMeta?.title
      }".`,
      createdFiles: writeResult.createdFiles,
      stats: library.stats,
    });
  } catch (err) {
    console.error('[GenerateNova] Errore:', err);
    res.status(500).json({ error: err.message || 'Errore creazione file .archos.nfo' });
  }
});

// Genera in batch i file .archos.nfo per un intero gruppo di episodi di una Serie TV
app.post('/api/unmatched/generate-batch', async (req, res) => {
  try {
    const { tmdbId = '', type = 'episode', items = [] } = req.body || {};
    if (!tmdbId || type !== 'episode' || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Parametri batch non validi (richiesti tmdbId e items)' });
    }

    const showMeta = await fetchTmdbShowDetails(String(tmdbId));
    const createdFiles = [];
    const failedItems = [];
    let generatedCount = 0;

    // Pre-crea il file *-tvshow.archos.nfo e le locandine principali (incluse tutte le stagioni) una sola volta per ogni cartella radice della serie
    const showDirSeasons = new Map(); // dirKey -> { targetShowDir, seasons: Set<number> }
    for (const entry of items) {
      const resolvedVideoPath = toRuntimeNasPath(entry?.videoPath);
      if (!resolvedVideoPath || !isSafeNasPath(resolvedVideoPath)) continue;
      const targetShowDir = resolveTargetShowDir(path.dirname(resolvedVideoPath), {
        nasRoot: NAS_ROOT,
      });
      const dirKey = path.resolve(targetShowDir).toLowerCase();
      if (!showDirSeasons.has(dirKey)) {
        showDirSeasons.set(dirKey, { targetShowDir, seasons: new Set() });
      }
      showDirSeasons.get(dirKey).seasons.add(parseSeasonNumber(entry.season, 1));
    }

    const showResByDir = new Map();
    for (const [dirKey, { targetShowDir, seasons }] of showDirSeasons.entries()) {
      const showRes = await writeNovaTvShowFilesToDir({
        targetDir: targetShowDir,
        showMeta,
        seasons: Array.from(seasons),
        nasRoot: NAS_ROOT,
      });
      showResByDir.set(dirKey, showRes);
      createdFiles.push(...showRes.createdFiles);
    }

    const CONCURRENCY = 3;
    for (let i = 0; i < items.length; i += CONCURRENCY) {
      const chunk = items.slice(i, i + CONCURRENCY);
      await Promise.all(
        chunk.map(async (entry) => {
          const resolvedVideoPath = toRuntimeNasPath(entry?.videoPath);
          if (!resolvedVideoPath || !isSafeNasPath(resolvedVideoPath)) {
            failedItems.push({ videoPath: entry?.videoPath || '', error: 'Percorso non valido' });
            return;
          }
          try {
            const season = parseSeasonNumber(entry.season, 1);
            const episode = Number(entry.episode) || 1;
            const episodeMeta = await fetchTmdbEpisodeDetails({
              tmdbId: String(tmdbId),
              showMeta,
              season,
              episode,
            });
            const targetShowDir = resolveTargetShowDir(path.dirname(resolvedVideoPath), {
              nasRoot: NAS_ROOT,
            });
            const dirKey = path.resolve(targetShowDir).toLowerCase();
            const preShowRes = showResByDir.get(dirKey);
            const writeResult = await writeNovaFilesToNas({
              videoPath: resolvedVideoPath,
              type: 'episode',
              showMeta,
              episodeMeta,
              nasRoot: NAS_ROOT,
              skipShowNfo: true,
            });
            const mergedWriteResult = {
              ...writeResult,
              showNfoPath: preShowRes?.showNfoPath || writeResult.showNfoPath,
              posterPath: preShowRes?.posterPath || writeResult.posterPath,
              fanartPath: preShowRes?.fanartPath || writeResult.fanartPath,
            };
            await upsertGeneratedMediaIntoLibrary({
              resolvedVideoPath,
              type: 'episode',
              showMeta,
              episodeMeta,
              writeResult: mergedWriteResult,
            });
            createdFiles.push(...writeResult.createdFiles);
            generatedCount++;
          } catch (err) {
            failedItems.push({
              videoPath: entry.videoPath,
              error: err.message || 'Errore generazione',
            });
          }
        })
      );
    }

    updateLibraryStats();
    await saveCache(library);

    res.json({
      message: `Generati ${generatedCount}/${items.length} episodi per "${showMeta.title}".`,
      generatedCount,
      failedItems,
      createdFiles: Array.from(new Set(createdFiles)),
      stats: library.stats,
    });
  } catch (err) {
    console.error('[GenerateBatch] Errore:', err);
    res.status(500).json({ error: err.message || 'Errore durante la generazione batch' });
  }
});

// Ri-identifica un film o una serie TV esistente su TMDb (anche cambiando tipo Film <-> Serie TV)
app.post('/api/media/:id/reidentify', async (req, res) => {
  try {
    const idx = library.items.findIndex((x) => x.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Elemento non trovato' });
    }

    const item = library.items[idx];
    const { targetType, tmdbId, season = 1, episode = 1 } = req.body || {};
    if (!['movie', 'tvshow'].includes(targetType) || !tmdbId) {
      return res.status(400).json({ error: 'Parametri targetType e tmdbId obbligatori' });
    }

    const runtimeFolder = toRuntimeNasPath(item.folderPath || '');
    const isRootNasDir =
      !runtimeFolder || path.resolve(runtimeFolder).toLowerCase() === path.resolve(NAS_ROOT).toLowerCase();

    if (targetType === 'movie') {
      // Scegli il file video principale
      let primaryVideoPath = item.videoPath ? toRuntimeNasPath(item.videoPath) : '';
      if (!primaryVideoPath && Array.isArray(item.episodes) && item.episodes.length > 0) {
        primaryVideoPath = item.episodes.find((e) => e.videoPath)?.videoPath
          ? toRuntimeNasPath(item.episodes.find((e) => e.videoPath).videoPath)
          : '';
      }
      if (!primaryVideoPath && !isRootNasDir) {
        const folderVids = await collectVideoFilesInFolder(runtimeFolder, false, 3);
        primaryVideoPath = folderVids[0]?.fullPath || '';
      }

      let runtimeNfoPath = item.nfoPath ? toRuntimeNasPath(item.nfoPath) : '';
      if (runtimeNfoPath && !isSafeNasPath(runtimeNfoPath)) {
        runtimeNfoPath = '';
      }

      // Se non abbiamo ancora trovato il file video, cerca nella stessa cartella dell'NFO un video con lo stesso stem
      if (!primaryVideoPath && runtimeNfoPath) {
        const nfoDir = path.dirname(runtimeNfoPath);
        const nfoStemLower = stripMediaExtension(path.basename(runtimeNfoPath)).toLowerCase();
        try {
          const entries = await fs.readdir(nfoDir, { withFileTypes: true });
          for (const entry of entries) {
            if (!entry.isFile()) continue;
            const ext = path.extname(entry.name).toLowerCase();
            if (!VIDEO_EXTENSIONS.has(ext)) continue;
            const vStem = stripMediaExtension(entry.name).toLowerCase();
            if (vStem === nfoStemLower) {
              primaryVideoPath = path.join(nfoDir, entry.name);
              break;
            }
          }
        } catch {
          // ignore
        }
      }

      if (primaryVideoPath && !isSafeNasPath(primaryVideoPath)) {
        primaryVideoPath = '';
      }

      const writeTargetPath = primaryVideoPath || runtimeNfoPath;
      if (!writeTargetPath) {
        return res
          .status(400)
          .json({ error: 'Nessun file video o .nfo valido trovato per questo elemento' });
      }

      const { movieMeta } = await fetchTmdbFullDetails({
        tmdbId: String(tmdbId),
        type: 'movie',
      });

      // Se era una serie TV, rimuovi i vecchi *-tvshow.archos.nfo nella cartella
      if (item.type === 'tvshow') {
        const deleted = [];
        if (item.nfoPath && path.basename(item.nfoPath).toLowerCase().includes('tvshow')) {
          await deleteFileIfSafe(item.nfoPath, deleted);
        }
      }

      const writeResult = await writeNovaFilesToNas({
        videoPath: writeTargetPath,
        type: 'movie',
        movieMeta,
      });

      let updated;
      if (primaryVideoPath) {
        library.items.splice(idx, 1);
        updated = await upsertGeneratedMediaIntoLibrary({
          resolvedVideoPath: primaryVideoPath,
          type: 'movie',
          movieMeta,
          writeResult,
        });
      } else {
        const nfoDir = path.dirname(writeResult.nfoPath);
        updated = {
          id: makeId(`movie::${writeResult.nfoPath}`),
          type: 'movie',
          title: movieMeta.title,
          originalTitle: movieMeta.originalTitle || '',
          tagline: movieMeta.tagline || '',
          overview: movieMeta.outline || movieMeta.overview || '',
          rating: movieMeta.rating ? Number(movieMeta.rating) : null,
          criticRating: null,
          year: movieMeta.year ? Number(movieMeta.year) : null,
          premiered: movieMeta.premiered || '',
          runtime: movieMeta.runtime ? Number(movieMeta.runtime) : null,
          mpaa: movieMeta.mpaa || '',
          imdbId: movieMeta.imdbId || '',
          tmdbId: movieMeta.tmdbId || '',
          directors: movieMeta.directors || [],
          writers: movieMeta.writers || [],
          genres: movieMeta.genres || [],
          studios: movieMeta.studios || [],
          countries: [],
          tags: [],
          actors: movieMeta.actors || [],
          trailers: [],
          posterPath:
            writeResult.posterPath && fsSync.existsSync(writeResult.posterPath)
              ? writeResult.posterPath
              : '',
          fanartPath:
            writeResult.fanartPath && fsSync.existsSync(writeResult.fanartPath)
              ? writeResult.fanartPath
              : '',
          logoPath: '',
          remotePoster: movieMeta.posterUrl || movieMeta.posters?.[0] || '',
          remoteFanart: movieMeta.backdropUrl || movieMeta.backdrops?.[0] || '',
          imageVersion: Date.now(),
          folderPath: nfoDir,
          nfoPath: writeResult.nfoPath,
          hasArchosNfo: true,
          videoPath: '',
          videoPaths: [],
          videoFileName: '',
          videoFormat: '',
          dateAdded: item.dateAdded || item.fileDate || '',
          fileTimestampMs: 0,
          fileDate: '',
        };
        library.items[idx] = updated;
      }

      updateLibraryStats();
      await saveCache(library);

      return res.json({
        message: `"${updated.title}" identificato come Film.`,
        item: enrichImageUrls(updated),
        stats: library.stats,
      });
    }

    // targetType === 'tvshow'
    const showMeta = await fetchTmdbShowDetails(String(tmdbId));
    let videoEntries = [];

    if (item.type === 'tvshow') {
      const seenEpPaths = new Set();
      for (const e of item.episodes || []) {
        if (!e.videoPath) continue;
        const vp = toRuntimeNasPath(e.videoPath);
        const key = path.resolve(vp).toLowerCase();
        if (!seenEpPaths.has(key)) {
          seenEpPaths.add(key);
          videoEntries.push({
            videoPath: vp,
            season: e.season ?? 1,
            episode: e.episode ?? 1,
          });
        }
      }

      // Se la serie non aveva episodi indicizzati con videoPath, scansiona le sue cartelle (non-root) sul NAS
      const candidateFolders = Array.from(
        new Set([
          ...(item.folderPaths || []).map(toRuntimeNasPath),
          ...(runtimeFolder ? [runtimeFolder] : []),
        ].filter(Boolean))
      );
      for (const folder of candidateFolders) {
        if (path.resolve(folder).toLowerCase() === path.resolve(NAS_ROOT).toLowerCase()) {
          continue;
        }
        const folderVids = await collectVideoFilesInFolder(folder, false, 6);
        folderVids.forEach((v, i) => {
          const key = path.resolve(v.fullPath).toLowerCase();
          if (seenEpPaths.has(key)) return;
          seenEpPaths.add(key);
          const parsed = extractSeasonEpisodeFromPath(v.fullPath);
          videoEntries.push({
            videoPath: v.fullPath,
            season: parsed.matched ? parsed.season : parseSeasonNumber(season, 1),
            episode: parsed.matched ? parsed.episode : i + 1,
          });
        });
      }
    } else if (item.type === 'movie') {
      if (!isRootNasDir) {
        const folderVids = await collectVideoFilesInFolder(runtimeFolder, false, 4);
        videoEntries = folderVids.map((v, i) => {
          const parsed = extractSeasonEpisodeFromPath(v.fullPath);
          return {
            videoPath: v.fullPath,
            season: parsed.matched ? parsed.season : parseSeasonNumber(season, 1),
            episode: parsed.matched ? parsed.episode : i + 1,
          };
        });
      }
      if (videoEntries.length === 0 && item.videoPath) {
        const vp = toRuntimeNasPath(item.videoPath);
        const parsed = extractSeasonEpisodeFromPath(vp);
        videoEntries.push({
          videoPath: vp,
          season: parsed.matched ? parsed.season : parseSeasonNumber(season, 1),
          episode: parsed.matched ? parsed.episode : Number(episode) || 1,
        });
      }
    }

    // Se era già una serie TV con vecchio *-tvshow.archos.nfo diverso, rimuovilo prima di scrivere il nuovo
    if (item.type === 'tvshow' && item.nfoPath) {
      const oldBase = path.basename(item.nfoPath).toLowerCase();
      if (oldBase.endsWith('-tvshow.archos.nfo') || oldBase === 'tvshow.archos.nfo') {
        await deleteFileIfSafe(item.nfoPath, []);
      }
    }

    // Caso speciale: nessun file video trovato (es. *-tvshow.archos.nfo isolato o cartella serie vuota)
    // Aggiorna comunque il file *-tvshow.archos.nfo, poster, fanart e la scheda in catalogo!
    if (videoEntries.length === 0) {
      let targetShowDir = '';
      if (!isRootNasDir && runtimeFolder) {
        targetShowDir = resolveTargetShowDir(runtimeFolder, { nasRoot: NAS_ROOT });
      } else if (item.nfoPath) {
        targetShowDir = path.dirname(toRuntimeNasPath(item.nfoPath));
      } else {
        targetShowDir = NAS_ROOT;
      }

      const showRes = await writeNovaTvShowFilesToDir({
        targetDir: targetShowDir,
        showMeta,
        overwriteShowNfo: true,
        nasRoot: NAS_ROOT,
      });

      const isTargetRoot =
        path.resolve(targetShowDir).toLowerCase() === path.resolve(NAS_ROOT).toLowerCase();
      const updatedShow = {
        ...item,
        id:
          item.type === 'tvshow'
            ? item.id
            : makeId(
                `tvshow::${isTargetRoot ? `root::${normalizeSeriesTitle(showMeta.title)}` : targetShowDir}`
              ),
        type: 'tvshow',
        title: showMeta.title || item.title,
        originalTitle: showMeta.originalTitle || item.originalTitle || '',
        overview: showMeta.plot || item.overview || '',
        rating: showMeta.rating ?? item.rating ?? null,
        year: showMeta.year ?? item.year ?? null,
        premiered: showMeta.premiered || item.premiered || '',
        mpaa: showMeta.mpaa || item.mpaa || '',
        imdbId: showMeta.imdbId || item.imdbId || '',
        tmdbId: showMeta.tmdbId || item.tmdbId || '',
        genres: showMeta.genres?.length ? showMeta.genres : item.genres || [],
        studios: showMeta.studios?.length ? showMeta.studios : item.studios || [],
        actors: showMeta.actors?.length ? showMeta.actors : item.actors || [],
        posterPath: showRes.posterPath || '',
        fanartPath: showRes.fanartPath || '',
        remotePoster: showMeta.posters?.[0] || item.remotePoster || '',
        remoteFanart: showMeta.backdrops?.[0] || item.remoteFanart || '',
        imageVersion: Date.now(),
        folderPath: targetShowDir,
        folderPaths: [targetShowDir],
        nfoPath: showRes.showNfoPath || item.nfoPath || '',
        hasArchosNfo: true,
        episodes: item.type === 'tvshow' ? item.episodes || [] : [],
        seasonCount: item.type === 'tvshow' ? item.seasonCount || 0 : 0,
        episodeCount: item.type === 'tvshow' ? item.episodeCount || 0 : 0,
      };
      library.items[idx] = updatedShow;

      updateLibraryStats();
      await saveCache(library);

      return res.json({
        message: `"${updatedShow.title}" identificata come Serie TV (metadati serie aggiornati).`,
        item: enrichImageUrls(updatedShow),
        stats: library.stats,
      });
    }

    // Rimuovi il vecchio elemento dalla lista prima di rigenerare (evita residui con vecchio ID)
    library.items.splice(idx, 1);

    // Pre-scrive il file *-tvshow.archos.nfo e le locandine di tutte le stagioni nella cartella radice della serie prima del loop parallelo
    const reidentifyDirSeasons = new Map();
    for (const ve of videoEntries) {
      if (!isSafeNasPath(ve.videoPath)) continue;
      const targetShowDir = resolveTargetShowDir(path.dirname(ve.videoPath), {
        nasRoot: NAS_ROOT,
      });
      const dirKey = path.resolve(targetShowDir).toLowerCase();
      if (!reidentifyDirSeasons.has(dirKey)) {
        reidentifyDirSeasons.set(dirKey, { targetShowDir, seasons: new Set() });
      }
      reidentifyDirSeasons.get(dirKey).seasons.add(parseSeasonNumber(ve.season, 1));
    }

    const reidentifyShowResByDir = new Map();
    let lastShowRes = null;
    for (const [dirKey, { targetShowDir, seasons }] of reidentifyDirSeasons.entries()) {
      const showRes = await writeNovaTvShowFilesToDir({
        targetDir: targetShowDir,
        showMeta,
        seasons: Array.from(seasons),
        overwriteShowNfo: true,
        nasRoot: NAS_ROOT,
      });
      reidentifyShowResByDir.set(dirKey, showRes);
      lastShowRes = showRes;
    }

    let updatedShow = null;
    const CONCURRENCY = 3;
    for (let i = 0; i < videoEntries.length; i += CONCURRENCY) {
      const chunk = videoEntries.slice(i, i + CONCURRENCY);
      await Promise.all(
        chunk.map(async (ve) => {
          if (!isSafeNasPath(ve.videoPath)) return;
          const safeSeason = parseSeasonNumber(ve.season, 1);
          const episodeMeta = await fetchTmdbEpisodeDetails({
            tmdbId: String(tmdbId),
            showMeta,
            season: safeSeason,
            episode: ve.episode,
          });
          const targetShowDir = resolveTargetShowDir(path.dirname(ve.videoPath), {
            nasRoot: NAS_ROOT,
          });
          const dirKey = path.resolve(targetShowDir).toLowerCase();
          const preShowRes = reidentifyShowResByDir.get(dirKey);
          const writeResult = await writeNovaFilesToNas({
            videoPath: ve.videoPath,
            type: 'episode',
            showMeta,
            episodeMeta,
            nasRoot: NAS_ROOT,
            skipShowNfo: true,
          });
          const mergedWriteResult = {
            ...writeResult,
            showNfoPath: preShowRes?.showNfoPath || writeResult.showNfoPath,
            posterPath: preShowRes?.posterPath || writeResult.posterPath,
            fanartPath: preShowRes?.fanartPath || writeResult.fanartPath,
          };
          updatedShow = await upsertGeneratedMediaIntoLibrary({
            resolvedVideoPath: ve.videoPath,
            type: 'episode',
            showMeta,
            episodeMeta,
            writeResult: mergedWriteResult,
          });
        })
      );
    }

    if (updatedShow) {
      if (lastShowRes?.posterPath) updatedShow.posterPath = lastShowRes.posterPath;
      if (lastShowRes?.fanartPath) updatedShow.fanartPath = lastShowRes.fanartPath;
      if (lastShowRes?.showNfoPath) updatedShow.nfoPath = lastShowRes.showNfoPath;
      updatedShow.imageVersion = Date.now();
    }

    updateLibraryStats();
    await saveCache(library);

    return res.json({
      message: `"${updatedShow?.title || showMeta.title}" identificata come Serie TV (${videoEntries.length} episodi).`,
      item: updatedShow ? enrichImageUrls(updatedShow) : null,
      stats: library.stats,
    });
  } catch (err) {
    console.error('[Reidentify] Errore:', err);
    res.status(500).json({ error: err.message || 'Errore durante la ri-identificazione' });
  }
});

// Crea un file .archos.nfo manuale sul NAS anche per un film o serie TV senza file video esistente
app.post('/api/media/manual-nfo', async (req, res) => {
  try {
    const { type = 'movie', folderName = '', fileName = '', meta = {} } = req.body || {};
    if (!['movie', 'tvshow'].includes(type)) {
      return res.status(400).json({ error: 'Tipo non valido (usa movie o tvshow)' });
    }

    const cleanMeta = normalizeManualMeta(meta);
    if (!cleanMeta.title) {
      return res.status(400).json({ error: 'Il titolo è obbligatorio' });
    }

    const rawFolder = String(folderName || '').trim();
    const safeSegments = (
      rawFolder || (cleanMeta.year ? `${cleanMeta.title} (${cleanMeta.year})` : cleanMeta.title)
    )
      .split(/[\\/]+/)
      .map((seg) => sanitizeFilePrefix(seg))
      .filter((seg) => seg && seg !== '.' && seg !== '..');

    if (safeSegments.length === 0) {
      return res.status(400).json({ error: 'Nome cartella non valido' });
    }

    const targetDir = path.join(NAS_ROOT, ...safeSegments);
    if (!isSafeNasPath(targetDir)) {
      return res.status(400).json({ error: 'Percorso cartella fuori dal NAS non consentito' });
    }

    await fs.mkdir(targetDir, { recursive: true });
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    if (type === 'movie') {
      const stem = sanitizeFilePrefix(String(fileName || '').trim() || cleanMeta.title);
      const nfoTarget = path.join(targetDir, `${stem}.archos.nfo`);
      const writeResult = await writeNovaFilesToNas({
        videoPath: nfoTarget,
        type: 'movie',
        movieMeta: cleanMeta,
        nasRoot: NAS_ROOT,
      });

      const newId = makeId(`movie::${writeResult.nfoPath}`);
      const newMovie = {
        id: newId,
        type: 'movie',
        title: cleanMeta.title,
        originalTitle: cleanMeta.originalTitle,
        tagline: cleanMeta.tagline,
        overview: cleanMeta.outline,
        rating: cleanMeta.rating,
        criticRating: null,
        year: cleanMeta.year,
        premiered: cleanMeta.premiered,
        runtime: cleanMeta.runtime,
        mpaa: cleanMeta.mpaa,
        imdbId: cleanMeta.imdbId,
        tmdbId: cleanMeta.tmdbId,
        directors: cleanMeta.directors,
        writers: cleanMeta.writers,
        genres: cleanMeta.genres,
        studios: cleanMeta.studios,
        countries: [],
        tags: [],
        actors: cleanMeta.actors,
        trailers: [],
        posterPath:
          writeResult.posterPath && fsSync.existsSync(writeResult.posterPath)
            ? writeResult.posterPath
            : '',
        fanartPath:
          writeResult.fanartPath && fsSync.existsSync(writeResult.fanartPath)
            ? writeResult.fanartPath
            : '',
        logoPath: '',
        remotePoster: cleanMeta.posters[0] || '',
        remoteFanart: cleanMeta.backdrops[0] || '',
        imageVersion: nowMs,
        folderPath: targetDir,
        nfoPath: writeResult.nfoPath,
        hasArchosNfo: true,
        videoPath: '',
        videoPaths: [],
        videoFileName: '',
        videoFormat: '',
        dateAdded: nowIso,
        fileTimestampMs: 0,
        fileDate: '',
      };

      const existingIdx = library.items.findIndex((x) => x.id === newId);
      if (existingIdx !== -1) library.items[existingIdx] = newMovie;
      else library.items.push(newMovie);

      updateLibraryStats();
      await saveCache(library);

      return res.json({
        message: `Scheda NFO creata manualmente per "${newMovie.title}".`,
        item: enrichImageUrls(newMovie),
        createdFiles: writeResult.createdFiles,
        stats: library.stats,
      });
    }

    // type === 'tvshow'
    const showRes = await writeNovaTvShowFilesToDir({
      targetDir,
      showMeta: cleanMeta,
      overwriteShowNfo: true,
      nasRoot: NAS_ROOT,
    });

    const newId = makeId(`tvshow::${targetDir}`);
    const newShow = {
      id: newId,
      type: 'tvshow',
      title: cleanMeta.title,
      originalTitle: cleanMeta.originalTitle,
      tagline: cleanMeta.tagline,
      overview: cleanMeta.plot,
      rating: cleanMeta.rating,
      criticRating: null,
      year: cleanMeta.year,
      premiered: cleanMeta.premiered,
      runtime: cleanMeta.runtime,
      mpaa: cleanMeta.mpaa,
      imdbId: cleanMeta.imdbId,
      tmdbId: cleanMeta.tmdbId,
      directors: cleanMeta.directors,
      writers: cleanMeta.writers,
      genres: cleanMeta.genres,
      studios: cleanMeta.studios,
      countries: [],
      tags: [],
      actors: cleanMeta.actors,
      trailers: [],
      posterPath: showRes.posterPath || '',
      fanartPath: showRes.fanartPath || '',
      logoPath: '',
      remotePoster: cleanMeta.posters[0] || '',
      remoteFanart: cleanMeta.backdrops[0] || '',
      imageVersion: nowMs,
      folderPath: targetDir,
      folderPaths: [targetDir],
      nfoPath: showRes.showNfoPath,
      hasArchosNfo: true,
      dateAdded: nowIso,
      fileTimestampMs: 0,
      fileDate: '',
      episodes: [],
      seasonCount: 0,
      episodeCount: 0,
    };

    const existingIdx = library.items.findIndex((x) => x.id === newId);
    if (existingIdx !== -1) {
      newShow.episodes = library.items[existingIdx].episodes || [];
      newShow.seasonCount = library.items[existingIdx].seasonCount || 0;
      newShow.episodeCount = library.items[existingIdx].episodeCount || 0;
      library.items[existingIdx] = newShow;
    } else {
      library.items.push(newShow);
    }

    updateLibraryStats();
    await saveCache(library);

    return res.json({
      message: `Scheda NFO Serie TV creata manualmente per "${newShow.title}".`,
      item: enrichImageUrls(newShow),
      createdFiles: showRes.createdFiles,
      stats: library.stats,
    });
  } catch (err) {
    console.error('[ManualNfoCreate] Errore:', err);
    res.status(500).json({ error: err.message || 'Errore creazione manuale file .archos.nfo' });
  }
});

// Modifica / compila manualmente il file .archos.nfo per un elemento già presente nel catalogo
app.post('/api/media/:id/manual-nfo', async (req, res) => {
  try {
    const idx = library.items.findIndex((x) => x.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Elemento non trovato' });
    }

    const item = library.items[idx];
    const { targetType = item.type, meta = {} } = req.body || {};
    if (!['movie', 'tvshow'].includes(targetType)) {
      return res.status(400).json({ error: 'Tipo non valido (usa movie o tvshow)' });
    }

    const cleanMeta = normalizeManualMeta(meta);
    if (!cleanMeta.title) {
      return res.status(400).json({ error: 'Il titolo è obbligatorio' });
    }

    const runtimeFolder = toRuntimeNasPath(item.folderPath || '');
    const isRootNasDir =
      !runtimeFolder ||
      path.resolve(runtimeFolder).toLowerCase() === path.resolve(NAS_ROOT).toLowerCase();
    const nowMs = Date.now();

    if (targetType === 'movie') {
      let primaryVideoPath = item.videoPath ? toRuntimeNasPath(item.videoPath) : '';
      if (primaryVideoPath && !isSafeNasPath(primaryVideoPath)) primaryVideoPath = '';

      let runtimeNfoPath = item.nfoPath ? toRuntimeNasPath(item.nfoPath) : '';
      if (runtimeNfoPath && !isSafeNasPath(runtimeNfoPath)) runtimeNfoPath = '';

      let writeTargetPath = primaryVideoPath || runtimeNfoPath;
      if (!writeTargetPath && !isRootNasDir && runtimeFolder && isSafeNasPath(runtimeFolder)) {
        writeTargetPath = path.join(runtimeFolder, `${sanitizeFilePrefix(cleanMeta.title)}.archos.nfo`);
      }
      if (!writeTargetPath) {
        return res.status(400).json({ error: 'Impossibile determinare il percorso NFO sul NAS' });
      }

      if (item.type === 'tvshow' && item.nfoPath && path.basename(item.nfoPath).toLowerCase().includes('tvshow')) {
        await deleteFileIfSafe(item.nfoPath, []);
      }

      const writeResult = await writeNovaFilesToNas({
        videoPath: writeTargetPath,
        type: 'movie',
        movieMeta: cleanMeta,
        nasRoot: NAS_ROOT,
      });

      const updated = {
        ...item,
        id: makeId(`movie::${writeResult.nfoPath}`),
        type: 'movie',
        title: cleanMeta.title,
        originalTitle: cleanMeta.originalTitle,
        tagline: cleanMeta.tagline,
        overview: cleanMeta.outline,
        rating: cleanMeta.rating,
        year: cleanMeta.year,
        premiered: cleanMeta.premiered,
        runtime: cleanMeta.runtime,
        mpaa: cleanMeta.mpaa,
        imdbId: cleanMeta.imdbId,
        tmdbId: cleanMeta.tmdbId,
        directors: cleanMeta.directors,
        writers: cleanMeta.writers,
        genres: cleanMeta.genres,
        studios: cleanMeta.studios,
        actors: cleanMeta.actors,
        posterPath:
          writeResult.posterPath && fsSync.existsSync(writeResult.posterPath)
            ? writeResult.posterPath
            : item.posterPath || '',
        fanartPath:
          writeResult.fanartPath && fsSync.existsSync(writeResult.fanartPath)
            ? writeResult.fanartPath
            : item.fanartPath || '',
        remotePoster: cleanMeta.posters[0] || item.remotePoster || '',
        remoteFanart: cleanMeta.backdrops[0] || item.remoteFanart || '',
        imageVersion: nowMs,
        folderPath: path.dirname(writeResult.nfoPath),
        nfoPath: writeResult.nfoPath,
        hasArchosNfo: true,
      };
      delete updated.episodes;
      delete updated.seasonCount;
      delete updated.episodeCount;

      library.items[idx] = updated;
      updateLibraryStats();
      await saveCache(library);

      return res.json({
        message: `File .archos.nfo aggiornato manualmente per "${updated.title}".`,
        item: enrichImageUrls(updated),
        createdFiles: writeResult.createdFiles,
        stats: library.stats,
      });
    }

    // targetType === 'tvshow'
    let targetShowDir = '';
    if (!isRootNasDir && runtimeFolder) {
      targetShowDir = resolveTargetShowDir(runtimeFolder, { nasRoot: NAS_ROOT });
    } else if (item.nfoPath) {
      targetShowDir = path.dirname(toRuntimeNasPath(item.nfoPath));
    } else {
      targetShowDir = NAS_ROOT;
    }

    const showRes = await writeNovaTvShowFilesToDir({
      targetDir: targetShowDir,
      showMeta: cleanMeta,
      overwriteShowNfo: true,
      nasRoot: NAS_ROOT,
    });

    const isTargetRoot =
      path.resolve(targetShowDir).toLowerCase() === path.resolve(NAS_ROOT).toLowerCase();
    const updatedShow = {
      ...item,
      id:
        item.type === 'tvshow'
          ? item.id
          : makeId(
              `tvshow::${isTargetRoot ? `root::${normalizeSeriesTitle(cleanMeta.title)}` : targetShowDir}`
            ),
      type: 'tvshow',
      title: cleanMeta.title,
      originalTitle: cleanMeta.originalTitle,
      tagline: cleanMeta.tagline,
      overview: cleanMeta.plot,
      rating: cleanMeta.rating,
      year: cleanMeta.year,
      premiered: cleanMeta.premiered,
      runtime: cleanMeta.runtime,
      mpaa: cleanMeta.mpaa,
      imdbId: cleanMeta.imdbId,
      tmdbId: cleanMeta.tmdbId,
      directors: cleanMeta.directors,
      writers: cleanMeta.writers,
      genres: cleanMeta.genres,
      studios: cleanMeta.studios,
      actors: cleanMeta.actors,
      posterPath: showRes.posterPath || item.posterPath || '',
      fanartPath: showRes.fanartPath || item.fanartPath || '',
      remotePoster: cleanMeta.posters[0] || item.remotePoster || '',
      remoteFanart: cleanMeta.backdrops[0] || item.remoteFanart || '',
      imageVersion: nowMs,
      folderPath: targetShowDir,
      folderPaths: item.folderPaths?.length ? item.folderPaths : [targetShowDir],
      nfoPath: showRes.showNfoPath || item.nfoPath || '',
      hasArchosNfo: true,
      episodes: item.type === 'tvshow' ? item.episodes || [] : [],
      seasonCount: item.type === 'tvshow' ? item.seasonCount || 0 : 0,
      episodeCount: item.type === 'tvshow' ? item.episodeCount || 0 : 0,
    };

    library.items[idx] = updatedShow;
    updateLibraryStats();
    await saveCache(library);

    return res.json({
      message: `File .archos.nfo aggiornato manualmente per "${updatedShow.title}".`,
      item: enrichImageUrls(updatedShow),
      createdFiles: showRes.createdFiles,
      stats: library.stats,
    });
  } catch (err) {
    console.error('[ManualNfoEdit] Errore:', err);
    res.status(500).json({ error: err.message || 'Errore aggiornamento manuale file .archos.nfo' });
  }
});

// Streaming sicuro delle locandine e fanart dal NAS
app.get('/api/image', (req, res) => {
  const rawImgPath = req.query.path ? String(req.query.path) : '';
  if (!rawImgPath) {
    return res.status(400).send('Parametro path mancante');
  }

  const resolvedImgPath = toRuntimeNasPath(rawImgPath);
  const normalizedReq = path.normalize(resolvedImgPath);
  const normalizedRoot = path.normalize(NAS_ROOT);

  if (!normalizedReq.toLowerCase().startsWith(normalizedRoot.toLowerCase())) {
    return res.status(403).send('Accesso negato fuori dalla cartella NAS');
  }

  const ext = path.extname(normalizedReq).toLowerCase();
  const mimeMap = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
  };

  const contentType = mimeMap[ext];
  if (!contentType) {
    return res.status(400).send('Formato immagine non supportato');
  }

  if (!fsSync.existsSync(normalizedReq)) {
    return res.status(404).send('Immagine non trovata');
  }

  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  const stream = fsSync.createReadStream(normalizedReq);
  stream.on('error', () => {
    if (!res.headersSent) res.status(500).end();
  });
  stream.pipe(res);
});

// Streaming HTTP Range diretto di un file video dal NAS (con supporto seek e HEAD)
app.get('/api/stream', async (req, res) => {
  const rawPath = req.query.path ? String(req.query.path) : '';
  if (!rawPath) {
    return res.status(400).send('Parametro path mancante');
  }

  const resolvedPath = toRuntimeNasPath(rawPath);
  if (!isSafeNasPath(resolvedPath)) {
    return res.status(403).send('Accesso negato fuori dalla cartella NAS');
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  if (!VIDEO_EXTENSIONS.has(ext)) {
    return res.status(400).send('Formato video non supportato');
  }

  let stat;
  try {
    stat = await fs.stat(resolvedPath);
    if (!stat.isFile()) {
      return res.status(404).send('File video non trovato');
    }
  } catch {
    return res.status(404).send('File video non trovato');
  }

  const fileSize = stat.size;
  const contentType = getVideoMimeType(resolvedPath);
  const fileName = path.basename(resolvedPath);
  const rangeHeader = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader(
    'Content-Disposition',
    `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`
  );
  res.setHeader('Cache-Control', 'no-cache');

  if (rangeHeader) {
    const parsedRange = parseByteRange(String(rangeHeader), fileSize);
    if (!parsedRange) {
      res.setHeader('Content-Range', `bytes */${fileSize}`);
      return res.status(416).end();
    }

    const { start, end } = parsedRange;
    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', String(chunkSize));

    if (req.method === 'HEAD') {
      return res.end();
    }

    const stream = fsSync.createReadStream(resolvedPath, { start, end });
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    return stream.pipe(res);
  }

  res.status(200);
  res.setHeader('Content-Length', String(fileSize));

  if (req.method === 'HEAD') {
    return res.end();
  }

  const stream = fsSync.createReadStream(resolvedPath);
  res.on('close', () => {
    if (!stream.destroyed) stream.destroy();
  });
  stream.on('error', () => {
    if (!res.headersSent) res.status(500).end();
  });
  return stream.pipe(res);
});

// Elenca i sottotitoli (.srt / .vtt) associati a un file video
app.get('/api/stream/subtitles', async (req, res) => {
  const rawPath = req.query.videoPath ? String(req.query.videoPath) : '';
  if (!rawPath) {
    return res.status(400).json({ error: 'Parametro videoPath mancante' });
  }

  const resolvedPath = toRuntimeNasPath(rawPath);
  if (!isSafeNasPath(resolvedPath)) {
    return res.status(403).json({ error: 'Accesso negato fuori dalla cartella NAS' });
  }

  const subs = await findSubtitleFilesForVideo(resolvedPath);
  res.json({
    tracks: subs.map((s) => ({
      label: s.label,
      lang: s.lang,
      fileName: s.fileName,
      url: `/api/stream/subtitle?path=${encodeURIComponent(s.path)}`,
    })),
  });
});

// Serve un file sottotitoli convertendolo al volo da .srt a WebVTT (.vtt)
app.get('/api/stream/subtitle', async (req, res) => {
  const rawPath = req.query.path ? String(req.query.path) : '';
  if (!rawPath) {
    return res.status(400).send('Parametro path mancante');
  }

  const resolvedPath = toRuntimeNasPath(rawPath);
  if (!isSafeNasPath(resolvedPath)) {
    return res.status(403).send('Accesso negato fuori dalla cartella NAS');
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  if (ext !== '.srt' && ext !== '.vtt') {
    return res.status(400).send('Formato sottotitoli non supportato');
  }

  try {
    const buf = await fs.readFile(resolvedPath);
    let text = buf.toString('utf8');
    if (text.includes('\uFFFD')) {
      text = buf.toString('latin1');
    }
    const vtt = ext === '.srt' ? srtToWebVtt(text) : text;
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(vtt);
  } catch {
    return res.status(404).send('File sottotitoli non trovato');
  }
});

// Genera una playlist .m3u scaricabile per aprire lo stream in VLC / IINA / player esterno
app.get('/api/stream/playlist.m3u', (req, res) => {
  const rawPath = req.query.path ? String(req.query.path) : '';
  const customTitle = req.query.title ? String(req.query.title) : '';
  if (!rawPath) {
    return res.status(400).send('Parametro path mancante');
  }

  const resolvedPath = toRuntimeNasPath(rawPath);
  if (!isSafeNasPath(resolvedPath)) {
    return res.status(403).send('Accesso negato fuori dalla cartella NAS');
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  if (!VIDEO_EXTENSIONS.has(ext)) {
    return res.status(400).send('Formato video non supportato');
  }

  const proto = String(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`)
    .split(',')[0]
    .trim();
  const streamUrl = `${proto}://${host}/api/stream?path=${encodeURIComponent(rawPath)}`;

  const baseName = path.basename(resolvedPath, ext);
  const safeDownloadName =
    (customTitle || baseName).replace(/[<>:"/\\|?*\r\n]+/g, ' ').trim() || 'stream';
  const m3u = buildM3uPlaylist({
    title: customTitle || baseName,
    streamUrl,
  });

  res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `inline; filename*=UTF-8''${encodeURIComponent(safeDownloadName + '.m3u')}`
  );
  return res.send(m3u);
});

// Genera una playlist .m3u completa per tutta la Serie TV (o per una singola stagione) per VLC
app.get('/api/stream/series/:id/playlist.m3u', async (req, res) => {
  const show = library.items.find((x) => x.id === req.params.id && x.type === 'tvshow');
  if (!show) {
    return res.status(404).send('Serie TV non trovata');
  }

  const rawSeason = req.query.season !== undefined ? String(req.query.season).trim() : '';
  const seasonFilter = rawSeason !== '' ? parseInt(rawSeason, 10) : null;
  if (rawSeason !== '' && !Number.isFinite(seasonFilter)) {
    return res.status(400).send('Parametro season non valido');
  }

  const proto = String(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`)
    .split(',')[0]
    .trim();

  const entries = [];
  const seenPaths = new Set();

  const sortedEpisodes = [...(show.episodes || [])].sort((a, b) => {
    if ((a.season ?? 0) !== (b.season ?? 0)) return (a.season ?? 0) - (b.season ?? 0);
    return (a.episode ?? 0) - (b.episode ?? 0);
  });

  for (const ep of sortedEpisodes) {
    if (seasonFilter !== null && (ep.season ?? 1) !== seasonFilter) continue;
    if (!ep.videoPath) continue;
    const runtimePath = toRuntimeNasPath(ep.videoPath);
    if (!isSafeNasPath(runtimePath)) continue;
    const ext = path.extname(runtimePath).toLowerCase();
    if (!VIDEO_EXTENSIONS.has(ext)) continue;

    const key = path.resolve(runtimePath).toLowerCase();
    if (seenPaths.has(key)) continue;
    seenPaths.add(key);

    const sStr = String(ep.season ?? 1).padStart(2, '0');
    const eStr = String(ep.episode ?? 1).padStart(2, '0');
    const epTitle = ep.title ? ` - ${ep.title}` : '';
    entries.push({
      title: `${show.title} - S${sStr}E${eStr}${epTitle}`,
      streamUrl: `${proto}://${host}/api/stream?path=${encodeURIComponent(ep.videoPath)}`,
    });
  }

  // Fallback per serie i cui episodi sul NAS non hanno ancora un file .nfo indicizzato
  if (entries.length === 0 && seasonFilter === null) {
    const candidateFolders = Array.from(
      new Set([
        ...(show.folderPaths || []).map(toRuntimeNasPath),
        ...(show.folderPath ? [toRuntimeNasPath(show.folderPath)] : []),
      ].filter(Boolean))
    );
    for (const folder of candidateFolders) {
      if (path.resolve(folder).toLowerCase() === path.resolve(NAS_ROOT).toLowerCase()) {
        continue;
      }
      const vids = await collectVideoFilesInFolder(folder, false, 6);
      for (const v of vids) {
        const key = path.resolve(v.fullPath).toLowerCase();
        if (seenPaths.has(key)) continue;
        seenPaths.add(key);
        entries.push({
          title: `${show.title} - ${v.name}`,
          streamUrl: `${proto}://${host}/api/stream?path=${encodeURIComponent(v.fullPath)}`,
        });
      }
    }
  }

  if (entries.length === 0) {
    return res.status(404).send('Nessun file video trovato per questa serie TV');
  }

  const seasonSuffix =
    seasonFilter !== null ? ` - Stagione ${String(seasonFilter).padStart(2, '0')}` : '';
  const safeDownloadName =
    `${show.title}${seasonSuffix}`.replace(/[<>:"/\\|?*\r\n]+/g, ' ').trim() || 'series';

  const m3u = buildMultiM3uPlaylist(entries);
  res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `inline; filename*=UTF-8''${encodeURIComponent(safeDownloadName + '.m3u')}`
  );
  return res.send(m3u);
});

// Watch progress API ("Continua a guardare" e stato "Visto" sincronizzati tra dispositivi / Google TV)
app.get('/api/progress', (_req, res) => {
  const items = listProgressEntries(watchProgress).map(enrichImageUrls);
  const watched = listWatchedEntries(watchProgress).map(enrichImageUrls);
  res.json({ items, watched });
});

app.post('/api/progress', async (req, res) => {
  try {
    const body = req.body || {};
    if (!body.videoPath) {
      return res.status(400).json({ error: 'Parametro videoPath obbligatorio' });
    }
    const normalizedPayload = {
      ...body,
      videoPath: toRuntimeNasPath(body.videoPath),
    };
    const result = upsertProgressEntry(watchProgress, normalizedPayload);
    await saveProgress(PROGRESS_FILE, watchProgress);
    const items = listProgressEntries(watchProgress).map(enrichImageUrls);
    const watched = listWatchedEntries(watchProgress).map(enrichImageUrls);
    res.json({
      completed: result.completed,
      watched: result.watched,
      item: result.item ? enrichImageUrls(result.item) : null,
      items,
      watchedItems: watched,
    });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Errore salvataggio avanzamento' });
  }
});

app.delete('/api/progress', async (req, res) => {
  const videoPath = req.query.videoPath ? String(req.query.videoPath) : '';
  const itemId = req.query.itemId ? String(req.query.itemId) : '';
  const clearWatched = req.query.clearWatched === 'true';
  if (!videoPath && !itemId) {
    return res.status(400).json({ error: 'Parametro videoPath o itemId obbligatorio' });
  }
  let removed = false;
  if (videoPath) {
    removed =
      deleteProgressEntry(watchProgress, toRuntimeNasPath(videoPath), { clearWatched }) ||
      deleteProgressEntry(watchProgress, videoPath, { clearWatched }) ||
      removed;
  }
  if (clearWatched && itemId) {
    const itemKey = makeItemWatchedKey(itemId);
    if (itemKey && itemKey in watchProgress) {
      delete watchProgress[itemKey];
      removed = true;
    }
  }
  if (removed) {
    await saveProgress(PROGRESS_FILE, watchProgress);
  }
  const items = listProgressEntries(watchProgress).map(enrichImageUrls);
  const watched = listWatchedEntries(watchProgress).map(enrichImageUrls);
  res.json({ removed, items, watched });
});

// Segna manualmente un film o un episodio come "Visto" / "Non visto"
app.post('/api/watched', async (req, res) => {
  try {
    const body = req.body || {};
    if (!body.videoPath && !body.itemId) {
      return res.status(400).json({ error: 'Parametro videoPath o itemId obbligatorio' });
    }
    const runtimeVideoPath = body.videoPath ? toRuntimeNasPath(body.videoPath) : '';
    // Rimuovi eventuale vecchia chiave non normalizzata se presente
    if (body.videoPath && runtimeVideoPath !== body.videoPath) {
      deleteProgressEntry(watchProgress, body.videoPath, { clearWatched: true });
    }
    const result = setWatchedEntry(watchProgress, {
      ...body,
      videoPath: runtimeVideoPath,
    });
    await saveProgress(PROGRESS_FILE, watchProgress);
    const items = listProgressEntries(watchProgress).map(enrichImageUrls);
    const watched = listWatchedEntries(watchProgress).map(enrichImageUrls);
    res.json({
      watched: result.watched,
      item: result.item ? enrichImageUrls(result.item) : null,
      items,
      watchedItems: watched,
    });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Errore aggiornamento stato visto' });
  }
});

// Preferiti sincronizzati tra web, Android TV e mobile
function buildFavoriteResponseItems() {
  const byId = new Map(library.items.map((x) => [normalizeFavoriteKey(x.id), x]));
  return listFavoriteEntries(favoritesStore).map((entry) => {
    const libItem = byId.get(normalizeFavoriteKey(entry.itemId));
    if (libItem) {
      const enriched = enrichImageUrls(libItem);
      const { episodes, ...rest } = enriched;
      return {
        ...rest,
        actors: (rest.actors || []).slice(0, 6),
        favorite: true,
        favoriteAddedAt: entry.addedAt || '',
      };
    }
    return {
      ...enrichImageUrls(entry),
      id: entry.itemId,
      favorite: true,
      favoriteAddedAt: entry.addedAt || '',
    };
  });
}

app.get('/api/favorites', (_req, res) => {
  res.json({ items: buildFavoriteResponseItems() });
});

app.post('/api/favorites', async (req, res) => {
  try {
    const body = req.body || {};
    const itemId = body.itemId ? String(body.itemId).trim() : '';
    if (!itemId) {
      return res.status(400).json({ error: 'Parametro itemId obbligatorio' });
    }
    const libItem = library.items.find(
      (x) => normalizeFavoriteKey(x.id) === normalizeFavoriteKey(itemId)
    );
    const result = setFavoriteEntry(favoritesStore, {
      itemId: libItem ? libItem.id : itemId,
      favorite: body.favorite !== undefined ? Boolean(body.favorite) : true,
      type: body.type || libItem?.type || 'movie',
      title: body.title || libItem?.title || '',
      posterPath: body.posterPath !== undefined ? body.posterPath : libItem?.posterPath || '',
      remotePoster:
        body.remotePoster !== undefined ? body.remotePoster : libItem?.remotePoster || '',
    });
    await saveFavorites(FAVORITES_FILE, favoritesStore);
    res.json({
      favorite: result.favorite,
      item: result.item ? enrichImageUrls(result.item) : null,
      items: buildFavoriteResponseItems(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Errore aggiornamento preferiti' });
  }
});

app.delete('/api/favorites/:id', async (req, res) => {
  const itemId = req.params.id ? String(req.params.id).trim() : '';
  if (!itemId) {
    return res.status(400).json({ error: 'Parametro id obbligatorio' });
  }
  const removed = deleteFavoriteEntry(favoritesStore, itemId);
  if (removed) {
    await saveFavorites(FAVORITES_FILE, favoritesStore);
  }
  res.json({
    removed,
    items: buildFavoriteResponseItems(),
  });
});

async function start() {
  watchProgress = await loadProgress(PROGRESS_FILE);
  favoritesStore = await loadFavorites(FAVORITES_FILE);
  const hasCache = await loadCache();
  if (!hasCache) {
    console.log(`[Startup] Nessuna cache trovata. Avvio scansione iniziale di ${NAS_ROOT}...`);
    triggerScan();
  }

  app.listen(PORT, () => {
    console.log(`=================================================`);
    console.log(`🎬 Movies-DB Backend attivo su http://localhost:${PORT}`);
    console.log(`📂 Cartella NAS: ${NAS_ROOT}`);
    console.log(`=================================================`);
  });
}

start();
