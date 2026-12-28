import React, { useEffect, useState, useMemo } from 'react';
import {
  X,
  Star,
  Clock,
  Calendar,
  Film,
  Tv,
  User,
  Users,
  Building2,
  FolderOpen,
  FileVideo,
  FileCode,
  ExternalLink,
  Copy,
  Check,
  Play,
  Tag,
  Globe,
  HardDrive,
  Trash2,
  AlertTriangle,
  ArrowLeft,
  Wand2,
  Search,
  RefreshCw,
  Edit3,
  Flag,
} from 'lucide-react';
import VideoPlayerModal from './VideoPlayerModal.jsx';
import ManualNfoForm from './ManualNfoForm.jsx';
import {
  buildExternalVideoUrl,
  buildExternalSeriesUrl,
  isAndroidBrowser,
} from '../utils/streamLinks.js';

function formatExtUpper(p) {
  if (!p) return '';
  const idx = p.lastIndexOf('.');
  return idx !== -1 ? p.slice(idx + 1).toUpperCase() : '';
}

function splitFileBase(filePath) {
  if (!filePath) return { stem: '', ext: '' };
  const base = filePath.split(/[\\/]/).pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return { stem: base, ext: '' };
  return { stem: base.slice(0, dot), ext: base.slice(dot) };
}

const IS_ANDROID = isAndroidBrowser();

