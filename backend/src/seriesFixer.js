import fs from 'node:fs/promises';
import path from 'node:path';
import { parseNfoContent, mergeNfoData } from './nfoParser.js';
import {
  makeId,
  normalizeImdbId,
  normalizeSeriesTitle,
  parseCleanFilename,
  resolveSeriesRootFolder,
  stripSeasonFolders,
  isSeasonFolderName,
  isIgnoredNfoFileName,
} from './mediaUtils.js';

export { normalizeImdbId, normalizeSeriesTitle, resolveSeriesRootFolder };

function mergeUniqueStrings(a = [], b = []) {
  const out = [...a];
  const seen = new Set(a.map((x) => x.toLowerCase()));
  for (const item of b) {
    if (!item) continue;
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

function mergeActors(a = [], b = []) {
  const out = [...a];
  const seen = new Set(a.map((x) => x.name.toLowerCase()));
  for (const actor of b) {
    if (!actor?.name) continue;
    const key = actor.name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(actor);
    } else {
      const existing = out.find((x) => x.name.toLowerCase() === key);
      if (existing) {
        if (!existing.role && actor.role) existing.role = actor.role;
        if (!existing.thumb && actor.thumb) existing.thumb = actor.thumb;
      }
    }
  }
  return out;
}

/**
 * Checks whether a show is actually a container folder (like "CD", "Scifi", "Serie TV", etc.)
 * holding episodes from multiple distinct non-season child directories.
 */
function groupEpisodesBySubSeries(show, nasRoot) {
  if (!Array.isArray(show.episodes) || show.episodes.length === 0) return null;

  const rel = path.relative(nasRoot, show.folderPath || '');
  const isLegacyCd = rel.toLowerCase() === 'cd';
  const showRootNorm = path.resolve(show.folderPath || nasRoot).toLowerCase();
  const rootNorm = path.resolve(nasRoot).toLowerCase();

  const subShowGroups = new Map();
  for (const ep of show.episodes) {
    const epPath = ep.nfoPath || ep.videoPath || '';
    const epDir = epPath ? path.dirname(epPath) : show.folderPath || nasRoot;
    const realSeriesFolder = stripSeasonFolders(nasRoot, epDir);
    const key = path.resolve(realSeriesFolder).toLowerCase();

    if (!subShowGroups.has(key)) {
      subShowGroups.set(key, {
        folderPath: realSeriesFolder,
        episodes: [],
      });
    }
    subShowGroups.get(key).episodes.push(ep);
  }

  if (isLegacyCd) {
    return subShowGroups;
  }

  // Only split non-CD shows if episodes live across 2+ distinct child folders strictly beneath show.folderPath
  // (that are not season folders, since stripSeasonFolders already climbed past those)
  if (subShowGroups.size <= 1) return null;

  const distinctChildren = Array.from(subShowGroups.keys()).filter(
    (k) => k !== showRootNorm && k !== rootNorm && k.startsWith(showRootNorm + path.sep)
  );
  if (distinctChildren.length < 2) return null;

  // Verify the child folders are not just alternate discs/parts of the same folder name
  const hasNonSeasonChildren = distinctChildren.some(
    (k) => !isSeasonFolderName(path.basename(k))
  );
  if (!hasNonSeasonChildren) return null;

  return subShowGroups;
}

/**
 * Splits any wrongly-grouped container show (such as \\storagepi\NAS\Movies\CD or category folders)
 * into its actual constituent TV shows by inspecting episode paths and their folder's tvshow NFO.
 */
async function expandContainerShows(tvShows, nasRoot) {
  const expanded = [];

  for (const show of tvShows) {
    const subShowGroups = groupEpisodesBySubSeries(show, nasRoot);
    if (!subShowGroups) {
      expanded.push(show);
      continue;
    }

    for (const group of subShowGroups.values()) {
      const folderName = path.basename(group.folderPath);
      const fallback = parseCleanFilename(folderName);
      let meta = {
        title: fallback.title,
        originalTitle: '',
        tagline: '',
        overview: '',
        rating: null,
        criticRating: null,
        year: fallback.year,
        premiered: '',
        runtime: null,
        mpaa: '',
        imdbId: '',
        tmdbId: '',
        directors: [],
        writers: [],
        genres: [],
        studios: [],
        countries: [],
        tags: [],
        actors: [],
        trailers: [],
        posterPath: '',
        fanartPath: '',
        logoPath: '',
        remotePoster: '',
        remoteFanart: '',
        nfoPath: group.episodes[0]?.nfoPath || '',
        hasArchosNfo: false,
      };

      // Cerca eventuale *-tvshow.archos.nfo o tvshow.nfo e locandine nella cartella della serie
      let archosParsed = null;
      let stdParsed = null;
      let archosNfoPath = '';
      let stdNfoPath = '';

      try {
        const entries = await fs.readdir(group.folderPath, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile()) continue;
          const lower = entry.name.toLowerCase();
          if (isIgnoredNfoFileName(lower)) continue;
          const full = path.join(group.folderPath, entry.name);
          if (lower.endsWith('-tvshow.archos.nfo') || lower === 'tvshow.archos.nfo') {
            const raw = await fs.readFile(full, 'utf8');
            const parsed = parseNfoContent(raw);
            if (parsed?.kind === 'tvshow' && parsed.data) {
              archosParsed = parsed.data;
              archosNfoPath = full;
            }
          } else if (lower === 'tvshow.nfo' || lower.endsWith('-tvshow.nfo')) {
            const raw = await fs.readFile(full, 'utf8');
            const parsed = parseNfoContent(raw);
            if (parsed?.kind === 'tvshow' && parsed.data) {
              stdParsed = parsed.data;
              stdNfoPath = full;
            }
          } else if (
            !meta.posterPath &&
            (lower.endsWith('-poster.archos.jpg') ||
              lower.endsWith('-poster.jpg') ||
              lower === 'poster.jpg' ||
              lower === 'folder.jpg')
          ) {
            meta.posterPath = full;
          } else if (
            !meta.fanartPath &&
            (lower.endsWith('-fanart.archos.jpg') ||
              lower.endsWith('-backdrop.jpg') ||
              lower === 'fanart.jpg')
          ) {
            meta.fanartPath = full;
          }
        }
      } catch {
        // ignore
      }

      const mergedShow = mergeNfoData(archosParsed, stdParsed);
      if (mergedShow) {
        meta = {
          ...meta,
          ...mergedShow,
          title: mergedShow.title || meta.title,
          nfoPath: archosNfoPath || stdNfoPath || meta.nfoPath,
          hasArchosNfo: Boolean(archosNfoPath),
        };
      }

      group.episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
      const seasonsSet = new Set(group.episodes.map((e) => e.season).filter((s) => s > 0));
      const maxTs = group.episodes.reduce(
        (max, ep) => Math.max(max, ep.fileTimestampMs || 0),
        0
      );

      expanded.push({
        id: makeId(`tvshow::${group.folderPath}`),
        type: 'tvshow',
        ...meta,
        folderPath: group.folderPath,
        folderPaths: [group.folderPath],
        fileTimestampMs: maxTs,
        fileDate: maxTs > 0 ? new Date(maxTs).toISOString() : '',
        episodes: group.episodes,
        seasonCount: seasonsSet.size || 1,
        episodeCount: group.episodes.length,
      });
    }
  }

  return expanded;
}

