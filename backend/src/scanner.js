import fs from 'node:fs/promises';
import path from 'node:path';
import { parseNfoContent, mergeNfoData } from './nfoParser.js';
import {
  VIDEO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  IGNORED_DIRS,
  MAX_SCAN_DEPTH,
  makeId,
  parseCleanFilename,
  normalizeSeriesTitle,
  isIgnoredNfoFileName,
  isSampleVideoFileName,
  stripSeasonFolders,
  extractSeasonEpisodeFromPath,
  resolveSeriesRootFolder,
} from './mediaUtils.js';
import { fixSeriesInLibrary } from './seriesFixer.js';

export { VIDEO_EXTENSIONS, parseCleanFilename };

/**
 * Normalizes a genre string so common EN/IT duplicates map cleanly or stay tidy
 */
const GENRE_NORMALIZATION = {
  action: 'Azione',
  adventure: 'Avventura',
  animation: 'Animazione',
  comedy: 'Commedia',
  crime: 'Crime',
  documentary: 'Documentario',
  drama: 'Dramma',
  family: 'Famiglia',
  fantasy: 'Fantasy',
  history: 'Storia',
  horror: 'Horror',
  music: 'Musica',
  mystery: 'Mistero',
  romance: 'Romantico',
  'science fiction': 'Fantascienza',
  'sci-fi': 'Fantascienza',
  'tv movie': 'Film TV',
  thriller: 'Thriller',
  war: 'Guerra',
  western: 'Western',
};

function normalizeGenres(genres = []) {
  const result = [];
  const seen = new Set();
  for (const g of genres) {
    const parts = g.split(/\s*&\s*/).map((s) => s.trim()).filter(Boolean);
    for (const raw of parts) {
      const mapped = GENRE_NORMALIZATION[raw.toLowerCase()] || raw;
      const key = mapped.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(mapped);
      }
    }
  }
  return result;
}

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
 * Strips `.archos.nfo` or `.nfo` to get the stem name
 */
function getNfoStem(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.archos.nfo')) {
    return {
      stem: fileName.slice(0, -'.archos.nfo'.length),
      isArchos: true,
    };
  }
  if (lower.endsWith('.nfo')) {
    return {
      stem: fileName.slice(0, -'.nfo'.length),
      isArchos: false,
    };
  }
  return null;
}

/**
 * Finds local poster, fanart, and logo images in a directory for a given stem
 */
