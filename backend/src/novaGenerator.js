import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNfoContent } from './nfoParser.js';
import {
  VIDEO_EXTENSIONS,
  IGNORED_DIRS,
  MAX_SCAN_DEPTH,
  parseCleanFilename,
  resolveSeriesRootFolder,
  stripSeasonFolders,
  extractSeasonEpisodeFromPath,
  isIgnoredNfoFileName,
  isSampleVideoFileName,
  isSeasonSubfolderOfParent,
  stripMediaExtension,
} from './mediaUtils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Ricarica dinamicamente TMDB_API_KEY e TMDB_READ_ACCESS_TOKEN dai file .env
 * così modifiche al file .env vengono applicate anche senza riavviare il server.
 */
export function getTmdbCredentials() {
  for (const envCandidate of [
    path.resolve(__dirname, '..', '..', '.env'),
    path.resolve(__dirname, '..', '.env'),
  ]) {
    try {
      if (fsSync.existsSync(envCandidate)) {
        const raw = fsSync.readFileSync(envCandidate, 'utf8');
        for (const line of raw.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const eqIdx = trimmed.indexOf('=');
          if (eqIdx === -1) continue;
          const key = trimmed.slice(0, eqIdx).trim();
          const val = trimmed
            .slice(eqIdx + 1)
            .trim()
            .replace(/^['"]|['"]$/g, '');
          if ((key === 'TMDB_API_KEY' || key === 'TMDB_READ_ACCESS_TOKEN') && val) {
            process.env[key] = val;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  const apiKey = (process.env.TMDB_API_KEY || '').trim();
  const readAccessToken = (
    process.env.TMDB_READ_ACCESS_TOKEN ||
    process.env.TMDB_BEARER_TOKEN ||
    ''
  ).trim();

  return {
    apiKey,
    readAccessToken,
    configured: Boolean(apiKey || readAccessToken),
  };
}

/**
 * Parsifica in modo sicuro un numero di stagione preservando 0 (Specials).
 */
export function parseSeasonNumber(value, fallback = 1) {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : fallback;
}

function normalizeStringArray(value) {
  if (Array.isArray(value)) {
    return Array.from(new Set(value.map((x) => String(x || '').trim()).filter(Boolean)));
  }
  if (typeof value === 'string') {
    return Array.from(
      new Set(
        value
          .split(/[\r\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
  }
  return [];
}

function normalizeActorsList(value) {
  const out = [];
  const seen = new Set();
  const pushActor = (name, role = '') => {
    const cleanName = String(name || '').trim();
    if (!cleanName) return;
    const key = cleanName.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ name: cleanName, role: String(role || '').trim() });
  };

  if (Array.isArray(value)) {
    for (const a of value) {
      if (typeof a === 'string') {
        const m = a.match(/^(.+?)(?:\s*[-–]\s*|\s*\()([^)]+)\)?$/);
        if (m) pushActor(m[1], m[2]);
        else pushActor(a, '');
      } else if (a && typeof a === 'object') {
        pushActor(a.name, a.role || '');
      }
    }
  } else if (typeof value === 'string') {
    for (const line of value.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const m = trimmed.match(/^(.+?)(?:\s+[-–]\s+|\s*\()([^)]+)\)?$/);
      if (m) pushActor(m[1], m[2]);
      else pushActor(trimmed, '');
    }
  }
  return out;
}

/**
 * Normalizza i campi inseriti manualmente dall'utente per generare un file .archos.nfo completo e valido.
 */
export function normalizeManualMeta(raw = {}) {
  const title = String(raw.title || '').trim();
  const originalTitle = String(raw.originalTitle || '').trim();
  const tagline = String(raw.tagline || '').trim();
  const showTitle = String(raw.showTitle || '').trim();
  const yearNum = raw.year !== undefined && raw.year !== null && raw.year !== '' ? parseInt(String(raw.year), 10) : null;
  const year = Number.isFinite(yearNum) && yearNum > 1880 ? yearNum : null;
  const premiered = String(raw.premiered || '').trim();
  const aired = String(raw.aired || premiered || '').trim();
  const ratingNum = raw.rating !== undefined && raw.rating !== null && raw.rating !== '' ? parseFloat(String(raw.rating)) : null;
  const rating = Number.isFinite(ratingNum) && ratingNum > 0 ? Math.round(ratingNum * 10) / 10 : null;
  const runtimeNum = raw.runtime !== undefined && raw.runtime !== null && raw.runtime !== '' ? parseInt(String(raw.runtime), 10) : null;
  const runtime = Number.isFinite(runtimeNum) && runtimeNum > 0 ? runtimeNum : null;
  const mpaa = String(raw.mpaa || '').trim();
  const synopsis = String(raw.outline || raw.plot || raw.overview || '').trim();
  const imdbId = String(raw.imdbId || '').trim();
  const tmdbId = String(raw.tmdbId || '').trim();
  const posterUrl = String(raw.posterUrl || '').trim();
  const backdropUrl = String(raw.backdropUrl || '').trim();
  const posters = Array.isArray(raw.posters) && raw.posters.length > 0 ? raw.posters : posterUrl ? [posterUrl] : [];
  const backdrops =
    Array.isArray(raw.backdrops) && raw.backdrops.length > 0 ? raw.backdrops : backdropUrl ? [backdropUrl] : [];

  return {
    title,
    originalTitle,
    tagline,
    showTitle,
    year,
    premiered,
    aired,
    rating,
    runtime,
    mpaa,
    outline: synopsis,
    plot: synopsis,
    overview: synopsis,
    imdbId,
    tmdbId,
    directors: normalizeStringArray(raw.directors),
    writers: normalizeStringArray(raw.writers),
    genres: normalizeStringArray(raw.genres),
    studios: normalizeStringArray(raw.studios),
    actors: normalizeActorsList(raw.actors),
    posterUrl,
    backdropUrl,
    posters,
    backdrops,
    season: raw.season !== undefined ? parseSeasonNumber(raw.season, 1) : undefined,
    episode: raw.episode !== undefined && raw.episode !== '' ? Number(raw.episode) || 1 : undefined,
  };
}

const HTTP_TIMEOUT_MS = 15000;

/**
 * Esegue una richiesta alle API v3 di TMDb usando Read Access Token (Bearer) o API Key
 */
async function tmdbFetch(endpoint, queryParams = {}) {
  const { apiKey, readAccessToken, configured } = getTmdbCredentials();
  if (!configured) {
    throw new Error(
      'Credenziali TMDb mancanti. Inserisci TMDB_API_KEY o TMDB_READ_ACCESS_TOKEN nel file .env'
    );
  }

  const url = new URL(`https://api.themoviedb.org/3${endpoint}`);
  for (const [k, v] of Object.entries(queryParams)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }

  const headers = {
    Accept: 'application/json',
  };

  if (readAccessToken) {
    headers.Authorization = `Bearer ${readAccessToken}`;
  } else if (apiKey) {
    url.searchParams.set('api_key', apiKey);
  }

  const res = await fetch(url.toString(), {
    headers,
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Errore TMDb (${res.status}): ${errText || res.statusText}`);
  }
  return res.json();
}

/**
 * Estrae informazioni di episodio (SxxExx, 1x02, Cd X di Y, Season/01) o di film dal nome del file e cartella
 */
export function analyzeVideoFilename(
  videoPath,
  nasRoot,
  existingTvShows = [],
  diskSeriesContext = null
) {
  const fileName = path.basename(videoPath);
  const ext = path.extname(fileName);
  const stem = fileName.slice(0, -ext.length);
  const dirPath = path.dirname(videoPath);

  const epMatch = extractSeasonEpisodeFromPath(videoPath);

  // Cerca se la cartella appartiene già a una Serie TV indicizzata.
  // Confronto per confini di cartella; la radice del NAS non identifica mai una serie.
  // Vince la cartella più specifica (più lunga).
  const knownRoots = new Set();
  for (const s of existingTvShows) {
    for (const f of [...(s.folderPaths || []), ...(s.folderPath ? [s.folderPath] : [])]) {
      if (f) knownRoots.add(path.resolve(f).toLowerCase());
    }
  }
  if (diskSeriesContext?.seriesFolder) {
    knownRoots.add(path.resolve(diskSeriesContext.seriesFolder).toLowerCase());
  }

  const seriesFolder = resolveSeriesRootFolder(nasRoot, dirPath, knownRoots);
  const norm = (p) => path.resolve(p).toLowerCase();
  const rootNorm = norm(nasRoot);
  const dirNorm = norm(dirPath);
  const seriesNorm = norm(seriesFolder);
  let matchingShow = null;
  let bestLen = -1;
  for (const s of existingTvShows) {
    for (const f of [...(s.folderPaths || []), ...(s.folderPath ? [s.folderPath] : [])]) {
      if (!f) continue;
      const fNorm = norm(f);
      if (fNorm === rootNorm || !fNorm.startsWith(rootNorm)) continue;
      const within = dirNorm === fNorm || dirNorm.startsWith(fNorm + path.sep);
      if ((within || fNorm === seriesNorm) && fNorm.length > bestLen) {
        matchingShow = s;
        bestLen = fNorm.length;
      }
    }
  }

  const resolvedDiskContext =
    !matchingShow &&
    diskSeriesContext &&
    (!diskSeriesContext.seriesFolder ||
      norm(diskSeriesContext.seriesFolder) !== rootNorm)
      ? diskSeriesContext
      : null;

  if (epMatch.matched || matchingShow || resolvedDiskContext) {
    const season = epMatch.season ?? 1;
    const episode = epMatch.episode ?? 1;
    const rawShowPart = epMatch.matched ? epMatch.rawShowPart : stem;
    const parsed = parseCleanFilename(rawShowPart || path.basename(seriesFolder));

    const effectiveShow = matchingShow || resolvedDiskContext;
    return {
      detectedType: 'episode',
      stem,
      fileName,
      dirPath,
      seriesFolder,
      parsedTitle: effectiveShow?.title || parsed.title,
      parsedYear: effectiveShow?.year || parsed.year,
      season,
      episode,
      matchedShow: effectiveShow
        ? {
            id: effectiveShow.id || '',
            title: effectiveShow.title,
            tmdbId: effectiveShow.tmdbId || '',
            imdbId: effectiveShow.imdbId || '',
            year: effectiveShow.year || null,
          }
        : null,
    };
  }

  // Film: usa il nome del file o della cartella dedicata
  const isRootDir = path.resolve(dirPath).toLowerCase() === rootNorm;
  const parsedFromFile = parseCleanFilename(stem);
  const parsedFromFolder = !isRootDir
    ? parseCleanFilename(path.basename(dirPath))
    : { title: '', year: null };

  return {
    detectedType: 'movie',
    stem,
    fileName,
    dirPath,
    seriesFolder,
    parsedTitle: parsedFromFile.title || parsedFromFolder.title || stem,
    parsedYear: parsedFromFile.year || parsedFromFolder.year || null,
    season: null,
    episode: null,
    matchedShow: null,
  };
}

async function detectDiskSeriesInDir(dirPath, fileMap, nasRoot) {
  // Never treat a loose *-tvshow.archos.nfo in nasRoot as the show for the entire NAS
  if (path.resolve(dirPath).toLowerCase() === path.resolve(nasRoot).toLowerCase()) {
    return null;
  }
  const tvshowCandidates = [];
  for (const [lowerName, fullPath] of fileMap.entries()) {
    if (
      lowerName.endsWith('-tvshow.archos.nfo') ||
      lowerName === 'tvshow.archos.nfo' ||
      lowerName === 'tvshow.nfo' ||
      lowerName.endsWith('-tvshow.nfo')
    ) {
      tvshowCandidates.push({ lowerName, fullPath });
    }
  }
  if (tvshowCandidates.length === 0) return null;

  // Prefer .archos.nfo over standard .nfo
  tvshowCandidates.sort((a, b) => {
    const aArchos = a.lowerName.endsWith('.archos.nfo') ? 0 : 1;
    const bArchos = b.lowerName.endsWith('.archos.nfo') ? 0 : 1;
    return aArchos - bArchos;
  });

  for (const cand of tvshowCandidates) {
    try {
      const raw = await fs.readFile(cand.fullPath, 'utf8');
      const parsed = parseNfoContent(raw);
      if (parsed?.kind === 'tvshow' && parsed.data) {
        return {
          title: parsed.data.title || parseCleanFilename(path.basename(dirPath)).title,
          tmdbId: parsed.data.tmdbId || '',
          imdbId: parsed.data.imdbId || '',
          year: parsed.data.year || null,
          seriesFolder: stripSeasonFolders(nasRoot, dirPath),
        };
      }
    } catch {
      // ignore
    }
  }
  return null;
}

/**
 * Scansiona la cartella NAS per individuare tutti i file video privi di .archos.nfo valido
 */
export async function scanUnmatchedVideos(nasRoot, libraryItems = []) {
  const unmatched = [];
  const existingTvShows = libraryItems.filter((x) => x.type === 'tvshow');

  async function walk(currentDir, depth = 0, parentDiskShow = null) {
    if (depth > MAX_SCAN_DEPTH) return;
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    const fileMap = new Map();
    const subDirs = [];
    const videos = [];

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name.toLowerCase()) && !entry.name.startsWith('.')) {
          subDirs.push(fullPath);
        }
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        fileMap.set(lower, fullPath);
        const ext = path.extname(lower);
        // Ignora file nascosti/temporanei (es. ".nome.mkv.resume") e clip sample
        if (!lower.startsWith('.') && VIDEO_EXTENSIONS.has(ext) && !isSampleVideoFileName(entry.name)) {
          videos.push({ name: entry.name, fullPath, ext });
        }
      }
    }

    // Rileva eventuale *-tvshow.archos.nfo / tvshow.nfo nella cartella corrente (es. serie non ancora indicizzata)
    const dirDiskShow = await detectDiskSeriesInDir(currentDir, fileMap, nasRoot);
    const activeDiskShow = dirDiskShow || parentDiskShow;

    for (const v of videos) {
      const stem = v.name.slice(0, -v.ext.length);
      const stemLower = stem.toLowerCase();
      const archosNfoPath = fileMap.get(`${stemLower}.archos.nfo`);
      // Ignore `movie.nfo` globally
      const rawStdNfoPath = fileMap.get(`${stemLower}.nfo`);
      const stdNfoPath =
        rawStdNfoPath && !isIgnoredNfoFileName(path.basename(rawStdNfoPath))
          ? rawStdNfoPath
          : null;

      let archosParsed = null;
      if (archosNfoPath) {
        try {
          const raw = await fs.readFile(archosNfoPath, 'utf8');
          archosParsed = parseNfoContent(raw);
        } catch {
          // ignore
        }
      }

      // .archos.nfo presente ma povero di informazioni (nessuna trama, nessun ID/anno)
      let isIncomplete = false;
      if (archosParsed) {
        const d = archosParsed.data || {};
        const noPlot = !String(d.overview || '').trim();
        const noIds = archosParsed.kind !== 'episodedetails' && !d.tmdbId && !d.imdbId && !d.year;
        isIncomplete = noPlot || noIds;
        if (!isIncomplete) continue;
      }

      // Controlla se esiste almeno un .nfo standard XML valido (es. Jellyfin/Kodi)
      let stdParsed = null;
      if (stdNfoPath) {
        try {
          const raw = await fs.readFile(stdNfoPath, 'utf8');
          stdParsed = parseNfoContent(raw);
        } catch {
          // ignore
        }
      }

      let sizeBytes = null;
      try {
        const st = await fs.stat(v.fullPath);
        sizeBytes = st.size;
      } catch {
        // ignore
      }

      const analysis = analyzeVideoFilename(
        v.fullPath,
        nasRoot,
        existingTvShows,
        activeDiskShow
      );

      // Per un .archos.nfo incompleto usa i suoi dati (titolo, anno, S/E) come base
      const baseParsed = stdParsed || archosParsed;

      unmatched.push({
        videoPath: v.fullPath,
        fileName: v.name,
        dirPath: currentDir,
        seriesFolder: analysis.seriesFolder,
        stem,
        sizeBytes,
        status: isIncomplete ? 'incomplete_nfo' : stdParsed ? 'missing_archos' : 'missing_nfo',
        hasSceneNfo: Boolean(stdNfoPath && !stdParsed),
        existingStdNfoPath: stdParsed ? stdNfoPath : '',
        existingStdData: stdParsed?.data || null,
        detectedType: baseParsed?.kind === 'episodedetails' ? 'episode' : analysis.detectedType,
        parsedTitle:
          (baseParsed?.kind === 'episodedetails'
            ? baseParsed.data.showTitle
            : baseParsed?.data?.title) || analysis.parsedTitle,
        parsedYear: baseParsed?.data?.year || analysis.parsedYear,
        season: baseParsed?.data?.season ?? analysis.season,
        episode: baseParsed?.data?.episode ?? analysis.episode,
        matchedShow: analysis.matchedShow,
      });
    }

    const CONCURRENCY = 8;
    const currentDirName = path.basename(currentDir);
    for (let i = 0; i < subDirs.length; i += CONCURRENCY) {
      const chunk = subDirs.slice(i, i + CONCURRENCY);
      await Promise.all(
        chunk.map((d) => {
          const childDiskShow =
            activeDiskShow && isSeasonSubfolderOfParent(path.basename(d), currentDirName)
              ? activeDiskShow
              : null;
          return walk(d, depth + 1, childDiskShow);
        })
      );
    }
  }

  await walk(nasRoot, 0, null);
  unmatched.sort((a, b) => a.fileName.localeCompare(b.fileName, 'it'));
  return unmatched;
}

/**
 * Ricerca film o serie TV su TMDb (in italiano con fallback inglese)
 */
export async function searchTmdb({ query, year, type = 'movie' }) {
  const endpoint = type === 'episode' || type === 'tvshow' ? '/search/tv' : '/search/movie';
  const params = {
    query,
    language: 'it-IT',
    include_adult: 'false',
  };
  if (year) {
    if (endpoint === '/search/movie') params.year = year;
    else params.first_air_date_year = year;
  }

  let data = await tmdbFetch(endpoint, params);
  // Se con l'anno non trova nulla, riprova senza filtro anno
  if ((!data.results || data.results.length === 0) && year) {
    delete params.year;
    delete params.first_air_date_year;
    data = await tmdbFetch(endpoint, params);
  }

  return (data.results || []).slice(0, 12).map((r) => {
    const releaseDate = r.release_date || r.first_air_date || '';
    const itemYear = releaseDate ? parseInt(releaseDate.slice(0, 4), 10) : null;
    return {
      tmdbId: String(r.id),
      title: r.title || r.name || '',
      originalTitle: r.original_title || r.original_name || '',
      year: itemYear,
      rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : null,
      overview: r.overview || '',
      posterUrl: r.poster_path ? `https://image.tmdb.org/t/p/w342${r.poster_path}` : '',
      backdropUrl: r.backdrop_path
        ? `https://image.tmdb.org/t/p/w1280${r.backdrop_path}`
        : '',
    };
  });
}

/**
 * Recupera i dettagli della sola Serie TV da TMDb (riutilizzabile per generazioni batch)
 */
export async function fetchTmdbShowDetails(tmdbId) {
  const showData = await tmdbFetch(`/tv/${tmdbId}`, {
    language: 'it-IT',
    append_to_response: 'credits,content_ratings,external_ids,images',
    include_image_language: 'it,en,null',
  });

  let plot = showData.overview || '';
  if (!plot) {
    const enShow = await tmdbFetch(`/tv/${tmdbId}`, { language: 'en-US' }).catch(() => null);
    if (enShow?.overview) plot = enShow.overview;
  }

  const ratingList = showData.content_ratings?.results || [];
  const mpaaEntry =
    ratingList.find((r) => r.iso_3166_1 === 'IT') ||
    ratingList.find((r) => r.iso_3166_1 === 'US') ||
    ratingList[0];

  const posters = Array.from(
    new Set(
      [
        ...(showData.poster_path ? [showData.poster_path] : []),
        ...(showData.images?.posters || []).map((p) => p.file_path),
      ].filter(Boolean)
    )
  )
    .slice(0, 10)
    .map((p) => `https://image.tmdb.org/t/p/w342${p}`);

  const backdrops = Array.from(
    new Set(
      [
        ...(showData.backdrop_path ? [showData.backdrop_path] : []),
        ...(showData.images?.backdrops || []).map((b) => b.file_path),
      ].filter(Boolean)
    )
  )
    .slice(0, 10)
    .map((b) => `https://image.tmdb.org/t/p/w1280${b}`);

  const seasonPosters = {};
  for (const s of showData.seasons || []) {
    if (typeof s?.season_number === 'number' && s.poster_path) {
      seasonPosters[s.season_number] = `https://image.tmdb.org/t/p/w342${s.poster_path}`;
    }
  }

  return {
    title: showData.name || showData.original_name || '',
    originalTitle: showData.original_name || '',
    rating: showData.vote_average ? Math.round(showData.vote_average * 10) / 10 : null,
    plot,
    mpaa: mpaaEntry?.rating || '',
    premiered: showData.first_air_date || '',
    year: showData.first_air_date ? parseInt(showData.first_air_date.slice(0, 4), 10) : null,
    tmdbId: String(showData.id),
    imdbId: showData.external_ids?.imdb_id || '',
    genres: (showData.genres || []).map((g) => g.name),
    studios: Array.from(
      new Set((showData.networks || showData.production_companies || []).map((s) => s.name).filter(Boolean))
    ),
    actors: (showData.credits?.cast || []).slice(0, 20).map((c) => ({
      name: c.name,
      role: c.character || '',
    })),
    posters,
    backdrops,
    seasonPosters,
  };
}

/**
 * Recupera i dettagli di un singolo episodio usando showMeta già scaricato
 */
export async function fetchTmdbEpisodeDetails({ tmdbId, showMeta, season = 1, episode = 1 }) {
  const safeSeason = parseSeasonNumber(season, 1);
  const safeEpisode = Number(episode) || 1;
  let epData = await tmdbFetch(`/tv/${tmdbId}/season/${safeSeason}/episode/${safeEpisode}`, {
    language: 'it-IT',
    append_to_response: 'credits,external_ids',
  }).catch(() => null);

  if (epData && !epData.overview) {
    const enEp = await tmdbFetch(`/tv/${tmdbId}/season/${safeSeason}/episode/${safeEpisode}`, {
      language: 'en-US',
    }).catch(() => null);
    if (enEp?.overview) epData.overview = enEp.overview;
  }

  const epDirectors = Array.from(
    new Set(
      (epData?.crew || [])
        .filter((c) => c.job === 'Director')
        .map((c) => c.name)
        .filter(Boolean)
    )
  );
  const epWriters = Array.from(
    new Set(
      (epData?.crew || [])
        .filter((c) => c.department === 'Writing' || ['Writer', 'Screenplay', 'Teleplay'].includes(c.job))
        .map((c) => c.name)
        .filter(Boolean)
    )
  );

  const epActors = [];
  const seenActors = new Set();
  for (const a of [
    ...(showMeta.actors || []),
    ...((epData?.guest_stars || []).slice(0, 15).map((g) => ({
      name: g.name,
      role: g.character || '',
    }))),
  ]) {
    if (!a?.name) continue;
    const key = a.name.toLowerCase();
    if (!seenActors.has(key)) {
      seenActors.add(key);
      epActors.push(a);
    }
  }

  return {
    title: epData?.name || `Episodio ${safeEpisode}`,
    showTitle: showMeta.title,
    rating: epData?.vote_average
      ? Math.round(epData.vote_average * 10) / 10
      : showMeta.rating,
    season: safeSeason,
    episode: safeEpisode,
    plot: epData?.overview || showMeta.plot || '',
    runtime: epData?.runtime || null,
    mpaa: showMeta.mpaa || '',
    imdbId: epData?.external_ids?.imdb_id || showMeta.imdbId || '',
    tmdbId: String(epData?.id || showMeta.tmdbId),
    aired: epData?.air_date || showMeta.premiered || '',
    stillUrl: epData?.still_path ? `https://image.tmdb.org/t/p/w780${epData.still_path}` : '',
    directors: epDirectors,
    writers: epWriters,
    actors: epActors,
  };
}

/**
 * Recupera i metadati completi da TMDb per generare i file .archos.nfo e le immagini Nova Video Player
 */
export async function fetchTmdbFullDetails({ tmdbId, type = 'movie', season = 1, episode = 1 }) {
  if (type === 'episode' || type === 'tvshow') {
    const showMeta = await fetchTmdbShowDetails(tmdbId);

    if (type === 'tvshow') {
      return { showMeta, episodeMeta: null };
    }

    const episodeMeta = await fetchTmdbEpisodeDetails({
      tmdbId,
      showMeta,
      season,
      episode,
    });

    return { showMeta, episodeMeta };
  }

  // Movie
  const movieData = await tmdbFetch(`/movie/${tmdbId}`, {
    language: 'it-IT',
    append_to_response: 'credits,release_dates,images,external_ids',
    include_image_language: 'it,en,null',
  });

  let outline = movieData.overview || '';
  if (!outline) {
    const enMovie = await tmdbFetch(`/movie/${tmdbId}`, { language: 'en-US' }).catch(() => null);
    if (enMovie?.overview) outline = enMovie.overview;
  }

  const relResults = movieData.release_dates?.results || [];
  const certContainer =
    relResults.find((r) => r.iso_3166_1 === 'IT') ||
    relResults.find((r) => r.iso_3166_1 === 'US') ||
    relResults[0];
  const mpaa =
    certContainer?.release_dates?.find((d) => d.certification)?.certification || 'NR';

  const directors = (movieData.credits?.crew || [])
    .filter((c) => c.job === 'Director')
    .map((c) => c.name);
  const writers = (movieData.credits?.crew || [])
    .filter((c) => c.department === 'Writing' || ['Screenplay', 'Writer', 'Story'].includes(c.job))
    .map((c) => c.name);

  const posters = Array.from(
    new Set(
      [
        ...(movieData.poster_path ? [movieData.poster_path] : []),
        ...(movieData.images?.posters || []).map((p) => p.file_path),
      ].filter(Boolean)
    )
  )
    .slice(0, 10)
    .map((p) => `https://image.tmdb.org/t/p/w342${p}`);

  const backdrops = Array.from(
    new Set(
      [
        ...(movieData.backdrop_path ? [movieData.backdrop_path] : []),
        ...(movieData.images?.backdrops || []).map((b) => b.file_path),
      ].filter(Boolean)
    )
  )
    .slice(0, 10)
    .map((b) => `https://image.tmdb.org/t/p/w1280${b}`);

  return {
    movieMeta: {
      title: movieData.title || movieData.original_title || '',
      originalTitle: movieData.original_title || '',
      tagline: movieData.tagline || '',
      premiered: movieData.release_date || '',
      rating: movieData.vote_average ? Math.round(movieData.vote_average * 10) / 10 : null,
      year: movieData.release_date ? parseInt(movieData.release_date.slice(0, 4), 10) : null,
      outline,
      runtime: movieData.runtime || null,
      mpaa,
      directors: Array.from(new Set(directors)),
      writers: Array.from(new Set(writers)),
      imdbId: movieData.imdb_id || movieData.external_ids?.imdb_id || '',
      tmdbId: String(movieData.id),
      studios: Array.from(new Set((movieData.production_companies || []).map((s) => s.name).filter(Boolean))),
      genres: (movieData.genres || []).map((g) => g.name),
      actors: (movieData.credits?.cast || []).slice(0, 25).map((c) => ({
        name: c.name,
        role: c.character || '',
      })),
      posters,
      backdrops,
    },
  };
}

function escapeXml(str) {
  if (str === undefined || str === null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Costruisce il contenuto XML di un file <stem>.archos.nfo per un Film (standard Nova Video Player)
 */
export function buildNovaMovieXml(meta) {
  const lines = [`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>`, `<movie>`];
  if (meta.title) lines.push(`  <title>${escapeXml(meta.title)}</title>`);
  if (meta.originalTitle) {
    lines.push(`  <originaltitle>${escapeXml(meta.originalTitle)}</originaltitle>`);
  }
  if (meta.tagline) lines.push(`  <tagline>${escapeXml(meta.tagline)}</tagline>`);
  if (meta.rating !== undefined && meta.rating !== null && meta.rating !== '') {
    lines.push(`  <rating>${escapeXml(meta.rating)}</rating>`);
  }
  if (meta.year) lines.push(`  <year>${escapeXml(meta.year)}</year>`);
  if (meta.premiered) lines.push(`  <premiered>${escapeXml(meta.premiered)}</premiered>`);
  const synopsis = meta.outline || meta.overview || meta.plot || '';
  if (synopsis) {
    lines.push(`  <outline>${escapeXml(synopsis)}</outline>`);
    lines.push(`  <plot>${escapeXml(synopsis)}</plot>`);
  }
  if (meta.runtime) lines.push(`  <runtime>${escapeXml(meta.runtime)}</runtime>`);
  if (meta.mpaa) lines.push(`  <mpaa>${escapeXml(meta.mpaa)}</mpaa>`);

  for (const d of meta.directors || []) {
    if (d) lines.push(`  <director>${escapeXml(d)}</director>`);
  }
  for (const w of meta.writers || []) {
    if (w) lines.push(`  <writer>${escapeXml(w)}</writer>`);
  }

  if (meta.imdbId) lines.push(`  <id>${escapeXml(meta.imdbId)}</id>`);
  if (meta.tmdbId) {
    lines.push(`  <tmdbid>${escapeXml(meta.tmdbId)}</tmdbid>`);
    lines.push(`  <uniqueid type="tmdb" default="true">${escapeXml(meta.tmdbId)}</uniqueid>`);
  }
  if (meta.imdbId) {
    lines.push(`  <uniqueid type="imdb">${escapeXml(meta.imdbId)}</uniqueid>`);
  }

  for (const s of meta.studios || []) {
    if (s) lines.push(`  <studio>${escapeXml(s)}</studio>`);
  }
  for (const g of meta.genres || []) {
    if (g) lines.push(`  <genre>${escapeXml(g)}</genre>`);
  }

  for (const a of meta.actors || []) {
    if (!a?.name) continue;
    lines.push(`  <actor>`);
    lines.push(`    <name>${escapeXml(a.name)}</name>`);
    lines.push(`    <role>${escapeXml(a.role || '')}</role>`);
    lines.push(`  </actor>`);
  }

  const posters = meta.posters || (meta.posterUrl ? [meta.posterUrl] : []);
  const backdrops = meta.backdrops || (meta.backdropUrl ? [meta.backdropUrl] : []);

  for (const p of posters) {
    lines.push(`  <thumb preview="${escapeXml(p)}">${escapeXml(p)}</thumb>`);
  }
  for (const b of backdrops) {
    lines.push(`  <thumb preview="${escapeXml(b)}">${escapeXml(b)}</thumb>`);
  }
  if (backdrops[0]) {
    lines.push(`  <fanart>`);
    lines.push(
      `    <thumb preview="${escapeXml(backdrops[0])}">${escapeXml(backdrops[0])}</thumb>`
    );
    lines.push(`  </fanart>`);
  }

  lines.push(`</movie>`);
  return lines.join('\n');
}

/**
 * Costruisce il contenuto XML di un file <Serie>-tvshow.archos.nfo per Nova Video Player
 */
export function buildNovaTvShowXml(showMeta) {
  const lines = [`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>`, `<tvshow>`];
  if (showMeta.title) lines.push(`  <title>${escapeXml(showMeta.title)}</title>`);
  if (showMeta.originalTitle) {
    lines.push(`  <originaltitle>${escapeXml(showMeta.originalTitle)}</originaltitle>`);
  }
  if (showMeta.rating !== undefined && showMeta.rating !== null && showMeta.rating !== '') {
    lines.push(`  <rating>${escapeXml(showMeta.rating)}</rating>`);
  }
  if (showMeta.year) lines.push(`  <year>${escapeXml(showMeta.year)}</year>`);
  if (showMeta.plot || showMeta.overview) {
    lines.push(`  <plot>${escapeXml(showMeta.plot || showMeta.overview)}</plot>`);
  }
  if (showMeta.mpaa) lines.push(`  <mpaa>${escapeXml(showMeta.mpaa)}</mpaa>`);
  if (showMeta.premiered) lines.push(`  <premiered>${escapeXml(showMeta.premiered)}</premiered>`);
  if (showMeta.tmdbId) {
    lines.push(`  <id>${escapeXml(showMeta.tmdbId)}</id>`);
    lines.push(`  <tmdbid>${escapeXml(showMeta.tmdbId)}</tmdbid>`);
    lines.push(`  <uniqueid type="tmdb" default="true">${escapeXml(showMeta.tmdbId)}</uniqueid>`);
  }
  if (showMeta.imdbId) {
    lines.push(`  <imdbid>${escapeXml(showMeta.imdbId)}</imdbid>`);
    lines.push(`  <uniqueid type="imdb">${escapeXml(showMeta.imdbId)}</uniqueid>`);
  }

  for (const s of showMeta.studios || []) {
    if (s) lines.push(`  <studio>${escapeXml(s)}</studio>`);
  }
  for (const g of showMeta.genres || []) {
    if (g) lines.push(`  <genre>${escapeXml(g)}</genre>`);
  }
  for (const a of showMeta.actors || []) {
    if (!a?.name) continue;
    lines.push(`  <actor>`);
    lines.push(`    <name>${escapeXml(a.name)}</name>`);
    lines.push(`    <role>${escapeXml(a.role || '')}</role>`);
    lines.push(`  </actor>`);
  }

  const posters = showMeta.posters || (showMeta.posterUrl ? [showMeta.posterUrl] : []);
  const backdrops = showMeta.backdrops || (showMeta.backdropUrl ? [showMeta.backdropUrl] : []);

  for (const p of posters) {
    lines.push(`  <thumb preview="${escapeXml(p)}">${escapeXml(p)}</thumb>`);
  }
  for (const b of backdrops) {
    lines.push(`  <thumb preview="${escapeXml(b)}">${escapeXml(b)}</thumb>`);
  }
  if (backdrops[0]) {
    lines.push(`  <fanart>`);
    lines.push(
      `    <thumb preview="${escapeXml(backdrops[0])}">${escapeXml(backdrops[0])}</thumb>`
    );
    lines.push(`  </fanart>`);
  }

  lines.push(`</tvshow>`);
  return lines.join('\n');
}

/**
 * Costruisce il contenuto XML di un file <EpisodeStem>.archos.nfo per Nova Video Player
 */
export function buildNovaEpisodeXml(epMeta) {
  const lines = [`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>`, `<episodedetails>`];
  if (epMeta.title) lines.push(`  <title>${escapeXml(epMeta.title)}</title>`);
  if (epMeta.showTitle) lines.push(`  <showtitle>${escapeXml(epMeta.showTitle)}</showtitle>`);
  if (epMeta.rating !== undefined && epMeta.rating !== null && epMeta.rating !== '') {
    lines.push(`  <rating>${escapeXml(epMeta.rating)}</rating>`);
  }
  lines.push(`  <season>${escapeXml(parseSeasonNumber(epMeta.season, 1))}</season>`);
  lines.push(`  <episode>${escapeXml(epMeta.episode ?? 1)}</episode>`);
  if (epMeta.plot || epMeta.overview) {
    lines.push(`  <plot>${escapeXml(epMeta.plot || epMeta.overview)}</plot>`);
  }
  if (epMeta.runtime) lines.push(`  <runtime>${escapeXml(epMeta.runtime)}</runtime>`);
  if (epMeta.mpaa) lines.push(`  <mpaa>${escapeXml(epMeta.mpaa)}</mpaa>`);
  if (epMeta.imdbId) {
    lines.push(`  <imdbid>${escapeXml(epMeta.imdbId)}</imdbid>`);
    lines.push(`  <uniqueid type="imdb">${escapeXml(epMeta.imdbId)}</uniqueid>`);
  }
  if (epMeta.tmdbId) {
    lines.push(`  <tmdbid>${escapeXml(epMeta.tmdbId)}</tmdbid>`);
    lines.push(`  <uniqueid type="tmdb" default="true">${escapeXml(epMeta.tmdbId)}</uniqueid>`);
  }
  if (epMeta.aired) lines.push(`  <aired>${escapeXml(epMeta.aired)}</aired>`);
  if (epMeta.stillUrl) {
    lines.push(`  <thumb preview="${escapeXml(epMeta.stillUrl)}">${escapeXml(epMeta.stillUrl)}</thumb>`);
  }

  for (const d of epMeta.directors || []) {
    if (d) lines.push(`  <director>${escapeXml(d)}</director>`);
  }
  for (const w of epMeta.writers || []) {
    if (w) lines.push(`  <writer>${escapeXml(w)}</writer>`);
  }
  for (const a of epMeta.actors || []) {
    if (!a?.name) continue;
    lines.push(`  <actor>`);
    lines.push(`    <name>${escapeXml(a.name)}</name>`);
    lines.push(`    <role>${escapeXml(a.role || '')}</role>`);
    lines.push(`  </actor>`);
  }

  lines.push(`</episodedetails>`);
  return lines.join('\n');
}

async function downloadImageToFile(url, targetPath) {
  if (!url || !url.startsWith('http')) return false;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
    if (!res.ok) return false;
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (contentType && !contentType.startsWith('image/')) return false;
    const arrayBuffer = await res.arrayBuffer();
    if (!arrayBuffer || arrayBuffer.byteLength === 0) return false;
    await fs.writeFile(targetPath, Buffer.from(arrayBuffer));
    return true;
  } catch {
    return false;
  }
}

export function sanitizeFilePrefix(name) {
  return name.replace(/[<>:"/\\|?*]/g, '').trim() || 'Show';
}

async function findExistingShowNfoInDir(dirPath, { matchPrefix = '', matchTmdbId = '', strictMatch = false } = {}) {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    const targetPrefixLower = matchPrefix ? `${matchPrefix.toLowerCase()}-tvshow.archos.nfo` : '';
    const candidates = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const lower = entry.name.toLowerCase();
      if (lower.endsWith('-tvshow.archos.nfo') || lower === 'tvshow.archos.nfo') {
        candidates.push({ lower, fullPath: path.join(dirPath, entry.name) });
      }
    }
    if (candidates.length === 0) return '';

    if (targetPrefixLower) {
      const exact = candidates.find((c) => c.lower === targetPrefixLower);
      if (exact) return exact.fullPath;
    }

    if (strictMatch) {
      if (matchTmdbId) {
        for (const cand of candidates) {
          try {
            const raw = await fs.readFile(cand.fullPath, 'utf8');
            const parsed = parseNfoContent(raw);
            if (parsed?.kind === 'tvshow' && String(parsed.data?.tmdbId || '') === String(matchTmdbId)) {
              return cand.fullPath;
            }
          } catch {
            // ignore
          }
        }
      }
      return '';
    }

    return candidates[0].fullPath;
  } catch {
    // ignore
  }
  return '';
}

/**
 * Risolve la cartella principale della Serie TV (es. salendo oltre le sottocartelle di stagione).
 */
export function resolveTargetShowDir(dirPath, { nasRoot = '', seriesRootDir = '' } = {}) {
  if (seriesRootDir) {
    return path.resolve(seriesRootDir);
  }
  if (nasRoot) {
    const resolved = resolveSeriesRootFolder(nasRoot, dirPath);
    if (path.resolve(resolved).toLowerCase() !== path.resolve(nasRoot).toLowerCase()) {
      return resolved;
    }
    return path.resolve(dirPath);
  }
  let cur = path.resolve(dirPath);
  while (true) {
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    if (isSeasonSubfolderOfParent(path.basename(cur), path.basename(parent))) {
      cur = parent;
    } else {
      break;
    }
  }
  return cur;
}

/**
 * Scrive il file *-tvshow.archos.nfo e le locandine principali della Serie TV nella cartella `targetDir`.
 */
export async function writeNovaTvShowFilesToDir({
  targetDir,
  showMeta,
  season = null,
  seasons = null,
  overwriteShowNfo = false,
  nasRoot = '',
}) {
  const createdFiles = [];
  let resolvedShowNfoPath = '';
  let resolvedPosterPath = '';
  let resolvedFanartPath = '';

  if (!targetDir || !showMeta || !showMeta.title) {
    return {
      showNfoPath: resolvedShowNfoPath,
      posterPath: resolvedPosterPath,
      fanartPath: resolvedFanartPath,
      createdFiles,
    };
  }

  const isSharedRootDir =
    Boolean(nasRoot) && path.resolve(targetDir).toLowerCase() === path.resolve(nasRoot).toLowerCase();

  const showPrefix = sanitizeFilePrefix(showMeta.title);
  const showNfoPath = path.join(targetDir, `${showPrefix}-tvshow.archos.nfo`);
  const showPosterPath = path.join(targetDir, `${showPrefix}-poster.archos.jpg`);
  const showFanartPath = path.join(targetDir, `${showPrefix}-fanart.archos.jpg`);

  const existingShowNfo = await findExistingShowNfoInDir(targetDir, {
    matchPrefix: showPrefix,
    matchTmdbId: showMeta.tmdbId || '',
    strictMatch: isSharedRootDir,
  });
  if (overwriteShowNfo || !existingShowNfo) {
    await fs.writeFile(showNfoPath, buildNovaTvShowXml(showMeta), 'utf8');
    createdFiles.push(showNfoPath);
    resolvedShowNfoPath = showNfoPath;
    if (
      overwriteShowNfo &&
      !isSharedRootDir &&
      existingShowNfo &&
      path.resolve(existingShowNfo).toLowerCase() !== path.resolve(showNfoPath).toLowerCase()
    ) {
      await fs.unlink(existingShowNfo).catch(() => {});
    }
  } else {
    resolvedShowNfoPath = existingShowNfo;
  }

  const posterUrl = showMeta.posterUrl || showMeta.posters?.[0] || '';
  const backdropUrl = showMeta.backdropUrl || showMeta.backdrops?.[0] || '';

  if (posterUrl && (overwriteShowNfo || !fsSync.existsSync(showPosterPath))) {
    if (await downloadImageToFile(posterUrl, showPosterPath)) {
      createdFiles.push(showPosterPath);
    }
  }

  const seasonList = Array.isArray(seasons)
    ? seasons
    : season !== null && season !== undefined
      ? [season]
      : [];
  const uniqueSeasons = Array.from(
    new Set(seasonList.map((s) => parseSeasonNumber(s, -1)).filter((s) => s >= 0))
  );

  for (const sNum of uniqueSeasons) {
    const seasonPosterUrl = showMeta.seasonPosters?.[sNum] || posterUrl;
    if (!seasonPosterUrl) continue;
    const seasonNumStr = String(sNum).padStart(2, '0');
    const seasonPosterPath = path.join(
      targetDir,
      `${showPrefix}-season${seasonNumStr}.archos.jpg`
    );
    if (overwriteShowNfo || !fsSync.existsSync(seasonPosterPath)) {
      if (await downloadImageToFile(seasonPosterUrl, seasonPosterPath)) {
        createdFiles.push(seasonPosterPath);
      }
    }
  }

  if (backdropUrl && (overwriteShowNfo || !fsSync.existsSync(showFanartPath))) {
    if (await downloadImageToFile(backdropUrl, showFanartPath)) {
      createdFiles.push(showFanartPath);
    }
  }

  if (fsSync.existsSync(showPosterPath)) resolvedPosterPath = showPosterPath;
  if (fsSync.existsSync(showFanartPath)) resolvedFanartPath = showFanartPath;

  return {
    showNfoPath: resolvedShowNfoPath,
    posterPath: resolvedPosterPath,
    fanartPath: resolvedFanartPath,
    createdFiles,
  };
}

/**
 * Scrive sul NAS i file .archos.nfo e le locandine -poster.archos.jpg / -fanart.archos.jpg
 * 100% compatibili con Nova Video Player.
 */
export async function writeNovaFilesToNas({
  videoPath,
  type = 'movie',
  movieMeta = null,
  showMeta = null,
  episodeMeta = null,
  overwriteShowNfo = false,
  nasRoot = '',
  seriesRootDir = '',
  skipShowNfo = false,
}) {
  const dirPath = path.dirname(videoPath);
  const stem = stripMediaExtension(path.basename(videoPath));
  const createdFiles = [];

  if (type === 'movie' && movieMeta) {
    const nfoPath = path.join(dirPath, `${stem}.archos.nfo`);
    const xmlContent = buildNovaMovieXml(movieMeta);
    await fs.writeFile(nfoPath, xmlContent, 'utf8');
    createdFiles.push(nfoPath);

    const posterUrl = movieMeta.posterUrl || movieMeta.posters?.[0] || '';
    const backdropUrl = movieMeta.backdropUrl || movieMeta.backdrops?.[0] || '';

    const posterPath = path.join(dirPath, `${stem}-poster.archos.jpg`);
    const fanartPath = path.join(dirPath, `${stem}-fanart.archos.jpg`);

    if (posterUrl && (await downloadImageToFile(posterUrl, posterPath))) {
      createdFiles.push(posterPath);
    }
    if (backdropUrl && (await downloadImageToFile(backdropUrl, fanartPath))) {
      createdFiles.push(fanartPath);
    }

    return {
      nfoPath,
      posterPath: fsSync.existsSync(posterPath) ? posterPath : '',
      fanartPath: fsSync.existsSync(fanartPath) ? fanartPath : '',
      createdFiles,
    };
  }

  if (type === 'episode' && episodeMeta) {
    // 1. Scrive <EpisodeStem>.archos.nfo nella cartella dell'episodio
    const epNfoPath = path.join(dirPath, `${stem}.archos.nfo`);
    const epXml = buildNovaEpisodeXml(episodeMeta);
    await fs.writeFile(epNfoPath, epXml, 'utf8');
    createdFiles.push(epNfoPath);

    const targetShowDir = resolveTargetShowDir(dirPath, { nasRoot, seriesRootDir });
    let resolvedShowNfoPath = '';
    let resolvedPosterPath = '';
    let resolvedFanartPath = '';

    // 2. Scrive *-tvshow.archos.nfo e le locandine principali nella cartella radice della Serie TV
    if (!skipShowNfo && showMeta && showMeta.title) {
      const safeSeason = parseSeasonNumber(episodeMeta.season, 1);
      const showRes = await writeNovaTvShowFilesToDir({
        targetDir: targetShowDir,
        showMeta,
        season: safeSeason,
        overwriteShowNfo,
        nasRoot,
      });
      resolvedShowNfoPath = showRes.showNfoPath;
      resolvedPosterPath = showRes.posterPath;
      resolvedFanartPath = showRes.fanartPath;
      createdFiles.push(...showRes.createdFiles);

      // Se l'episodio è in una sottocartella di stagione, salva anche la copertina della stagione nella sottocartella
      if (path.resolve(targetShowDir).toLowerCase() !== path.resolve(dirPath).toLowerCase()) {
        const posterUrl =
          showMeta.seasonPosters?.[safeSeason] || showMeta.posterUrl || showMeta.posters?.[0] || '';
        if (posterUrl) {
          const showPrefix = sanitizeFilePrefix(showMeta.title);
          const seasonNumStr = String(safeSeason).padStart(2, '0');
          const subSeasonPosterPath = path.join(
            dirPath,
            `${showPrefix}-season${seasonNumStr}.archos.jpg`
          );
          if (overwriteShowNfo || !fsSync.existsSync(subSeasonPosterPath)) {
            if (await downloadImageToFile(posterUrl, subSeasonPosterPath)) {
              createdFiles.push(subSeasonPosterPath);
            }
          }
        }
      }
    }

    return {
      nfoPath: epNfoPath,
      showNfoPath: resolvedShowNfoPath,
      posterPath: resolvedPosterPath,
      fanartPath: resolvedFanartPath,
      seriesRootDir: targetShowDir,
      createdFiles: Array.from(new Set(createdFiles)),
    };
  }

  throw new Error('Dati metadati non validi per la scrittura Nova Video Player');
}

const RENAME_COMPANION_SUBTITLE_RE =
  /^(?:\.[a-z]{2,3}(?:-[a-z]{2})?)?(?:\.forced)?\.(?:srt|sub|idx|ass|ssa|vtt)$/i;
const RENAME_COMPANION_EXACT_EXTS = new Set([
  '.nfo',
  '.archos.nfo',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.archos.jpg',
]);

/**
 * Rinomina un file video sul NAS e tutti i suoi file companion nella stessa cartella
 * (.archos.nfo, .nfo, -poster/-fanart/-backdrop/-logo/-thumb, sottotitoli .srt/.vtt/ecc.).
 * Preserva sempre l'estensione originale del file video.
 */
export async function renameMediaFileWithCompanions(oldVideoPath, rawNewName) {
  if (!oldVideoPath || typeof oldVideoPath !== 'string') {
    throw new Error('Percorso file video non valido');
  }
  const trimmedInput = String(rawNewName || '').trim();
  if (!trimmedInput) {
    throw new Error('Il nuovo nome del file non può essere vuoto');
  }
  if (/[\\/]/.test(trimmedInput) || trimmedInput === '.' || trimmedInput === '..') {
    throw new Error('Il nome del file non può contenere separatori di percorso');
  }

  let st;
  try {
    st = await fs.stat(oldVideoPath);
  } catch {
    throw new Error('File video non trovato sul NAS');
  }
  if (!st.isFile()) {
    throw new Error('Il percorso specificato non è un file');
  }

  const dirPath = path.dirname(oldVideoPath);
  const oldBase = path.basename(oldVideoPath);
  const oldExt = path.extname(oldBase);
  const oldStem = oldExt ? oldBase.slice(0, -oldExt.length) : oldBase;

  let newStem = trimmedInput;
  if (oldExt && newStem.toLowerCase().endsWith(oldExt.toLowerCase())) {
    newStem = newStem.slice(0, -oldExt.length).trim();
  }
  if (!newStem) {
    throw new Error('Il nuovo nome del file non può essere vuoto');
  }
  if (/[<>:"/\\|?*]/.test(newStem)) {
    throw new Error('Il nome contiene caratteri non validi (< > : " / \\ | ? *)');
  }

  const newBase = `${newStem}${oldExt}`;
  const newVideoPath = path.join(dirPath, newBase);

  if (newVideoPath === oldVideoPath) {
    return {
      renamed: false,
      oldVideoPath,
      newVideoPath,
      oldStem,
      newStem,
      newFileName: newBase,
      renamedCompanions: [],
    };
  }

  const isCaseOnlyRename = newVideoPath.toLowerCase() === oldVideoPath.toLowerCase();
  if (!isCaseOnlyRename && fsSync.existsSync(newVideoPath)) {
    const err = new Error(`Esiste già un file chiamato "${newBase}" nella stessa cartella`);
    err.statusCode = 409;
    throw err;
  }

  await fs.rename(oldVideoPath, newVideoPath);

  const renamedCompanions = [];
  const oldStemLower = oldStem.toLowerCase();
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (entry.name.toLowerCase() === newBase.toLowerCase()) continue;
      const nameLower = entry.name.toLowerCase();
      if (!nameLower.startsWith(oldStemLower)) continue;

      const suffixOriginal = entry.name.slice(oldStem.length);
      const suffixLower = suffixOriginal.toLowerCase();
      const isArtwork =
        suffixLower.startsWith('-poster') ||
        suffixLower.startsWith('-fanart') ||
        suffixLower.startsWith('-backdrop') ||
        suffixLower.startsWith('-landscape') ||
        suffixLower.startsWith('-logo') ||
        suffixLower.startsWith('-thumb');
      const isExactCompanion = RENAME_COMPANION_EXACT_EXTS.has(suffixLower);
      const isSubtitle = RENAME_COMPANION_SUBTITLE_RE.test(suffixLower);

      if (!isArtwork && !isExactCompanion && !isSubtitle) continue;

      const oldCompPath = path.join(dirPath, entry.name);
      const newCompPath = path.join(dirPath, `${newStem}${suffixOriginal}`);
      if (oldCompPath === newCompPath) continue;
      const compCaseOnly = newCompPath.toLowerCase() === oldCompPath.toLowerCase();
      if (!compCaseOnly && fsSync.existsSync(newCompPath)) continue;

      try {
        await fs.rename(oldCompPath, newCompPath);
        renamedCompanions.push({ oldPath: oldCompPath, newPath: newCompPath });
      } catch {
        // ignore single companion rename failure
      }
    }
  } catch {
    // ignore readdir errors after video rename
  }

  return {
    renamed: true,
    oldVideoPath,
    newVideoPath,
    oldStem,
    newStem,
    newFileName: newBase,
    renamedCompanions,
  };
}