/**
 * Merges two TV show objects into a single unified TV show card
 */
function mergeTwoTvShows(target, source) {
  // Prefer cleaner folderPath (e.g. "\\storagepi\NAS\Movies\Murderbot" over "\\storagepi\NAS\Movies\Murderbot.S01E06...")
  const targetFolderScore =
    target.folderPath && !/S\d{2}E\d{2}|Season|Stagione/i.test(path.basename(target.folderPath))
      ? 1
      : 0;
  const sourceFolderScore =
    source.folderPath && !/S\d{2}E\d{2}|Season|Stagione/i.test(path.basename(source.folderPath))
      ? 1
      : 0;

  if (sourceFolderScore > targetFolderScore && source.folderPath) {
    target.folderPath = source.folderPath;
  }

  const allFolders = mergeUniqueStrings(
    target.folderPaths || (target.folderPath ? [target.folderPath] : []),
    source.folderPaths || (source.folderPath ? [source.folderPath] : [])
  );
  target.folderPaths = allFolders;

  // Prefer .archos.nfo title & overview when target lacks .archos.nfo
  if (source.hasArchosNfo && !target.hasArchosNfo) {
    if (source.title) target.title = source.title;
    if (source.overview) target.overview = source.overview;
    if (source.nfoPath) target.nfoPath = source.nfoPath;
    target.hasArchosNfo = true;
  } else if (
    (!target.overview || target.overview.length < (source.overview || '').length) &&
    source.overview
  ) {
    target.overview = source.overview;
  }

  if (!target.originalTitle && source.originalTitle) target.originalTitle = source.originalTitle;
  if (!target.tagline && source.tagline) target.tagline = source.tagline;
  if (!target.rating && source.rating) target.rating = source.rating;
  if (!target.criticRating && source.criticRating) target.criticRating = source.criticRating;
  if (!target.year && source.year) target.year = source.year;
  if (!target.premiered && source.premiered) target.premiered = source.premiered;
  if (!target.runtime && source.runtime) target.runtime = source.runtime;
  if (!target.mpaa && source.mpaa) target.mpaa = source.mpaa;
  if (!target.imdbId && source.imdbId) target.imdbId = source.imdbId;
  if (!target.tmdbId && source.tmdbId) target.tmdbId = source.tmdbId;
  if (!target.posterPath && source.posterPath) target.posterPath = source.posterPath;
  if (!target.fanartPath && source.fanartPath) target.fanartPath = source.fanartPath;
  if (!target.logoPath && source.logoPath) target.logoPath = source.logoPath;
  if (!target.remotePoster && source.remotePoster) target.remotePoster = source.remotePoster;
  if (!target.remoteFanart && source.remoteFanart) target.remoteFanart = source.remoteFanart;
  if ((source.fileTimestampMs || 0) > (target.fileTimestampMs || 0)) {
    target.fileTimestampMs = source.fileTimestampMs;
    target.fileDate = source.fileDate;
  }

  target.directors = mergeUniqueStrings(target.directors, source.directors);
  target.writers = mergeUniqueStrings(target.writers, source.writers);
  target.genres = mergeUniqueStrings(target.genres, source.genres);
  target.studios = mergeUniqueStrings(target.studios, source.studios);
  target.countries = mergeUniqueStrings(target.countries, source.countries);
  target.tags = mergeUniqueStrings(target.tags, source.tags);
  target.trailers = mergeUniqueStrings(target.trailers, source.trailers);
  target.actors = mergeActors(target.actors, source.actors);

  // Merge & deduplicate episodes
  const epMap = new Map();
  for (const ep of [...(target.episodes || []), ...(source.episodes || [])]) {
    const epKey = ep.videoPath
      ? path.resolve(ep.videoPath).toLowerCase()
      : ep.nfoPath
        ? path.resolve(ep.nfoPath).toLowerCase()
        : `s${ep.season}e${ep.episode}_${ep.title}`;
    if (!epMap.has(epKey)) {
      epMap.set(epKey, ep);
    }
  }

  target.episodes = Array.from(epMap.values()).sort((a, b) => {
    if (a.season !== b.season) return a.season - b.season;
    return a.episode - b.episode;
  });

  const seasonsSet = new Set(target.episodes.map((e) => e.season).filter((s) => s > 0));
  target.seasonCount = seasonsSet.size || (target.episodes.length > 0 ? 1 : 0);
  target.episodeCount = target.episodes.length;

  return target;
}