function findLocalArtwork(stem, dirMap, parentDirMap = null, options = {}) {
  const { allowGenericFallback = true, title = '' } = options;
  const stemLower = stem.toLowerCase();
  const cleanStemLower = stemLower.replace(/-tvshow$/, '');
  const sanitizedTitleLower = title
    ? title.replace(/[<>:"/\\|?*]/g, '').trim().toLowerCase()
    : '';

  const stemCandidates = [stemLower];
  if (cleanStemLower && cleanStemLower !== stemLower) stemCandidates.push(cleanStemLower);
  if (sanitizedTitleLower && !stemCandidates.includes(sanitizedTitleLower)) {
    stemCandidates.push(sanitizedTitleLower);
  }

  const getFile = (map, candidateLower) => {
    if (!map) return null;
    return map.get(candidateLower) || null;
  };

  const posterCandidates = [];
  for (const s of stemCandidates) {
    posterCandidates.push(
      `${s}-poster.archos.jpg`,
      `${s}-poster.jpg`,
      `${s}-poster.png`,
      `${s}.archos.jpg`,
      `${s}.jpg`,
      `${s}-season01.archos.jpg`
    );
  }
  if (allowGenericFallback) {
    posterCandidates.push(
      'poster.archos.jpg',
      'poster.jpg',
      'poster.png',
      'folder.jpg',
      'cover.jpg'
    );
  }

  const fanartCandidates = [];
  for (const s of stemCandidates) {
    fanartCandidates.push(
      `${s}-fanart.archos.jpg`,
      `${s}-backdrop.jpg`,
      `${s}-fanart.jpg`,
      `${s}-landscape.jpg`
    );
  }
  if (allowGenericFallback) {
    fanartCandidates.push('fanart.archos.jpg', 'fanart.jpg', 'backdrop.jpg', 'landscape.jpg');
  }

  const logoCandidates = [];
  for (const s of stemCandidates) {
    logoCandidates.push(`${s}-logo.png`);
  }
  if (allowGenericFallback) {
    logoCandidates.push('logo.png', 'clearlogo.png');
  }

  let posterPath = null;
  for (const c of posterCandidates) {
    posterPath = getFile(dirMap, c) || getFile(parentDirMap, c);
    if (posterPath) break;
  }

  let fanartPath = null;
  for (const c of fanartCandidates) {
    fanartPath = getFile(dirMap, c) || getFile(parentDirMap, c);
    if (fanartPath) break;
  }

  let logoPath = null;
  for (const c of logoCandidates) {
    logoPath = getFile(dirMap, c) || getFile(parentDirMap, c);
    if (logoPath) break;
  }

  // Fallback for dedicated single-item folders: pick any *-poster.archos.jpg or *-fanart.archos.jpg
  if (allowGenericFallback && !posterPath && dirMap) {
    for (const [nameLower, fullPath] of dirMap.entries()) {
      if (nameLower.endsWith('-poster.archos.jpg') || nameLower.endsWith('-poster.jpg')) {
        posterPath = fullPath;
        break;
      }
    }
  }
  if (allowGenericFallback && !fanartPath && dirMap) {
    for (const [nameLower, fullPath] of dirMap.entries()) {
      if (
        nameLower.endsWith('-fanart.archos.jpg') ||
        nameLower.endsWith('-backdrop.jpg') ||
        nameLower.endsWith('-fanart.jpg')
      ) {
        fanartPath = fullPath;
        break;
      }
    }
  }

  return { posterPath, fanartPath, logoPath };
}

/**
 * Finds the matching video file for a stem in a directory
 */
function findVideoFile(stem, videoFilesInDir) {
  if (!videoFilesInDir || videoFilesInDir.length === 0) return null;
  const stemLower = stem.toLowerCase();
  for (const vf of videoFilesInDir) {
    const ext = path.extname(vf.name);
    const vfStem = vf.name.slice(0, -ext.length).toLowerCase();
    if (vfStem === stemLower) {
      return vf;
    }
  }
  if (videoFilesInDir.length === 1) {
    return videoFilesInDir[0];
  }
  return null;
}

/**
 * Scans the NAS Movies root folder and builds the normalized library of movies and TV shows.
 */
export async function scanNasDirectory(nasRoot, onProgress = () => {}, options = {}) {
  const { autoFix = true } = options;
  const startTime = Date.now();
  const dirFileMaps = new Map(); // dirPath -> Map<lowerFileName, fullPath>
  const dirVideoFiles = new Map(); // dirPath -> Array<{ name, fullPath }>
  const nfoGroups = new Map(); // `${dirPath}::${stemLower}` -> { dirPath, stem, archosPath, stdPath }

  let scannedDirs = 0;
  let totalNfoFiles = 0;

  async function walk(currentDir, depth = 0) {
    if (depth > MAX_SCAN_DEPTH) return;
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    scannedDirs++;
    if (scannedDirs % 25 === 0) {
      onProgress({
        phase: 'walking',
        scannedDirs,
        totalNfoFiles,
        message: `Esplorazione cartelle (${scannedDirs} cartelle, ${totalNfoFiles} file .nfo trovati)...`,
      });
    }

    const fileMap = new Map();
    const videos = [];
    const subDirs = [];

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name.toLowerCase()) && !entry.name.startsWith('.')) {
          subDirs.push(fullPath);
        }
        continue;
      }

      if (!entry.isFile()) continue;
      const lowerName = entry.name.toLowerCase();
      if (lowerName.startsWith('.')) continue;

      const ext = path.extname(lowerName);

      if (IMAGE_EXTENSIONS.has(ext)) {
        fileMap.set(lowerName, fullPath);
      } else if (VIDEO_EXTENSIONS.has(ext) && !isSampleVideoFileName(entry.name)) {
        videos.push({ name: entry.name, fullPath, ext: ext.slice(1).toUpperCase() });
      } else if (lowerName.endsWith('.nfo')) {
        // Ignore generic `movie.nfo` everywhere (`*.archos.nfo` already holds movie/series metadata)
        if (isIgnoredNfoFileName(lowerName)) continue;

        totalNfoFiles++;
        const info = getNfoStem(entry.name);
        if (info) {
          const groupKey = `${currentDir}::${info.stem.toLowerCase()}`;
          let group = nfoGroups.get(groupKey);
          if (!group) {
            group = {
              dirPath: currentDir,
              stem: info.stem,
              archosPath: null,
              stdPath: null,
            };
            nfoGroups.set(groupKey, group);
          }
          if (info.isArchos) {
            group.archosPath = fullPath;
            group.stem = info.stem; // Keep casing from archos file
          } else {
            group.stdPath = fullPath;
          }
        }
      }
    }

    dirFileMaps.set(currentDir, fileMap);
    dirVideoFiles.set(currentDir, videos);

    const CONCURRENCY = 8;
    for (let i = 0; i < subDirs.length; i += CONCURRENCY) {
      const chunk = subDirs.slice(i, i + CONCURRENCY);
      await Promise.all(chunk.map((d) => walk(d, depth + 1)));
    }
  }

  onProgress({
    phase: 'walking',
    scannedDirs: 0,
    totalNfoFiles: 0,
    message: `Avvio scansione di ${nasRoot}...`,
  });

  await walk(nasRoot, 0);

  const groupsArray = Array.from(nfoGroups.values());
  const parsedEntries = [];
  const knownShowRoots = new Map(); // resolvedLower -> canonicalPath (excluding nasRoot)
  const episodeVideoPaths = new Set(); // resolvedLower video path

  const resolvedRoot = path.resolve(nasRoot);
  const resolvedRootLower = resolvedRoot.toLowerCase();

  let processedGroups = 0;
  const PARSE_CONCURRENCY = 20;

  // PASS 1: Parse all NFO groups and collect confirmed TV series roots & episode video paths
  for (let i = 0; i < groupsArray.length; i += PARSE_CONCURRENCY) {
    const batch = groupsArray.slice(i, i + PARSE_CONCURRENCY);
    const batchResults = await Promise.all(
      batch.map(async (group) => {
        let archosParsed = null;
        let stdParsed = null;

        if (group.archosPath) {
          try {
            const raw = await fs.readFile(group.archosPath, 'utf8');
            archosParsed = parseNfoContent(raw);
          } catch {
            // ignore read error
          }
        }
        if (group.stdPath) {
          try {
            const raw = await fs.readFile(group.stdPath, 'utf8');
            stdParsed = parseNfoContent(raw);
          } catch {
            // ignore read error
          }
        }

        const kind = archosParsed?.kind || stdParsed?.kind;
        if (!kind) return null;

        const merged = mergeNfoData(archosParsed?.data, stdParsed?.data);
        merged.genres = normalizeGenres(merged.genres);

        const isRootDir = path.resolve(group.dirPath).toLowerCase() === resolvedRootLower;
        const videosInDir = dirVideoFiles.get(group.dirPath) || [];
        let videoFile = null;
        if (!isRootDir) {
          videoFile = findVideoFile(group.stem, videosInDir);
        } else {
          const stemLower = group.stem.toLowerCase();
          videoFile =
            videosInDir.find((v) => {
              const ext = path.extname(v.name);
              return v.name.slice(0, -ext.length).toLowerCase() === stemLower;
            }) || null;
        }

        const nfoFilePath = group.archosPath || group.stdPath;
        let fileTimestampMs = 0;
        if (kind !== 'tvshow' && videoFile?.fullPath) {
          try {
            const st = await fs.stat(videoFile.fullPath);
            fileTimestampMs = Math.round(st.mtimeMs || st.birthtimeMs || 0);
          } catch {
            // ignore stat error
          }
        }
        const fileDate = fileTimestampMs > 0 ? new Date(fileTimestampMs).toISOString() : '';

        return {
          group,
          kind,
          merged,
          videoFile,
          nfoFilePath,
          hasArchosNfo: Boolean(group.archosPath),
          fileTimestampMs,
          fileDate,
        };
      })
    );

    for (const item of batchResults) {
      if (!item) continue;
      parsedEntries.push(item);

      if (item.kind === 'tvshow' || item.kind === 'episodedetails') {
        const candidateRoot = stripSeasonFolders(nasRoot, item.group.dirPath);
        const candidateLower = path.resolve(candidateRoot).toLowerCase();
        if (candidateLower !== resolvedRootLower && !knownShowRoots.has(candidateLower)) {
          knownShowRoots.set(candidateLower, candidateRoot);
        }
        if (item.kind === 'episodedetails' && item.videoFile?.fullPath) {
          episodeVideoPaths.add(path.resolve(item.videoFile.fullPath).toLowerCase());
        }
      }
    }

    processedGroups += batch.length;
    if (processedGroups % 100 === 0 || processedGroups === groupsArray.length) {
      onProgress({
        phase: 'parsing',
        processedGroups,
        totalGroups: groupsArray.length,
        message: `Analisi file .nfo (${processedGroups}/${groupsArray.length})...`,
      });
    }
  }

  // PASS 2: Classify entries cleanly using confirmed series subtrees
  const movies = [];
  const tvShowsMap = new Map(); // showKey -> tvShow object
  const orphanEpisodes = [];

  // Count primary items (movie + tvshow) per directory so shared folders don't bleed generic artwork
  const dirPrimaryItemCount = new Map();
  for (const entry of parsedEntries) {
    if (entry.kind === 'movie' || entry.kind === 'tvshow') {
      const key = path.resolve(entry.group.dirPath).toLowerCase();
      dirPrimaryItemCount.set(key, (dirPrimaryItemCount.get(key) || 0) + 1);
    }
  }

  const canUseGenericArtwork = (dirPath) => {
    const key = path.resolve(dirPath).toLowerCase();
    if (key === resolvedRootLower) return false;
    return (dirPrimaryItemCount.get(key) || 0) <= 1;
  };

  const isInsideKnownShowRoot = (dirPath) => {
    const norm = path.resolve(dirPath).toLowerCase();
    if (norm === resolvedRootLower) return false;
    let cur = norm;
    while (cur !== resolvedRootLower) {
      if (knownShowRoots.has(cur)) return true;
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
    return false;
  };

  for (const entry of parsedEntries) {
    const { group, kind, merged, videoFile, nfoFilePath, hasArchosNfo, fileTimestampMs, fileDate } =
      entry;

    if (kind === 'movie') {
      // Conflict guard: skip `<movie>` NFOs whose video belongs to an episode or sitting inside a TV series subtree
      if (
        videoFile?.fullPath &&
        episodeVideoPaths.has(path.resolve(videoFile.fullPath).toLowerCase())
      ) {
        continue;
      }
      if (isInsideKnownShowRoot(group.dirPath)) {
        continue;
      }

      const dirMap = dirFileMaps.get(group.dirPath);
      const allowGeneric = canUseGenericArtwork(group.dirPath);
      const { posterPath, fanartPath, logoPath } = findLocalArtwork(group.stem, dirMap, null, {
        allowGenericFallback: allowGeneric,
        title: merged.title,
      });
      const fallback = parseCleanFilename(group.stem);
      const title = merged.title || fallback.title;
      const year = merged.year || fallback.year;

      let movieTimestampMs = fileTimestampMs;
      let movieFileDate = fileDate;
      if (movieTimestampMs === 0 && allowGeneric) {
        const dirVideos = dirVideoFiles.get(group.dirPath) || [];
        let maxTs = 0;
        for (const vf of dirVideos) {
          try {
            const st = await fs.stat(vf.fullPath);
            const ts = Math.round(st.mtimeMs || st.birthtimeMs || 0);
            if (ts > maxTs) maxTs = ts;
          } catch {
            // ignore stat error
          }
        }
        if (maxTs > 0) {
          movieTimestampMs = maxTs;
          movieFileDate = new Date(maxTs).toISOString();
        }
      }

      movies.push({
        id: makeId(`movie::${nfoFilePath}`),
        type: 'movie',
        title,
        originalTitle: merged.originalTitle || '',
        tagline: merged.tagline || '',
        overview: merged.overview || '',
        rating: merged.rating,
        criticRating: merged.criticRating,
        year,
        premiered: merged.premiered || '',
        runtime: merged.runtime,
        mpaa: merged.mpaa || '',
        imdbId: merged.imdbId || '',
        tmdbId: merged.tmdbId || '',
        directors: merged.directors || [],
        writers: merged.writers || [],
        genres: merged.genres || [],
        studios: merged.studios || [],
        countries: merged.countries || [],
        tags: merged.tags || [],
        actors: merged.actors || [],
        trailers: merged.trailers || [],
        posterPath: posterPath || '',
        fanartPath: fanartPath || '',
        logoPath: logoPath || '',
        remotePoster: merged.remotePoster || '',
        remoteFanart: merged.remoteFanart || '',
        folderPath: group.dirPath,
        nfoPath: nfoFilePath,
        hasArchosNfo,
        videoPath: videoFile?.fullPath || '',
        videoPaths: videoFile?.fullPath ? [videoFile.fullPath] : [],
        videoFileName: videoFile?.name || '',
        videoFormat: videoFile?.ext || '',
        dateAdded: merged.dateAdded || '',
        fileTimestampMs: movieTimestampMs,
        fileDate: movieFileDate,
      });
    } else if (kind === 'tvshow') {
      const showRoot = resolveSeriesRootFolder(nasRoot, group.dirPath, knownShowRoots);
      const isLooseInRoot = path.resolve(showRoot).toLowerCase() === resolvedRootLower;

      const dirMap = dirFileMaps.get(group.dirPath);
      const rootDirMap = showRoot !== group.dirPath ? dirFileMaps.get(showRoot) : null;
      const { posterPath, fanartPath, logoPath } = findLocalArtwork(
        group.stem,
        dirMap,
        rootDirMap,
        {
          allowGenericFallback: !isLooseInRoot && canUseGenericArtwork(group.dirPath),
          title: merged.title,
        }
      );

      const cleanStem = group.stem.replace(/-tvshow$/i, '');
      const fallback = parseCleanFilename(cleanStem);
      const title = merged.title || fallback.title;
      const showKey = isLooseInRoot
        ? `root::${normalizeSeriesTitle(title) || cleanStem.toLowerCase()}`
        : path.resolve(showRoot).toLowerCase();

      const existing = tvShowsMap.get(showKey);
      if (!existing) {
        tvShowsMap.set(showKey, {
          id: makeId(`tvshow::${isLooseInRoot ? showKey : showRoot}`),
          type: 'tvshow',
          title,
          originalTitle: merged.originalTitle || '',
          tagline: merged.tagline || '',
          overview: merged.overview || '',
          rating: merged.rating,
          criticRating: merged.criticRating,
          year: merged.year || fallback.year,
          premiered: merged.premiered || '',
          runtime: merged.runtime,
          mpaa: merged.mpaa || '',
          imdbId: merged.imdbId || '',
          tmdbId: merged.tmdbId || '',
          directors: merged.directors || [],
          writers: merged.writers || [],
          genres: merged.genres || [],
          studios: merged.studios || [],
          countries: merged.countries || [],
          tags: merged.tags || [],
          actors: merged.actors || [],
          trailers: merged.trailers || [],
          posterPath: posterPath || '',
          fanartPath: fanartPath || '',
          logoPath: logoPath || '',
          remotePoster: merged.remotePoster || '',
          remoteFanart: merged.remoteFanart || '',
          folderPath: showRoot,
          folderPaths: [showRoot],
          nfoPath: nfoFilePath,
          hasArchosNfo,
          dateAdded: merged.dateAdded || '',
          fileTimestampMs: 0,
          fileDate: '',
          episodes: [],
        });
      } else {
        // Complete merge across multiple tvshow NFOs (preferring .archos.nfo)
        existing.folderPaths = mergeUniqueStrings(existing.folderPaths, [showRoot, group.dirPath]);
        if (hasArchosNfo && !existing.hasArchosNfo) {
          if (title) existing.title = title;
          if (merged.overview) existing.overview = merged.overview;
          existing.nfoPath = nfoFilePath;
          existing.hasArchosNfo = true;
        } else if (
          (!existing.overview || existing.overview.length < (merged.overview || '').length) &&
          merged.overview
        ) {
          existing.overview = merged.overview;
        }
        if (!existing.originalTitle && merged.originalTitle)
          existing.originalTitle = merged.originalTitle;
        if (!existing.tagline && merged.tagline) existing.tagline = merged.tagline;
        if (!existing.rating && merged.rating) existing.rating = merged.rating;
        if (!existing.criticRating && merged.criticRating)
          existing.criticRating = merged.criticRating;
        if (!existing.year && (merged.year || fallback.year))
          existing.year = merged.year || fallback.year;
        if (!existing.premiered && merged.premiered) existing.premiered = merged.premiered;
        if (!existing.runtime && merged.runtime) existing.runtime = merged.runtime;
        if (!existing.mpaa && merged.mpaa) existing.mpaa = merged.mpaa;
        if (!existing.imdbId && merged.imdbId) existing.imdbId = merged.imdbId;
        if (!existing.tmdbId && merged.tmdbId) existing.tmdbId = merged.tmdbId;
        if (!existing.posterPath && posterPath) existing.posterPath = posterPath;
        if (!existing.fanartPath && fanartPath) existing.fanartPath = fanartPath;
        if (!existing.logoPath && logoPath) existing.logoPath = logoPath;
        if (!existing.remotePoster && merged.remotePoster)
          existing.remotePoster = merged.remotePoster;
        if (!existing.remoteFanart && merged.remoteFanart)
          existing.remoteFanart = merged.remoteFanart;
        if (!existing.dateAdded && merged.dateAdded) existing.dateAdded = merged.dateAdded;

        existing.directors = mergeUniqueStrings(existing.directors, merged.directors);
        existing.writers = mergeUniqueStrings(existing.writers, merged.writers);
        existing.genres = mergeUniqueStrings(existing.genres, merged.genres);
        existing.studios = mergeUniqueStrings(existing.studios, merged.studios);
        existing.countries = mergeUniqueStrings(existing.countries, merged.countries);
        existing.tags = mergeUniqueStrings(existing.tags, merged.tags);
        existing.trailers = mergeUniqueStrings(existing.trailers, merged.trailers);
        existing.actors = mergeActors(existing.actors, merged.actors);
      }
    } else if (kind === 'episodedetails') {
      const showRoot = resolveSeriesRootFolder(nasRoot, group.dirPath, knownShowRoots);
      const isLooseInRoot = path.resolve(showRoot).toLowerCase() === resolvedRootLower;

      const dirMap = dirFileMaps.get(group.dirPath);
      const rootDirMap = showRoot !== group.dirPath ? dirFileMaps.get(showRoot) : null;
      const { posterPath, fanartPath } = findLocalArtwork(group.stem, dirMap, rootDirMap, {
        allowGenericFallback: !isLooseInRoot && canUseGenericArtwork(group.dirPath),
        title: merged.showTitle,
      });

      // Recover season/episode from filename/folder if missing from XML
      const pathEpInfo = extractSeasonEpisodeFromPath(videoFile?.fullPath || nfoFilePath);
      const parsedFromStem = parseCleanFilename(pathEpInfo.rawShowPart || group.stem);
      const showTitleGuess = merged.showTitle || parsedFromStem.title;

      const showKey = isLooseInRoot
        ? `root::${normalizeSeriesTitle(showTitleGuess) || group.stem.toLowerCase()}`
        : path.resolve(showRoot).toLowerCase();

      const effectiveSeason =
        merged.season !== null && merged.season !== undefined
          ? merged.season
          : pathEpInfo.season ?? 1;
      const effectiveEpisode =
        merged.episode !== null && merged.episode !== undefined && merged.episode > 0
          ? merged.episode
          : pathEpInfo.episode ?? 0;

      orphanEpisodes.push({
        showKey,
        showRoot,
        isLooseInRoot,
        dirPath: group.dirPath,
        stem: group.stem,
        nfoPath: nfoFilePath,
        hasArchosNfo,
        posterPath,
        fanartPath,
        videoFile,
        fileTimestampMs,
        fileDate,
        season: effectiveSeason,
        episode: effectiveEpisode,
        showTitleGuess,
        merged,
      });
    }
  }

  // Attach episodes to TV shows (creating synthetic TV show entries if a folder only had episode NFOs)
  for (const ep of orphanEpisodes) {
    let show = tvShowsMap.get(ep.showKey);
    if (!show) {
      const folderName = path.basename(ep.showRoot);
      const fallback = parseCleanFilename(folderName);
      const title = ep.merged.showTitle || (ep.isLooseInRoot ? ep.showTitleGuess : '') || fallback.title;
      show = {
        id: makeId(`tvshow::${ep.isLooseInRoot ? ep.showKey : ep.showRoot}`),
        type: 'tvshow',
        title,
        originalTitle: '',
        tagline: '',
        overview: '',
        rating: ep.merged.rating,
        criticRating: null,
        year: ep.merged.year || fallback.year,
        premiered: ep.merged.premiered || '',
        runtime: ep.merged.runtime,
        mpaa: ep.merged.mpaa || '',
        imdbId: ep.merged.imdbId || '',
        tmdbId: '',
        directors: [],
        writers: [],
        genres: ep.merged.genres || [],
        studios: ep.merged.studios || [],
        countries: [],
        tags: [],
        actors: [],
        trailers: [],
        posterPath: ep.posterPath || '',
        fanartPath: ep.fanartPath || '',
        logoPath: '',
        remotePoster: ep.merged.remotePoster || '',
        remoteFanart: ep.merged.remoteFanart || '',
        folderPath: ep.showRoot,
        folderPaths: [ep.showRoot],
        nfoPath: ep.nfoPath,
        hasArchosNfo: Boolean(ep.hasArchosNfo),
        dateAdded: '',
        fileTimestampMs: ep.fileTimestampMs || 0,
        fileDate: ep.fileDate || '',
        episodes: [],
      };
      tvShowsMap.set(ep.showKey, show);
    } else {
      show.folderPaths = mergeUniqueStrings(show.folderPaths, [ep.showRoot]);
      if (ep.hasArchosNfo) show.hasArchosNfo = true;
    }

    for (const d of ep.merged.directors || []) {
      if (!show.directors.some((x) => x.toLowerCase() === d.toLowerCase())) {
        show.directors.push(d);
      }
    }
    for (const w of ep.merged.writers || []) {
      if (!show.writers.some((x) => x.toLowerCase() === w.toLowerCase())) {
        show.writers.push(w);
      }
    }
    for (const a of (ep.merged.actors || []).slice(0, 8)) {
      if (!show.actors.some((x) => x.name.toLowerCase() === a.name.toLowerCase())) {
        show.actors.push(a);
      }
    }
    if (!show.posterPath && ep.posterPath) show.posterPath = ep.posterPath;
    if (!show.fanartPath && ep.fanartPath) show.fanartPath = ep.fanartPath;
    if (!show.year && ep.merged.year) show.year = ep.merged.year;
    if ((ep.fileTimestampMs || 0) > (show.fileTimestampMs || 0)) {
      show.fileTimestampMs = ep.fileTimestampMs;
      show.fileDate = ep.fileDate;
    }

    show.episodes.push({
      id: makeId(`ep::${ep.nfoPath}`),
      title: ep.merged.title || ep.stem,
      season: ep.season ?? 1,
      episode: ep.episode ?? 0,
      overview: ep.merged.overview || '',
      rating: ep.merged.rating,
      aired: ep.merged.premiered || '',
      runtime: ep.merged.runtime,
      directors: ep.merged.directors || [],
      writers: ep.merged.writers || [],
      videoPath: ep.videoFile?.fullPath || '',
      videoFileName: ep.videoFile?.name || '',
      nfoPath: ep.nfoPath,
      fileTimestampMs: ep.fileTimestampMs || 0,
      fileDate: ep.fileDate || '',
    });
  }

  const tvShows = [];
  for (const show of tvShowsMap.values()) {
    show.episodes.sort((a, b) => {
      if (a.season !== b.season) return a.season - b.season;
      return a.episode - b.episode;
    });
    const seasonsSet = new Set(show.episodes.map((e) => e.season).filter((s) => s > 0));
    show.seasonCount = seasonsSet.size || (show.episodes.length > 0 ? 1 : 0);
    show.episodeCount = show.episodes.length;

    if ((show.fileTimestampMs || 0) === 0 && show.folderPath) {
      const showFolderLower = path.resolve(show.folderPath).toLowerCase();
      if (showFolderLower !== resolvedRootLower) {
        let maxTs = 0;
        for (const [d, vids] of dirVideoFiles.entries()) {
          if (!vids || vids.length === 0) continue;
          const dLower = path.resolve(d).toLowerCase();
          const belongsToShow =
            dLower === showFolderLower ||
            (dLower.startsWith(showFolderLower + path.sep) &&
              path.resolve(stripSeasonFolders(nasRoot, d)).toLowerCase() === showFolderLower);
          if (!belongsToShow) continue;
          for (const vf of vids) {
            try {
              const st = await fs.stat(vf.fullPath);
              const ts = Math.round(st.mtimeMs || st.birthtimeMs || 0);
              if (ts > maxTs) maxTs = ts;
            } catch {
              // ignore stat error
            }
          }
        }
        if (maxTs > 0) {
          show.fileTimestampMs = maxTs;
          show.fileDate = new Date(maxTs).toISOString();
        }
      }
    }

    tvShows.push(show);
  }

  const allItems = [...movies, ...tvShows].sort((a, b) =>
    a.title.localeCompare(b.title, 'it', { sensitivity: 'base' })
  );

  let finalLibrary = {
    scannedAt: new Date().toISOString(),
    nasRoot,
    timestampSource: 'video',
    durationMs: Date.now() - startTime,
    stats: {
      totalItems: allItems.length,
      moviesCount: movies.length,
      tvShowsCount: tvShows.length,
      totalEpisodesCount: orphanEpisodes.length,
      totalNfoFiles,
    },
    items: allItems,
  };

  let fixReport = null;
  if (autoFix) {
    const fixed = await fixSeriesInLibrary(finalLibrary);
    finalLibrary = fixed.library;
    fixReport = fixed.report;
  }

  const durationMs = Date.now() - startTime;
  finalLibrary.durationMs = durationMs;
  if (fixReport) {
    finalLibrary.fixReport = fixReport;
  }

  onProgress({
    phase: 'done',
    totalItems: finalLibrary.stats.totalItems,
    moviesCount: finalLibrary.stats.moviesCount,
    tvShowsCount: finalLibrary.stats.tvShowsCount,
    durationMs,
    message: `Scansione completata in ${(durationMs / 1000).toFixed(1)}s: ${finalLibrary.stats.moviesCount} film e ${finalLibrary.stats.tvShowsCount} serie TV.`,
  });

  return finalLibrary;
}