function formatBytes(bytes) {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx >= 3 ? 2 : 1)} ${units[idx]}`;
}

function formatDurationMs(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function MediaDetailModal({
  itemSummary,
  onClose,
  onFilterDirector,
  onFilterGenre,
  onFilterActor,
  onFilterStudio,
  onChanged,
}) {
  const [detail, setDetail] = useState(itemSummary);
  const [loading, setLoading] = useState(true);
  const [selectedSeason, setSelectedSeason] = useState(null);
  const [copiedKey, setCopiedKey] = useState('');
  const [showAllSeriesFiles, setShowAllSeriesFiles] = useState(false);

  // Deletion states
  const [confirmDeleteMedia, setConfirmDeleteMedia] = useState(false);
  const [confirmDeleteEpisodeId, setConfirmDeleteEpisodeId] = useState(null);
  const [confirmDeleteVideoPath, setConfirmDeleteVideoPath] = useState(null);
  const [renamingVideoPath, setRenamingVideoPath] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [togglingWatchedKey, setTogglingWatchedKey] = useState(null);
  const [togglingFavorite, setTogglingFavorite] = useState(false);
  const [deletePhysicalFiles, setDeletePhysicalFiles] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [actionFeedback, setActionFeedback] = useState(null);

  // Re-identify / switch Movie <-> TV Show states
  const [showReidentify, setShowReidentify] = useState(false);
  const [reidentifyMode, setReidentifyMode] = useState('tmdb'); // 'tmdb' | 'manual'
  const [reidentifyType, setReidentifyType] = useState(
    itemSummary.type === 'tvshow' ? 'tvshow' : 'movie'
  );
  const [reidentifyQuery, setReidentifyQuery] = useState(itemSummary.title || '');
  const [reidentifyYear, setReidentifyYear] = useState(
    itemSummary.year ? String(itemSummary.year) : ''
  );
  const [reidentifySearching, setReidentifySearching] = useState(false);
  const [reidentifyResults, setReidentifyResults] = useState([]);
  const [reidentifyError, setReidentifyError] = useState('');
  const [reidentifying, setReidentifying] = useState(false);

  // Active video stream modal state
  const [activeStream, setActiveStream] = useState(null);

  const loadDetail = () => {
    setLoading(true);
    fetch(`/api/media/${encodeURIComponent(itemSummary.id)}`)
      .then((r) => (r.ok ? r.json() : itemSummary))
      .then((data) => {
        setDetail(data);
        if (data.episodes?.length > 0) {
          const seasons = Array.from(new Set(data.episodes.map((e) => e.season))).sort(
            (a, b) => a - b
          );
          setSelectedSeason((prev) =>
            prev && seasons.includes(prev) ? prev : (seasons[0] ?? 1)
          );
        }
        setLoading(false);
      })
      .catch(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    loadDetail();
    // Lock background body scroll while modal is open
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (activeStream) {
          setActiveStream(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemSummary.id, onClose, Boolean(activeStream)]);

  if (!detail) return null;

  const isTv = detail.type === 'tvshow';
  const episodes = detail.episodes || [];
  const videoFiles = detail.videoFiles || [];
  const videoFolders = detail.videoFolders || (detail.folderPath ? [detail.folderPath] : []);
  const seasons = Array.from(new Set(episodes.map((e) => e.season))).sort((a, b) => a - b);
  const seasonEpisodes = episodes.filter((e) => e.season === selectedSeason);

  const handleCopyPath = (text, key) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 2000);
  };

  const handleDeleteMedia = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/media/${encodeURIComponent(detail.id)}?deleteFiles=${deletePhysicalFiles}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        if (onChanged) await onChanged();
        onClose();
      } else {
        const err = await res.json().catch(() => ({}));
        setActionFeedback({
          type: 'error',
          text: err.error || 'Errore durante la cancellazione.',
        });
      }
    } catch (err) {
      setActionFeedback({ type: 'error', text: err.message });
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteEpisode = async (episodeId) => {
    if (deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/media/${encodeURIComponent(detail.id)}/episodes/${encodeURIComponent(
          episodeId
        )}?deleteFiles=${deletePhysicalFiles}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        const data = await res.json();
        setConfirmDeleteEpisodeId(null);
        setActionFeedback({
          type: 'success',
          text: data.message,
        });
        loadDetail();
        if (onChanged) onChanged();
      } else {
        const err = await res.json().catch(() => ({}));
        setActionFeedback({
          type: 'error',
          text: err.error || 'Errore durante la cancellazione episodio.',
        });
      }
    } catch (err) {
      setActionFeedback({ type: 'error', text: err.message });
    } finally {
      setDeleting(false);
    }
  };

  const handleSearchReidentify = async (e) => {
    if (e) e.preventDefault();
    if (!reidentifyQuery.trim()) return;
    setReidentifySearching(true);
    setReidentifyError('');
    try {
      const params = new URLSearchParams({
        q: reidentifyQuery.trim(),
        type: reidentifyType,
      });
      if (reidentifyYear) params.set('year', String(reidentifyYear).trim());
      const res = await fetch(`/api/tmdb/search?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        setReidentifyError(json.error || 'Errore ricerca TMDb');
        setReidentifyResults([]);
      } else {
        setReidentifyResults(json.results || []);
        if ((json.results || []).length === 0) {
          setReidentifyError('Nessun risultato trovato su TMDb.');
        }
      }
    } catch (err) {
      setReidentifyError(err.message);
    } finally {
      setReidentifySearching(false);
    }
  };

  const manualEditInitialValues = useMemo(
    () => ({
      title: detail.title || '',
      originalTitle: detail.originalTitle || '',
      tagline: detail.tagline || '',
      year: detail.year || '',
      premiered: detail.premiered || '',
      rating: detail.rating || '',
      runtime: detail.runtime || '',
      mpaa: detail.mpaa || '',
      outline: detail.overview || '',
      directors: detail.directors || [],
      writers: detail.writers || [],
      genres: detail.genres || [],
      studios: detail.studios || [],
      actors: detail.actors || [],
      posterUrl: detail.remotePoster || '',
      backdropUrl: detail.remoteFanart || '',
      imdbId: detail.imdbId || '',
      tmdbId: detail.tmdbId || '',
    }),
    [detail]
  );

  const handleSaveManualNfo = async ({ meta }) => {
    if (reidentifying) return;
    setReidentifying(true);
    setActionFeedback(null);
    try {
      const res = await fetch(`/api/media/${encodeURIComponent(detail.id)}/manual-nfo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: reidentifyType,
          meta,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setActionFeedback({
          type: 'error',
          text: json.error || 'Errore durante il salvataggio manuale NFO.',
        });
      } else {
        setShowReidentify(false);
        setReidentifyResults([]);
        setActionFeedback({ type: 'success', text: json.message });
        if (json.item) {
          setDetail(json.item);
          fetch(`/api/media/${encodeURIComponent(json.item.id)}`)
            .then((r) => (r.ok ? r.json() : json.item))
            .then((full) => setDetail(full))
            .catch(() => {});
        }
        if (onChanged) await onChanged();
      }
    } catch (err) {
      setActionFeedback({ type: 'error', text: err.message });
    } finally {
      setReidentifying(false);
    }
  };

  const handleApplyReidentify = async (tmdbId) => {
    if (reidentifying) return;
    setReidentifying(true);
    setActionFeedback(null);
    try {
      const res = await fetch(`/api/media/${encodeURIComponent(detail.id)}/reidentify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: reidentifyType,
          tmdbId: String(tmdbId),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setActionFeedback({
          type: 'error',
          text: json.error || 'Errore durante la ri-identificazione.',
        });
      } else {
        setShowReidentify(false);
        setReidentifyResults([]);
        setActionFeedback({ type: 'success', text: json.message });
        if (json.item) {
          setDetail(json.item);
          // Ricarica i dettagli completi dal backend con il nuovo ID
          fetch(`/api/media/${encodeURIComponent(json.item.id)}`)
            .then((r) => (r.ok ? r.json() : json.item))
            .then((full) => {
              setDetail(full);
              if (full.episodes?.length > 0) {
                const seasons = Array.from(new Set(full.episodes.map((e) => e.season))).sort(
                  (a, b) => a - b
                );
                setSelectedSeason(seasons[0] ?? 1);
              }
            })
            .catch(() => {});
        }
        if (onChanged) await onChanged();
      }
    } catch (err) {
      setActionFeedback({ type: 'error', text: err.message });
    } finally {
      setReidentifying(false);
    }
  };

  const refreshDetailFromServer = async () => {
    try {
      const refreshed = await fetch(`/api/media/${encodeURIComponent(detail.id)}`);
      if (refreshed.ok) {
        setDetail(await refreshed.json());
      }
    } catch {
      // ignore
    }
  };

  const handleToggleWatched = async ({
    videoPath = '',
    itemId = detail.id,
    type = 'movie',
    title = detail.title,
    subtitle = '',
    season = null,
    episode = null,
    nextWatched = true,
    resetProgress = false,
    toggleKey = 'movie',
  }) => {
    if (togglingWatchedKey) return;
    setTogglingWatchedKey(toggleKey);
    try {
      const res = await fetch('/api/watched', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoPath,
          itemId,
          type,
          title,
          subtitle,
          season,
          episode,
          posterPath: detail.posterPath || '',
          remotePoster: detail.remotePoster || '',
          watched: nextWatched,
          resetProgress,
        }),
      });
      if (res.ok) {
        await refreshDetailFromServer();
        if (onChanged) await onChanged();
      }
    } finally {
      setTogglingWatchedKey(null);
    }
  };

  const handleToggleFavorite = async () => {
    if (togglingFavorite) return;
    setTogglingFavorite(true);
    try {
      const res = await fetch('/api/favorites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemId: detail.id,
          favorite: !detail.favorite,
          type: detail.type,
          title: detail.title,
          posterPath: detail.posterPath || '',
          remotePoster: detail.remotePoster || '',
        }),
      });
      if (res.ok) {
        await refreshDetailFromServer();
        if (onChanged) await onChanged();
      }
    } finally {
      setTogglingFavorite(false);
    }
  };

  const handlePlayFromStart = async (streamPayload) => {
    try {
      const params = new URLSearchParams({ clearWatched: 'true' });
      if (streamPayload.videoPath) params.set('videoPath', streamPayload.videoPath);
      if (streamPayload.itemId) params.set('itemId', streamPayload.itemId);
      await fetch(`/api/progress?${params.toString()}`, { method: 'DELETE' });
      await refreshDetailFromServer();
      if (onChanged) await onChanged();
    } catch {
      // ignore network error and still launch from start
    }
    setActiveStream({
      ...streamPayload,
      startPositionMs: 0,
    });
  };

  const startRenameVideo = (videoPath) => {
    const { stem } = splitFileBase(videoPath);
    setConfirmDeleteVideoPath(null);
    setRenamingVideoPath(videoPath);
    setRenameValue(stem);
  };

  const handleConfirmRenameVideo = async (videoPath) => {
    if (renaming || !renameValue.trim()) return;
    setRenaming(true);
    setActionFeedback(null);
    try {
      const res = await fetch('/api/media/rename-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoPath, newName: renameValue.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setActionFeedback({
          type: 'error',
          text: json.error || 'Errore durante la rinomina del file.',
        });
      } else {
        setRenamingVideoPath(null);
        setRenameValue('');
        setActionFeedback({ type: 'success', text: json.message });
        const refreshed = await fetch(`/api/media/${encodeURIComponent(detail.id)}`);
        if (refreshed.ok) {
          setDetail(await refreshed.json());
        }
        if (onChanged) await onChanged();
      }
    } catch (err) {
      setActionFeedback({ type: 'error', text: err.message });
    } finally {
      setRenaming(false);
    }
  };

  const handleDeleteVideoFile = async (videoPath) => {
    if (deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/media/${encodeURIComponent(detail.id)}/video-file?path=${encodeURIComponent(
          videoPath
        )}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        const data = await res.json();
        setConfirmDeleteVideoPath(null);
        setActionFeedback({
          type: 'success',
          text: data.message,
        });
        loadDetail();
        if (onChanged) onChanged();
      } else {
        const err = await res.json().catch(() => ({}));
        setActionFeedback({
          type: 'error',
          text: err.error || 'Errore durante la cancellazione del file video.',
        });
      }
    } catch (err) {
      setActionFeedback({ type: 'error', text: err.message });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 md:p-6 bg-slate-950/85 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-5xl h-[100dvh] sm:h-auto sm:max-h-[92vh] overflow-y-auto bg-slate-900 sm:border border-slate-800 rounded-none sm:rounded-2xl shadow-2xl text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Top Bar (Mobile Navigation + Desktop Close Button) */}
        <div className="sticky top-0 z-30 flex items-center justify-between px-4 py-2.5 sm:py-0 sm:px-0 bg-slate-950/90 sm:bg-transparent backdrop-blur-md sm:backdrop-blur-none border-b border-slate-800/80 sm:border-none">
          <button
            type="button"
            onClick={onClose}
            className="sm:hidden inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200 active:text-amber-400 py-1"
          >
            <ArrowLeft className="w-4 h-4 text-amber-400" />
            Indietro
          </button>
          <span className="sm:hidden text-xs font-bold text-slate-300 truncate max-w-[60%]">
            {detail.title}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="sm:fixed sm:top-auto sm:right-auto sm:ml-auto sm:mt-3 sm:mr-3 p-1.5 sm:p-2 rounded-full bg-slate-900 sm:bg-slate-950/80 hover:bg-amber-500 text-slate-200 hover:text-slate-950 border border-slate-700 transition-colors shadow-lg cursor-pointer"
            title="Chiudi (Esc)"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>

        {/* Hero Backdrop */}
        <div className="relative h-40 sm:h-64 md:h-80 w-full bg-slate-950 overflow-hidden sm:-mt-11">
          {detail.fanartUrl ? (
            <img
              key={detail.fanartUrl}
              src={detail.fanartUrl}
              alt={detail.title}
              className="w-full h-full object-cover opacity-55"
            />
          ) : detail.posterUrl ? (
            <img
              key={detail.posterUrl}
              src={detail.posterUrl}
              alt={detail.title}
              className="w-full h-full object-cover opacity-25 blur-xl scale-110"
            />
          ) : null}
          <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-slate-900/60 to-transparent" />
        </div>

        {/* Main Content Area */}
        <div className="relative px-4 sm:px-8 pb-10 -mt-16 sm:-mt-32 md:-mt-36 z-10">
          {/* Action Feedback Notification */}
          {actionFeedback && (
            <div
              className={`mb-4 px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                actionFeedback.type === 'error'
                  ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                  : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              }`}
            >
              <span>{actionFeedback.text}</span>
              <button
                type="button"
                onClick={() => setActionFeedback(null)}
                className="opacity-75 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Header Layout: Side-by-side compact poster + title on mobile, full poster on desktop */}
          <div className="flex flex-row items-end sm:items-start gap-3.5 sm:gap-6">
            {/* Poster */}
            <div className="w-24 sm:w-44 md:w-60 shrink-0">
              <div className="aspect-[2/3] rounded-xl overflow-hidden bg-slate-950 border-2 border-slate-800 shadow-2xl">
                {detail.posterUrl ? (
                  <img
                    key={detail.posterUrl}
                    src={detail.posterUrl}
                    alt={detail.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-3 text-slate-600">
                    {isTv ? (
                      <Tv className="w-10 h-10 sm:w-16 sm:h-16" />
                    ) : (
                      <Film className="w-10 h-10 sm:w-16 sm:h-16" />
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Primary Title & Badges */}
            <div className="flex-1 min-w-0 pt-2 sm:pt-8 md:pt-10">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5 sm:mb-2">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] sm:text-xs font-bold uppercase ${
                      isTv
                        ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                        : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {isTv ? <Tv className="w-3 h-3 sm:w-3.5 sm:h-3.5" /> : <Film className="w-3 h-3 sm:w-3.5 sm:h-3.5" />}
                    {isTv ? 'Serie TV' : 'Film'}
                  </span>

                  {detail.mpaa && (
                    <span className="px-1.5 sm:px-2 py-0.5 rounded text-[10px] sm:text-xs font-semibold bg-slate-800 text-slate-300 border border-slate-700">
                      {detail.mpaa}
                    </span>
                  )}

                  {detail.hasArchosNfo && (
                    <span className="hidden sm:inline-block px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      MX Player / Archos .nfo
                    </span>
                  )}

                  {detail.videoFormat && (
                    <span className="px-1.5 sm:px-2 py-0.5 rounded text-[10px] sm:text-[11px] font-mono bg-slate-800 text-slate-300 border border-slate-700">
                      {detail.videoFormat}
                    </span>
                  )}
                </div>

                {/* Desktop Action Buttons (Re-identify & Delete) */}
                {!confirmDeleteMedia && (
                  <div className="hidden sm:flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowReidentify((v) => !v);
                        setReidentifyType(detail.type === 'tvshow' ? 'tvshow' : 'movie');
                        setReidentifyQuery(detail.title || '');
                        setReidentifyYear(detail.year ? String(detail.year) : '');
                        setReidentifyResults([]);
                        setReidentifyError('');
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        showReidentify
                          ? 'bg-amber-500 text-slate-950 border-amber-400'
                          : 'bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border-indigo-500/30'
                      }`}
                      title="Ri-identifica su TMDb o converti tra Film e Serie TV"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      Ri-identifica
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteMedia(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {isTv ? 'Elimina Serie' : 'Elimina Film'}
                    </button>
                  </div>
                )}
              </div>

              {/* Title & Original Title */}
              <h2 className="text-lg sm:text-2xl md:text-3xl font-extrabold text-white tracking-tight leading-snug">
                {detail.title}
              </h2>
              {detail.originalTitle &&
                detail.originalTitle.toLowerCase() !== detail.title.toLowerCase() && (
                  <p className="text-xs sm:text-sm text-slate-400 italic mt-0.5 line-clamp-1">
                    {detail.originalTitle}
                  </p>
                )}
              {detail.tagline && (
                <p className="hidden sm:block text-sm text-amber-400/90 font-medium italic mt-1">
                  “{detail.tagline}”
                </p>
              )}

              {/* Stats Row */}
              <div className="flex flex-wrap items-center gap-2.5 sm:gap-4 mt-2 sm:mt-3 text-xs sm:text-sm text-slate-300">
                {detail.rating && (
                  <div className="inline-flex items-center gap-1 px-2 sm:px-3 py-0.5 sm:py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold">
                    <Star className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-amber-400 text-amber-400" />
                    <span>{detail.rating.toFixed(1)}</span>
                    <span className="hidden sm:inline text-xs text-slate-400 font-normal">/ 10</span>
                  </div>
                )}

                {detail.year && (
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    {detail.year}
                  </span>
                )}

                {detail.runtime && (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    {detail.runtime} min
                  </span>
                )}

                {isTv && (episodes.length > 0 || videoFiles.length > 0) && (
                  <span className="text-indigo-400 font-semibold text-xs sm:text-sm">
                    {seasons.length > 0 ? `${seasons.length} Stag. • ` : ''}
                    {episodes.length || videoFiles.length} Ep.
                  </span>
                )}

                {detail.fileDate && (
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-xs font-medium"
                    title="Data e ora del file sul NAS"
                  >
                    Inserito:{' '}
                    {new Date(detail.fileDate).toLocaleString('it-IT', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                )}
              </div>

              {/* Desktop Genres & Synopsis inside right column */}
              <div className="hidden md:block">
                {detail.genres?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-4">
                    {detail.genres.map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => {
                          onFilterGenre(g);
                          onClose();
                        }}
                        className="px-3 py-1 rounded-full text-xs font-medium bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-slate-200 border border-slate-700 transition-colors cursor-pointer"
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                )}

                <div className="mt-5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Trama / Sinossi
                  </h4>
                  <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-line">
                    {detail.overview || 'Nessuna descrizione presente nel file .nfo.'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Mobile Action Buttons & Confirmation Box */}
          {!confirmDeleteMedia && (
            <div className="sm:hidden mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowReidentify((v) => !v);
                  setReidentifyType(detail.type === 'tvshow' ? 'tvshow' : 'movie');
                  setReidentifyQuery(detail.title || '');
                  setReidentifyYear(detail.year ? String(detail.year) : '');
                  setReidentifyResults([]);
                  setReidentifyError('');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                  showReidentify
                    ? 'bg-amber-500 text-slate-950 border-amber-400'
                    : 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                }`}
              >
                <Wand2 className="w-3.5 h-3.5" />
                Ri-identifica
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteMedia(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-300 border border-rose-500/30 text-xs font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {isTv ? 'Elimina Serie TV' : 'Elimina Film'}
              </button>
            </div>
          )}

          {/* Inline Re-identify / Switch Type Panel */}
          {showReidentify && (
            <div className="my-4 p-4 rounded-xl bg-slate-950/90 border border-indigo-500/40 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                    <Wand2 className="w-4 h-4 text-indigo-400" />
                    Ri-identifica / Modifica NFO
                  </div>
                  <div className="flex items-center bg-slate-900 p-0.5 rounded-lg border border-slate-800 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setReidentifyMode('tmdb')}
                      className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                        reidentifyMode === 'tmdb'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Cerca su TMDb
                    </button>
                    <button
                      type="button"
                      onClick={() => setReidentifyMode('manual')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-semibold cursor-pointer ${
                        reidentifyMode === 'manual'
                          ? 'bg-amber-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Edit3 className="w-3 h-3" />
                      Compila NFO manualmente
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex items-center bg-slate-900 p-1 rounded-lg border border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setReidentifyType('movie');
                        setReidentifyResults([]);
                      }}
                      className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                        reidentifyType === 'movie'
                          ? 'bg-amber-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Film
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReidentifyType('tvshow');
                        setReidentifyResults([]);
                      }}
                      className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                        reidentifyType === 'tvshow'
                          ? 'bg-indigo-500 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Serie TV
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowReidentify(false)}
                    className="p-1 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {reidentifyMode === 'manual' ? (
                <ManualNfoForm
                  mode="edit"
                  mediaType={reidentifyType}
                  initialValues={manualEditInitialValues}
                  saving={reidentifying}
                  submitLabel="Salva .archos.nfo sul NAS"
                  onSubmit={handleSaveManualNfo}
                  onCancel={() => setShowReidentify(false)}
                />
              ) : (
                <>
                  <form
                    onSubmit={handleSearchReidentify}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs"
                  >
                    <div className="sm:col-span-7">
                      <input
                        type="text"
                        value={reidentifyQuery}
                        onChange={(e) => setReidentifyQuery(e.target.value)}
                        placeholder={
                          reidentifyType === 'tvshow' ? 'Titolo Serie TV...' : 'Titolo Film...'
                        }
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <input
                        type="number"
                        value={reidentifyYear}
                        onChange={(e) => setReidentifyYear(e.target.value)}
                        placeholder="Anno"
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <button
                        type="submit"
                        disabled={reidentifySearching}
                        className="w-full py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        {reidentifySearching ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Search className="w-3.5 h-3.5" />
                        )}
                        {reidentifySearching ? 'Ricerca...' : 'Cerca su TMDb'}
                      </button>
                    </div>
                  </form>

                  {reidentifyError && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-rose-300">{reidentifyError}</p>
                      <button
                        type="button"
                        onClick={() => setReidentifyMode('manual')}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-xs font-semibold cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Compila NFO manualmente
                      </button>
                    </div>
                  )}

                  {reidentifyResults.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-1">
                      {reidentifyResults.map((r) => (
                        <div
                          key={r.tmdbId}
                          className="flex gap-2.5 p-2.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-indigo-500/40"
                        >
                          <div className="w-12 h-18 rounded bg-slate-950 overflow-hidden shrink-0 border border-slate-800">
                            {r.posterUrl ? (
                              <img
                                src={r.posterUrl}
                                alt={r.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-slate-700">
                                <Film className="w-4 h-4" />
                              </div>
                            )}
                          </div>
                          <div className="flex-1 min-w-0 flex flex-col justify-between gap-1.5">
                            <div>
                              <div className="font-bold text-xs text-white truncate">{r.title}</div>
                              <div className="text-[10px] text-slate-400">
                                {r.year || '—'} • TMDb {r.tmdbId}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={reidentifying}
                              onClick={() => handleApplyReidentify(r.tmdbId)}
                              className="self-end px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                            >
                              {reidentifying ? 'Applicazione...' : 'Applica'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {confirmDeleteMedia && (
            <div className="my-4 p-3.5 sm:p-4 rounded-xl bg-rose-950/60 border border-rose-500/50 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1 min-w-0">
                  <p className="font-bold text-rose-200 text-sm">
                    Confermi l&apos;eliminazione di &ldquo;{detail.title}&rdquo;?
                  </p>
                  <p className="text-rose-300/90 font-mono break-all">
                    {detail.videoPath || detail.folderPath}
                  </p>
                </div>
              </div>

              <label className="flex items-start sm:items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deletePhysicalFiles}
                  onChange={(e) => setDeletePhysicalFiles(e.target.checked)}
                  className="mt-0.5 sm:mt-0 rounded border-slate-700 bg-slate-900 text-rose-500 focus:ring-rose-500"
                />
                <span>
                  Elimina fisicamente anche i file video, il file <code>.nfo</code> e le locandine dal NAS
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDeleteMedia}
                  className="flex-1 sm:flex-none px-3.5 py-2 sm:py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs transition-colors cursor-pointer disabled:opacity-50"
                >
                  {deleting ? 'Eliminazione...' : 'Sì, elimina definitivamente'}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDeleteMedia(false)}
                  className="flex-1 sm:flex-none px-3.5 py-2 sm:py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition-colors cursor-pointer"
                >
                  Annulla
                </button>
              </div>
            </div>
          )}

          {/* Mobile/Tablet Genres & Synopsis (below header row) */}
          <div className="md:hidden mt-4">
            {detail.genres?.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-3">
                {detail.genres.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      onFilterGenre(g);
                      onClose();
                    }}
                    className="px-2.5 py-1 rounded-full text-xs font-medium bg-slate-800 text-slate-200 border border-slate-700"
                  >
                    {g}
                  </button>
                ))}
              </div>
            )}

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
                Trama / Sinossi
              </h4>
              <p className="text-xs sm:text-sm text-slate-200 leading-relaxed whitespace-pre-line">
                {detail.overview || 'Nessuna descrizione presente nel file .nfo.'}
              </p>
            </div>
          </div>

          {/* Directors, Writers, Studios, Countries & External Links */}
          <div className="mt-5 pt-4 border-t border-slate-800/80">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {detail.directors?.length > 0 && (
                <div>
                  <span className="text-slate-400 font-semibold flex items-center gap-1.5 mb-1">
                    <User className="w-3.5 h-3.5 text-amber-400" />
                    Regia / Autore:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {detail.directors.map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => {
                          onFilterDirector(d);
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-800/90 hover:bg-amber-500/20 text-amber-300 border border-slate-700 cursor-pointer"
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {detail.writers?.length > 0 && (
                <div>
                  <span className="text-slate-400 font-semibold flex items-center gap-1.5 mb-1">
                    <User className="w-3.5 h-3.5 text-indigo-400" />
                    Sceneggiatura:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {detail.writers.slice(0, 8).map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => {
                          onFilterDirector(w);
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-800/90 hover:bg-indigo-500/20 text-slate-200 border border-slate-700 cursor-pointer"
                      >
                        {w}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {detail.studios?.length > 0 && (
                <div>
                  <span className="text-slate-400 font-semibold flex items-center gap-1.5 mb-1">
                    <Building2 className="w-3.5 h-3.5 text-slate-400" />
                    Produzione / Studio:
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {detail.studios.slice(0, 5).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          onFilterStudio(s);
                          onClose();
                        }}
                        className="px-2 py-0.5 rounded bg-slate-800/70 hover:bg-slate-700 text-slate-300 cursor-pointer"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {detail.countries?.length > 0 && (
                <div>
                  <span className="text-slate-400 font-semibold flex items-center gap-1.5 mb-1">
                    <Globe className="w-3.5 h-3.5 text-slate-400" />
                    Paese:
                  </span>
                  <span className="text-slate-300">{detail.countries.join(', ')}</span>
                </div>
              )}
            </div>

            {/* Primary Stream + External Links (Play, VLC, IMDb, TMDb, Trailer) */}
            <div className="flex flex-wrap items-center gap-2 mt-4">
              {!isTv && (videoFiles[0]?.fullPath || detail.videoPath) && (() => {
                const moviePath = videoFiles[0]?.fullPath || detail.videoPath;
                const movieFormat =
                  videoFiles[0]?.format ||
                  detail.videoFormat ||
                  formatExtUpper(moviePath);
                const baseStream = {
                  videoPath: moviePath,
                  itemId: detail.id,
                  type: 'movie',
                  title: detail.title,
                  posterPath: detail.posterPath || '',
                  remotePoster: detail.remotePoster || '',
                  format: movieFormat,
                };
                const resumeMs = detail.progress?.positionMs || 0;
                const hasResume = resumeMs > 0;
                return (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        if (!hasResume && detail.watched) {
                          handlePlayFromStart(baseStream);
                        } else {
                          setActiveStream({
                            ...baseStream,
                            startPositionMs: resumeMs,
                          });
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition-colors shadow cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-slate-950" />
                      {hasResume
                        ? `Riprendi (${formatDurationMs(resumeMs)})`
                        : detail.watched
                          ? "Guarda dall'inizio"
                          : 'Riproduci Film'}
                    </button>
                    {hasResume && (
                      <button
                        type="button"
                        onClick={() => handlePlayFromStart(baseStream)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                        title="Azzera il punto di ripresa e riproduci dall'inizio"
                      >
                        Guarda dall&apos;inizio
                      </button>
                    )}
                    <a
                      href={buildExternalVideoUrl(moviePath, detail.title)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 text-xs font-semibold transition-colors"
                      title="Apri in player esterno (VLC / Nova / MX)"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      {IS_ANDROID ? 'Apri in Player' : 'VLC (.m3u)'}
                    </a>
                  </>
                );
              })()}

              {!isTv && (() => {
                const moviePath = videoFiles[0]?.fullPath || detail.videoPath || '';
                const hasMovieProgress = (detail.progress?.positionMs || 0) > 0;
                return (
                  <>
                    <button
                      type="button"
                      disabled={togglingWatchedKey === 'movie'}
                      onClick={() =>
                        handleToggleWatched({
                          videoPath: moviePath,
                          itemId: detail.id,
                          type: 'movie',
                          title: detail.title,
                          nextWatched: !detail.watched,
                          resetProgress: detail.watched,
                          toggleKey: 'movie',
                        })
                      }
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                        detail.watched
                          ? 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border-emerald-500/40'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                      }`}
                      title={
                        detail.watched
                          ? 'Segna film come non visto'
                          : 'Segna film come già visto'
                      }
                    >
                      <Flag
                        className={`w-3.5 h-3.5 ${
                          detail.watched ? 'fill-emerald-400 text-emerald-400' : 'text-slate-400'
                        }`}
                      />
                      {detail.watched ? 'Segna come non visto' : 'Segna come visto'}
                    </button>
                    {!detail.watched && hasMovieProgress && (
                      <button
                        type="button"
                        disabled={togglingWatchedKey === 'movie-unwatch'}
                        onClick={() =>
                          handleToggleWatched({
                            videoPath: moviePath,
                            itemId: detail.id,
                            type: 'movie',
                            title: detail.title,
                            nextWatched: false,
                            resetProgress: true,
                            toggleKey: 'movie-unwatch',
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                        title="Azzera avanzamento e segna come non visto"
                      >
                        Segna come non visto
                      </button>
                    )}
                  </>
                );
              })()}
              {isTv && (episodes.some((e) => e.videoPath) || videoFiles.length > 0) && (
                <a
                  href={buildExternalSeriesUrl(detail.id, { title: detail.title })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition-colors shadow"
                  title="Apri playlist della serie in player esterno (VLC / Nova / MX)"
                >
                  <Play className="w-3.5 h-3.5 fill-slate-950" />
                  {IS_ANDROID ? 'Riproduci Serie in Player' : 'Riproduci Serie in VLC (.m3u)'}
                </a>
              )}
              <button
                type="button"
                disabled={togglingFavorite}
                onClick={handleToggleFavorite}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                  detail.favorite
                    ? 'bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border-rose-500/40'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                }`}
                title={detail.favorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}
              >
                {detail.favorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}
              </button>

              {detail.imdbId && (
                <a
                  href={`https://www.imdb.com/title/${detail.imdbId}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-xs font-semibold transition-colors"
                >
                  IMDb ({detail.imdbId})
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              {detail.tmdbId && (
                <a
                  href={`https://www.themoviedb.org/${isTv ? 'tv' : 'movie'}/${detail.tmdbId}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-xs font-semibold transition-colors"
                >
                  TMDb ({detail.tmdbId})
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              {detail.trailers?.length > 0 && (
                <a
                  href={detail.trailers[0]}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-semibold transition-colors"
                >
                  <Play className="w-3.5 h-3.5 fill-rose-400" />
                  Guarda Trailer
                </a>
              )}
            </div>
          </div>

          {/* Posizione File Video sul NAS */}
          <div className="mt-6 sm:mt-8 pt-5 sm:pt-6 border-t border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-amber-400 shrink-0" />
                {isTv
                  ? `Posizione Cartelle e File Video (${videoFiles.length} file)`
                  : `Posizione File Video sul NAS`}
              </h3>

              {isTv && videoFiles.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllSeriesFiles((v) => !v)}
                  className="text-xs font-semibold text-amber-400 hover:text-amber-300 underline cursor-pointer"
                >
                  {showAllSeriesFiles
                    ? 'Nascondi elenco file'
                    : `Mostra tutti i ${videoFiles.length} file`}
                </button>
              )}
            </div>

            <div className="space-y-2.5 text-xs">
              {/* Cartella principale / Cartelle stagioni */}
              <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                    <FolderOpen className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-400 font-medium">
                        {isTv ? 'Cartella principale Serie TV' : 'Cartella sul NAS'}
                      </div>
                      <div className="font-mono text-slate-200 break-all text-[11px] sm:text-xs">
                        {detail.folderPath}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyPath(detail.folderPath, 'main-folder')}
                    className="self-end sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 shrink-0 transition-colors cursor-pointer"
                  >
                    {copiedKey === 'main-folder' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        Copiato
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copia cartella
                      </>
                    )}
                  </button>
                </div>

                {/* Sottocartelle stagioni se presenti */}
                {isTv &&
                  videoFolders.filter(
                    (f) => f.toLowerCase() !== (detail.folderPath || '').toLowerCase()
                  ).length > 0 && (
                    <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                      <div className="text-[11px] text-slate-400 font-medium">
                        Cartelle stagioni / episodi:
                      </div>
                      {videoFolders
                        .filter(
                          (f) => f.toLowerCase() !== (detail.folderPath || '').toLowerCase()
                        )
                        .map((folder, idx) => (
                          <div
                            key={folder}
                            className="flex items-center justify-between gap-2 pl-2 py-1 rounded bg-slate-900/70"
                          >
                            <span className="font-mono text-slate-300 break-all text-[11px]">
                              {folder}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopyPath(folder, `subfolder-${idx}`)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 shrink-0 cursor-pointer"
                            >
                              {copiedKey === `subfolder-${idx}` ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        ))}
                    </div>
                  )}
              </div>

              {/* Per i Film: mostra direttamente tutti i file video trovati (1 o più) */}
              {!isTv && (
                <div className="space-y-2">
                  {videoFiles.length > 0 ? (
                    videoFiles.map((vf, idx) => (
                      <div
                        key={vf.fullPath}
                        className="bg-slate-950/90 p-3 rounded-xl border border-slate-800 space-y-2"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                            <FileVideo className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] text-slate-400 font-medium">
                                  File Video {videoFiles.length > 1 ? `#${idx + 1}` : ''}
                                </span>
                                {vf.format && (
                                  <span className="px-1.5 py-0.2 rounded bg-slate-800 text-amber-300 font-mono text-[10px]">
                                    {vf.format}
                                  </span>
                                )}
                                {vf.sizeBytes && (
                                  <span className="px-1.5 py-0.2 rounded bg-emerald-500/10 text-emerald-300 font-mono text-[10px]">
                                    {formatBytes(vf.sizeBytes)}
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-slate-100 break-all text-[11px] sm:text-xs mt-0.5">
                                {vf.fullPath}
                              </div>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 self-end sm:self-auto">
                            <button
                              type="button"
                              onClick={() =>
                                setActiveStream({
                                  videoPath: vf.fullPath,
                                  itemId: detail.id,
                                  type: 'movie',
                                  title: detail.title,
                                  subtitle: videoFiles.length > 1 ? `File #${idx + 1}` : '',
                                  posterPath: detail.posterPath || '',
                                  remotePoster: detail.remotePoster || '',
                                  startPositionMs: detail.progress?.positionMs || 0,
                                  format: vf.format || formatExtUpper(vf.fullPath),
                                })
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold transition-colors cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5 fill-slate-950" />
                              {detail.progress?.positionMs > 0 ? 'Riprendi' : 'Riproduci'}
                            </button>
                            <a
                              href={buildExternalVideoUrl(vf.fullPath, detail.title)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
                              title="Apri in player esterno"
                            >
                              <ExternalLink className="w-3.5 h-3.5 text-amber-400" />
                              {IS_ANDROID ? 'Player' : 'VLC'}
                            </a>
                            <button
                              type="button"
                              onClick={() => startRenameVideo(vf.fullPath)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 transition-colors cursor-pointer"
                              title="Rinomina il file video e i file associati (.nfo, locandine, sottotitoli)"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              Rinomina
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyPath(vf.fullPath, `movie-vf-${idx}`)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 transition-colors cursor-pointer"
                            >
                              {copiedKey === `movie-vf-${idx}` ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                                  Copiato
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  Copia percorso
                                </>
                              )}
                            </button>
                          </div>
                        </div>

                        {renamingVideoPath === vf.fullPath && (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleConfirmRenameVideo(vf.fullPath);
                            }}
                            className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-slate-900 border border-indigo-500/40 text-xs"
                          >
                            <div className="flex-1 min-w-[200px] flex items-center bg-slate-950 border border-slate-700 rounded-lg overflow-hidden">
                              <input
                                type="text"
                                value={renameValue}
                                onChange={(e) => setRenameValue(e.target.value)}
                                className="flex-1 px-2.5 py-1.5 bg-transparent text-white font-mono focus:outline-none"
                                placeholder="Nuovo nome file..."
                                autoFocus
                              />
                              <span className="px-2 py-1.5 bg-slate-800 text-slate-400 font-mono text-[11px] border-l border-slate-700">
                                {splitFileBase(vf.fullPath).ext}
                              </span>
                            </div>
                            <button
                              type="submit"
                              disabled={renaming || !renameValue.trim()}
                              className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer disabled:opacity-50"
                            >
                              {renaming ? 'Salvataggio...' : 'Conferma'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingVideoPath(null)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                            >
                              Annulla
                            </button>
                          </form>
                        )}
                      </div>
                    ))
                  ) : detail.videoPath ? (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-slate-950/90 p-3 rounded-xl border border-slate-800">
                      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                        <FileVideo className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
                        <div className="min-w-0">
                          <div className="text-[11px] text-slate-400 font-medium">
                            Percorso File Video
                          </div>
                          <div className="font-mono text-slate-100 break-all text-[11px] sm:text-xs">
                            {detail.videoPath}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 self-end sm:self-auto">
                        <button
                          type="button"
                          onClick={() =>
                            setActiveStream({
                              videoPath: detail.videoPath,
                              itemId: detail.id,
                              type: 'movie',
                              title: detail.title,
                              posterPath: detail.posterPath || '',
                              remotePoster: detail.remotePoster || '',
                              startPositionMs: detail.progress?.positionMs || 0,
                              format: detail.videoFormat || formatExtUpper(detail.videoPath),
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold transition-colors cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5 fill-slate-950" />
                          {detail.progress?.positionMs > 0 ? 'Riprendi' : 'Riproduci'}
                        </button>
                        <a
                          href={buildExternalVideoUrl(detail.videoPath, detail.title)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
                          title="Apri in player esterno"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-amber-400" />
                          {IS_ANDROID ? 'Player' : 'VLC'}
                        </a>
                        <button
                          type="button"
                          onClick={() => handleCopyPath(detail.videoPath, 'movie-video')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 transition-colors cursor-pointer"
                        >
                          {copiedKey === 'movie-video' ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              Copiato
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copia percorso
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}

              {/* Per le Serie TV: elenco espandibile di tutti i file video */}
              {isTv && (showAllSeriesFiles || episodes.length === 0) && videoFiles.length > 0 && (
                <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 space-y-1.5 max-h-72 overflow-y-auto">
                  <div className="text-[11px] font-semibold text-slate-400 mb-2">
                    Elenco completo file video sul NAS ({videoFiles.length}):
                  </div>
                  {videoFiles.map((vf, idx) => (
                    <div
                      key={vf.fullPath}
                      className="p-2 rounded-lg bg-slate-900/80 border border-slate-800/70 space-y-2"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <FileVideo className="w-3.5 h-3.5 text-indigo-400 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <div className="font-mono text-slate-200 break-all text-[11px]">
                              {vf.fullPath}
                            </div>
                            <div className="flex items-center gap-2 text-[10px] text-slate-400 mt-0.5">
                              <span>{vf.format}</span>
                              {vf.sizeBytes && (
                                <>
                                  <span>•</span>
                                  <span className="text-emerald-400">
                                    {formatBytes(vf.sizeBytes)}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setActiveStream({
                                videoPath: vf.fullPath,
                                title: detail.title,
                                subtitle: vf.name,
                                format: vf.format || formatExtUpper(vf.fullPath),
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer"
                          >
                            <Play className="w-3 h-3 fill-slate-950" />
                            <span>Riproduci</span>
                          </button>
                          <a
                            href={buildExternalVideoUrl(vf.fullPath, `${detail.title} - ${vf.name}`)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700"
                            title="Apri in player esterno"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>{IS_ANDROID ? 'Player' : 'VLC'}</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => handleCopyPath(vf.fullPath, `tv-vf-${idx}`)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                          >
                            {copiedKey === `tv-vf-${idx}` ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span>Copiato</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copia</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => startRenameVideo(vf.fullPath)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-500/15 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/30 cursor-pointer"
                            title="Rinomina questo file video e i file associati"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteVideoPath(vf.fullPath)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 cursor-pointer"
                            title="Elimina questo file episodio dal NAS"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      {renamingVideoPath === vf.fullPath && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleConfirmRenameVideo(vf.fullPath);
                          }}
                          className="flex flex-wrap items-center gap-2 p-2 rounded bg-slate-900 border border-indigo-500/40 text-xs"
                        >
                          <div className="flex-1 min-w-[180px] flex items-center bg-slate-950 border border-slate-700 rounded overflow-hidden">
                            <input
                              type="text"
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              className="flex-1 px-2 py-1 bg-transparent text-white font-mono focus:outline-none"
                              autoFocus
                            />
                            <span className="px-2 py-1 bg-slate-800 text-slate-400 font-mono text-[10px] border-l border-slate-700">
                              {splitFileBase(vf.fullPath).ext}
                            </span>
                          </div>
                          <button
                            type="submit"
                            disabled={renaming || !renameValue.trim()}
                            className="px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer disabled:opacity-50"
                          >
                            {renaming ? 'Salvataggio...' : 'Rinomina'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingVideoPath(null)}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                          >
                            Annulla
                          </button>
                        </form>
                      )}

                      {confirmDeleteVideoPath === vf.fullPath && (
                        <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded bg-rose-950/60 border border-rose-500/40 text-xs">
                          <span className="text-rose-200 font-medium">
                            Eliminare definitivamente questo file dal NAS?
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deleting}
                              onClick={() => handleDeleteVideoFile(vf.fullPath)}
                              className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                            >
                              {deleting ? 'Eliminazione...' : 'Conferma'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteVideoPath(null)}
                              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                            >
                              Annulla
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Percorso file NFO */}
              {detail.nfoPath && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/60 border border-slate-800/60 text-[11px] text-slate-400">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileCode className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span className="font-mono break-all">NFO: {detail.nfoPath}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyPath(detail.nfoPath, 'nfo-path')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 shrink-0 cursor-pointer"
                  >
                    {copiedKey === 'nfo-path' ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* TV Series Seasons & Episodes */}
          {isTv && episodes.length > 0 && (
            <div className="mt-6 sm:mt-8 pt-5 sm:pt-6 border-t border-slate-800">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                  <Tv className="w-4 h-4 text-indigo-400" />
                  Episodi e Posizione File ({episodes.length})
                </h3>

                <div className="flex flex-wrap items-center gap-2">
                  {selectedSeason !== null && seasonEpisodes.some((e) => e.videoPath) && (
                    <a
                      href={buildExternalSeriesUrl(detail.id, {
                        season: selectedSeason,
                        title: `${detail.title} - Stagione ${selectedSeason}`,
                      })}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 text-xs font-semibold shrink-0 transition-colors"
                      title={`Apri Stagione ${selectedSeason} in player esterno`}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      {IS_ANDROID
                        ? `Stagione ${selectedSeason} in Player`
                        : `Stagione ${selectedSeason} in VLC (.m3u)`}
                    </a>
                  )}
                  {seasons.length > 0 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                      {seasons.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setSelectedSeason(s)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 transition-colors cursor-pointer ${
                            selectedSeason === s
                              ? 'bg-indigo-600 text-white shadow'
                              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                          }`}
                        >
                          Stagione {s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {loading ? (
                <p className="text-xs text-slate-400 py-4">Caricamento episodi...</p>
              ) : (
                <div className="space-y-2.5 max-h-[55vh] sm:max-h-96 overflow-y-auto pr-0.5 sm:pr-1">
                  {seasonEpisodes.map((ep) => (
                    <div
                      key={ep.id}
                      className="p-3 sm:p-3.5 rounded-xl bg-slate-950/70 border border-slate-800/80 hover:border-slate-700 transition-colors"
                    >
                      <div className="flex items-start sm:items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2.5 min-w-0">
                          <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-mono text-xs font-bold shrink-0">
                            S{String(ep.season).padStart(2, '0')}E
                            {String(ep.episode).padStart(2, '0')}
                          </span>
                          <h4 className="font-bold text-xs sm:text-sm text-slate-100 break-words">
                            {ep.title}
                          </h4>
                          {ep.watched && (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-bold uppercase shrink-0"
                              title="Episodio già visto"
                            >
                              <Flag className="w-2.5 h-2.5 fill-emerald-400 text-emerald-400" />
                              Visto
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 sm:gap-3 shrink-0 text-xs text-slate-400">
                          {ep.sizeBytes && (
                            <span className="hidden sm:inline font-mono text-emerald-400">
                              {formatBytes(ep.sizeBytes)}
                            </span>
                          )}
                          {ep.rating && (
                            <span className="inline-flex items-center gap-1 text-amber-400 font-semibold">
                              <Star className="w-3 h-3 fill-amber-400" />
                              {ep.rating.toFixed(1)}
                            </span>
                          )}
                          {ep.videoPath && (
                            <>
                              <button
                                type="button"
                                disabled={togglingWatchedKey === `ep-${ep.id}`}
                                onClick={() =>
                                  handleToggleWatched({
                                    videoPath: ep.videoPath,
                                    itemId: detail.id,
                                    type: 'episode',
                                    title: detail.title,
                                    subtitle: `S${String(ep.season).padStart(2, '0')}E${String(
                                      ep.episode
                                    ).padStart(2, '0')} - ${ep.title}`,
                                    season: ep.season,
                                    episode: ep.episode,
                                    nextWatched: !ep.watched,
                                    resetProgress: ep.watched,
                                    toggleKey: `ep-${ep.id}`,
                                  })
                                }
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border transition-colors cursor-pointer disabled:opacity-50 ${
                                  ep.watched
                                    ? 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border-emerald-500/40'
                                    : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                                }`}
                                title={
                                  ep.watched
                                    ? 'Segna episodio come non visto'
                                    : 'Segna episodio come già visto'
                                }
                              >
                                <Flag
                                  className={`w-3.5 h-3.5 ${
                                    ep.watched ? 'fill-emerald-400 text-emerald-400' : 'text-slate-400'
                                  }`}
                                />
                                <span className="hidden sm:inline text-[11px] font-semibold">
                                  {ep.watched ? 'Segna come non visto' : 'Segna come visto'}
                                </span>
                              </button>
                              {!ep.watched && (ep.progress?.positionMs || 0) > 0 && (
                                <button
                                  type="button"
                                  disabled={togglingWatchedKey === `ep-unwatch-${ep.id}`}
                                  onClick={() =>
                                    handleToggleWatched({
                                      videoPath: ep.videoPath,
                                      itemId: detail.id,
                                      type: 'episode',
                                      title: detail.title,
                                      subtitle: `S${String(ep.season).padStart(2, '0')}E${String(
                                        ep.episode
                                      ).padStart(2, '0')} - ${ep.title}`,
                                      season: ep.season,
                                      episode: ep.episode,
                                      nextWatched: false,
                                      resetProgress: true,
                                      toggleKey: `ep-unwatch-${ep.id}`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                                  title="Azzera avanzamento e segna episodio come non visto"
                                >
                                  <span className="text-[11px] font-semibold">
                                    Segna come non visto
                                  </span>
                                </button>
                              )}
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteEpisodeId(ep.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 transition-colors cursor-pointer"
                            title="Elimina questo episodio"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline text-[11px] font-semibold">
                              Elimina
                            </span>
                          </button>
                        </div>
                      </div>

                      {/* Box di conferma eliminazione singolo Episodio */}
                      {confirmDeleteEpisodeId === ep.id && (
                        <div className="mt-3 p-3 rounded-xl bg-rose-950/60 border border-rose-500/50 space-y-2.5 text-xs">
                          <div className="flex items-start gap-2 text-rose-200 font-semibold">
                            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                            <span>
                              Confermi l&apos;eliminazione di S
                              {String(ep.season).padStart(2, '0')}E
                              {String(ep.episode).padStart(2, '0')} &ldquo;{ep.title}&rdquo;?
                            </span>
                          </div>
                          <label className="flex items-start sm:items-center gap-2 text-slate-200 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={deletePhysicalFiles}
                              onChange={(e) => setDeletePhysicalFiles(e.target.checked)}
                              className="mt-0.5 sm:mt-0 rounded border-slate-700 bg-slate-900 text-rose-500 focus:ring-rose-500"
                            />
                            <span>
                              Elimina fisicamente il file video e il file <code>.nfo</code> dal NAS
                            </span>
                          </label>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={deleting}
                              onClick={() => handleDeleteEpisode(ep.id)}
                              className="flex-1 sm:flex-none px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer disabled:opacity-50"
                            >
                              {deleting ? 'Eliminazione...' : 'Conferma'}
                            </button>
                            <button
                              type="button"
                              disabled={deleting}
                              onClick={() => setConfirmDeleteEpisodeId(null)}
                              className="flex-1 sm:flex-none px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold cursor-pointer"
                            >
                              Annulla
                            </button>
                          </div>
                        </div>
                      )}

                      {ep.overview && (
                        <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                          {ep.overview}
                        </p>
                      )}

                      {/* Episode Video File Path */}
                      {(ep.videoPath || ep.nfoPath) && (
                        <div className="mt-2.5 pt-2 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-start gap-1.5 min-w-0 text-slate-400">
                            <FileVideo className="w-3.5 h-3.5 text-indigo-400 shrink-0 mt-0.5" />
                            <span className="font-mono text-slate-300 break-all">
                              {ep.videoPath || ep.videoFileName || ep.nfoPath}
                            </span>
                          </div>
                          {ep.videoPath && (() => {
                            const epSubtitle = `S${String(ep.season).padStart(2, '0')}E${String(
                              ep.episode
                            ).padStart(2, '0')} - ${ep.title}`;
                            const epBaseStream = {
                              videoPath: ep.videoPath,
                              itemId: detail.id,
                              type: 'episode',
                              title: detail.title,
                              subtitle: epSubtitle,
                              season: ep.season,
                              episode: ep.episode,
                              posterPath: detail.posterPath || '',
                              remotePoster: detail.remotePoster || '',
                              format: formatExtUpper(ep.videoPath),
                            };
                            const epResumeMs = ep.progress?.positionMs || 0;
                            const epHasResume = epResumeMs > 0;
                            return (
                              <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 self-end sm:self-auto">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!epHasResume && ep.watched) {
                                      handlePlayFromStart(epBaseStream);
                                    } else {
                                      setActiveStream({
                                        ...epBaseStream,
                                        startPositionMs: epResumeMs,
                                      });
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer"
                                >
                                  <Play className="w-3 h-3 fill-slate-950" />
                                  <span>
                                    {epHasResume
                                      ? `Riprendi (${formatDurationMs(epResumeMs)})`
                                      : ep.watched
                                        ? "Guarda dall'inizio"
                                        : 'Riproduci'}
                                  </span>
                                </button>
                                {epHasResume && (
                                  <button
                                    type="button"
                                    onClick={() => handlePlayFromStart(epBaseStream)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold cursor-pointer"
                                    title="Azzera il punto di ripresa e riproduci dall'inizio"
                                  >
                                    <span>Dall&apos;inizio</span>
                                  </button>
                                )}
                                <a
                                  href={buildExternalVideoUrl(
                                    ep.videoPath,
                                    `${detail.title} S${String(ep.season).padStart(
                                      2,
                                      '0'
                                    )}E${String(ep.episode).padStart(2, '0')} - ${ep.title}`
                                  )}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700"
                                  title="Apri in player esterno"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>{IS_ANDROID ? 'Player' : 'VLC'}</span>
                                </a>
                                <button
                                  type="button"
                                  onClick={() => handleCopyPath(ep.videoPath, `ep-${ep.id}`)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                                >
                                  {copiedKey === `ep-${ep.id}` ? (
                                    <>
                                      <Check className="w-3 h-3 text-emerald-400" />
                                      <span>Copiato</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" />
                                      <span>Copia percorso</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => startRenameVideo(ep.videoPath)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-500/15 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/30 cursor-pointer"
                                  title="Rinomina il file episodio e i file associati"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>Rinomina</span>
                                </button>
                              </div>
                            );
                          })()}
                        </div>
                      )}
                      {ep.progress?.positionMs > 0 && ep.progress?.durationMs > 0 && (
                        <div className="mt-2 h-1 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-amber-400"
                            style={{
                              width: `${Math.min(
                                100,
                                Math.round((ep.progress.positionMs / ep.progress.durationMs) * 100)
                              )}%`,
                            }}
                          />
                        </div>
                      )}
                      {ep.videoPath && renamingVideoPath === ep.videoPath && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleConfirmRenameVideo(ep.videoPath);
                          }}
                          className="mt-2 flex flex-wrap items-center gap-2 p-2 rounded-lg bg-slate-900 border border-indigo-500/40 text-xs"
                        >
                          <div className="flex-1 min-w-[180px] flex items-center bg-slate-950 border border-slate-700 rounded overflow-hidden">
                            <input
                              type="text"
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              className="flex-1 px-2 py-1 bg-transparent text-white font-mono focus:outline-none"
                              autoFocus
                            />
                            <span className="px-2 py-1 bg-slate-800 text-slate-400 font-mono text-[10px] border-l border-slate-700">
                              {splitFileBase(ep.videoPath).ext}
                            </span>
                          </div>
                          <button
                            type="submit"
                            disabled={renaming || !renameValue.trim()}
                            className="px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer disabled:opacity-50"
                          >
                            {renaming ? 'Salvataggio...' : 'Conferma'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingVideoPath(null)}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                          >
                            Annulla
                          </button>
                        </form>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Cast Section */}
          {detail.actors?.length > 0 && (
            <div className="mt-6 sm:mt-8 pt-5 sm:pt-6 border-t border-slate-800">
              <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2 mb-3">
                <Users className="w-4 h-4 text-amber-400" />
                Cast ({detail.actors.length} attori)
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-60 overflow-y-auto pr-1">
                {detail.actors.map((actor) => (
                  <button
                    key={`${actor.name}-${actor.role}`}
                    type="button"
                    onClick={() => {
                      onFilterActor(actor.name);
                      onClose();
                    }}
                    className="flex items-center gap-2 p-2 rounded-lg bg-slate-950/60 hover:bg-slate-800 border border-slate-800/80 hover:border-amber-500/40 text-left transition-colors cursor-pointer"
                  >
                    <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-slate-800 flex items-center justify-center text-xs font-bold text-amber-400 shrink-0">
                      {actor.name.charAt(0)}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-200 truncate">
                        {actor.name}
                      </div>
                      {actor.role && (
                        <div className="text-[10px] sm:text-[11px] text-slate-400 truncate">
                          {actor.role}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Tags */}
          {detail.tags?.length > 0 && (
            <div className="mt-6 pt-4 border-t border-slate-800">
              <div className="flex items-center gap-1.5 text-xs text-slate-400 mb-2">
                <Tag className="w-3.5 h-3.5" />
                <span>Tag:</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {detail.tags.map((t) => (
                  <span
                    key={t}
                    className="px-2 py-0.5 rounded bg-slate-950 text-slate-400 border border-slate-800 text-[11px]"
                  >
                    #{t}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {activeStream && (
        <VideoPlayerModal
          stream={activeStream}
          onClose={() => setActiveStream(null)}
          onProgressChanged={async () => {
            await refreshDetailFromServer();
            if (onChanged) await onChanged();
          }}
        />
      )}
    </div>
  );
}