/**
 * Unifies split TV series cards, resolves movie/series conflicts, and merges multi-part movies.
 */
export async function fixSeriesInLibrary(library) {
  const nasRoot = library.nasRoot || '\\\\storagepi\\NAS\\Movies';
  const normRoot = path.resolve(nasRoot).toLowerCase();
  const rawMovies = library.items.filter((x) => x.type === 'movie');
  const rawTvShows = library.items.filter((x) => x.type === 'tvshow');

  // 1. Espandi eventuali serie accorpate in cartelle contenitore (es. "CD" o categorie)
  const expandedTvShows = await expandContainerShows(rawTvShows, nasRoot);

  // 2. Unifica le Serie TV che hanno stesso tmdbId, stesso imdbId valido o stesso titolo normalizzato
  const unifiedTvShows = [];
  const byTmdb = new Map();
  const byImdb = new Map();
  const byTitle = new Map();

  let mergedSeriesCardsCount = 0;
  const mergedSeriesNames = new Set();

  const indexShowKeys = (show) => {
    const tmdb = show.tmdbId ? String(show.tmdbId).trim() : '';
    const imdb = normalizeImdbId(show.imdbId);
    const title = normalizeSeriesTitle(show.title);
    if (tmdb && !byTmdb.has(tmdb)) byTmdb.set(tmdb, show);
    if (imdb && !byImdb.has(imdb)) byImdb.set(imdb, show);
    if (title && !byTitle.has(title)) byTitle.set(title, show);
  };

  for (const show of expandedTvShows) {
    const cleanImdb = normalizeImdbId(show.imdbId);
    show.imdbId = cleanImdb || show.imdbId || '';
    const cleanTmdb = show.tmdbId ? String(show.tmdbId).trim() : '';
    const normTitle = normalizeSeriesTitle(show.title);

    if (!show.folderPaths) {
      show.folderPaths = show.folderPath ? [show.folderPath] : [];
    }

    let existing = null;
    if (cleanTmdb && byTmdb.has(cleanTmdb)) {
      existing = byTmdb.get(cleanTmdb);
    } else if (cleanImdb && byImdb.has(cleanImdb)) {
      existing = byImdb.get(cleanImdb);
    } else if (normTitle && byTitle.has(normTitle)) {
      const candidate = byTitle.get(normTitle);
      // Unisci per titolo solo se non hanno ID TMDb/IMDb diversi tra loro (es. Star Trek 1966 vs 1973)
      const conflictTmdb =
        cleanTmdb && candidate.tmdbId && String(candidate.tmdbId) !== cleanTmdb;
      const conflictImdb =
        cleanImdb && candidate.imdbId && normalizeImdbId(candidate.imdbId) !== cleanImdb;
      if (!conflictTmdb && !conflictImdb) {
        existing = candidate;
      }
    }

    if (existing) {
      mergeTwoTvShows(existing, show);
      indexShowKeys(existing);
      mergedSeriesCardsCount++;
      mergedSeriesNames.add(existing.title);
    } else {
      unifiedTvShows.push(show);
      indexShowKeys(show);
    }
  }

  // Build conflict lookup structures for all unified TV shows
  const tvShowFolders = new Set();
  const episodeVideoPaths = new Set();
  for (const show of unifiedTvShows) {
    for (const f of [...(show.folderPaths || []), ...(show.folderPath ? [show.folderPath] : [])]) {
      if (!f) continue;
      const resolved = path.resolve(f).toLowerCase();
      if (resolved !== normRoot) {
        tvShowFolders.add(resolved);
      }
    }
    for (const ep of show.episodes || []) {
      if (ep.videoPath) {
        episodeVideoPaths.add(path.resolve(ep.videoPath).toLowerCase());
      }
    }
  }

  const isInsideTvShowFolder = (folderPath) => {
    if (!folderPath) return false;
    const resolved = path.resolve(folderPath).toLowerCase();
    if (resolved === normRoot) return false;
    for (const tvFolder of tvShowFolders) {
      if (resolved === tvFolder || resolved.startsWith(tvFolder + path.sep)) {
        return true;
      }
    }
    return false;
  };

  // 3. Controlla film multi-parte (es. "A come Andromeda Cd 1..5"), doppi NFO e conflitti con Serie TV
  const unifiedMovies = [];
  const movieGroupMap = new Map();
  let mergedMovieCardsCount = 0;
  let removedMovieConflictsCount = 0;

  for (const movie of rawMovies) {
    // Rimuovi template NFO fittizi come "__title__"
    if (movie.title === '__title__' || movie.imdbId === '__id__') {
      mergedMovieCardsCount++;
      continue;
    }

    // Rimuovi eventuali schede fantasma generate da `movie.nfo` o in conflitto con una Serie TV
    const nfoBase = movie.nfoPath ? path.basename(movie.nfoPath) : '';
    const videoNorm = movie.videoPath ? path.resolve(movie.videoPath).toLowerCase() : '';
    if (
      isIgnoredNfoFileName(nfoBase) ||
      (videoNorm && episodeVideoPaths.has(videoNorm)) ||
      isInsideTvShowFolder(movie.folderPath)
    ) {
      removedMovieConflictsCount++;
      if (movie.title) mergedSeriesNames.add(movie.title);
      continue;
    }

    const cleanImdb = normalizeImdbId(movie.imdbId);
    movie.imdbId = cleanImdb || movie.imdbId || '';
    const cleanTmdb = movie.tmdbId ? String(movie.tmdbId).trim() : '';
    const isRootFolder =
      path.resolve(movie.folderPath || '') === path.resolve(nasRoot);

    if (!movie.videoPaths && movie.videoPath) {
      movie.videoPaths = [movie.videoPath];
    }

    // Se è in una sottocartella dedicata e condivide cartella + (imdbId o tmdbId o titolo), unisci
    const groupKey = !isRootFolder
      ? `${(movie.folderPath || '').toLowerCase()}::${
          cleanTmdb || cleanImdb || normalizeSeriesTitle(movie.title)
        }`
      : null;

    if (groupKey && movieGroupMap.has(groupKey)) {
      const existing = movieGroupMap.get(groupKey);
      // Preferisci il titolo italiano / da .archos.nfo
      if (movie.hasArchosNfo && !existing.hasArchosNfo && movie.title) {
        existing.title = movie.title;
        existing.hasArchosNfo = true;
      }
      if (!existing.overview && movie.overview) existing.overview = movie.overview;
      if (!existing.posterPath && movie.posterPath) existing.posterPath = movie.posterPath;
      if (!existing.fanartPath && movie.fanartPath) existing.fanartPath = movie.fanartPath;
      if (!existing.videoPath && movie.videoPath) {
        existing.videoPath = movie.videoPath;
        existing.videoFileName = movie.videoFileName;
        existing.videoFormat = movie.videoFormat;
      }
      existing.videoPaths = mergeUniqueStrings(
        existing.videoPaths || (existing.videoPath ? [existing.videoPath] : []),
        movie.videoPaths || (movie.videoPath ? [movie.videoPath] : [])
      );
      if ((movie.fileTimestampMs || 0) > (existing.fileTimestampMs || 0)) {
        existing.fileTimestampMs = movie.fileTimestampMs;
        existing.fileDate = movie.fileDate;
      }
      existing.genres = mergeUniqueStrings(existing.genres, movie.genres);
      existing.directors = mergeUniqueStrings(existing.directors, movie.directors);
      existing.writers = mergeUniqueStrings(existing.writers, movie.writers);
      existing.actors = mergeActors(existing.actors, movie.actors);
      mergedMovieCardsCount++;
      mergedSeriesNames.add(existing.title);
    } else {
      unifiedMovies.push(movie);
      if (groupKey) movieGroupMap.set(groupKey, movie);
    }
  }

  const allItems = [...unifiedMovies, ...unifiedTvShows].sort((a, b) =>
    a.title.localeCompare(b.title, 'it', { sensitivity: 'base' })
  );

  const totalEpisodesCount = unifiedTvShows.reduce(
    (acc, s) => acc + (s.episodes?.length || 0),
    0
  );

  const updatedLibrary = {
    ...library,
    items: allItems,
    stats: {
      ...library.stats,
      totalItems: allItems.length,
      moviesCount: unifiedMovies.length,
      tvShowsCount: unifiedTvShows.length,
      totalEpisodesCount,
    },
  };

  return {
    library: updatedLibrary,
    report: {
      mergedSeriesCardsCount,
      mergedMovieCardsCount,
      removedMovieConflictsCount,
      totalMergedCards: mergedSeriesCardsCount + mergedMovieCardsCount,
      totalFixedCount:
        mergedSeriesCardsCount + mergedMovieCardsCount + removedMovieConflictsCount,
      mergedTitles: Array.from(mergedSeriesNames).sort((a, b) =>
        a.localeCompare(b, 'it')
      ),
      moviesCount: unifiedMovies.length,
      tvShowsCount: unifiedTvShows.length,
    },
  };
}
