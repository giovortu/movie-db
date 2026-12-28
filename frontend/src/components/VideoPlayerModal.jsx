import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  X,
  Play,
  ExternalLink,
  Copy,
  Check,
  AlertTriangle,
  Subtitles,
  Info,
} from 'lucide-react';
import { buildExternalVideoUrl, isAndroidBrowser } from '../utils/streamLinks.js';

const IS_ANDROID = isAndroidBrowser();

const BROWSER_LIMITED_FORMATS = new Set([
  'MKV',
  'AVI',
  'DIVX',
  'XVID',
  'WMV',
  'TS',
  'M2TS',
  'MTS',
  'ISO',
  'FLV',
  'VOB',
  'RM',
  'RMVB',
]);

export default function VideoPlayerModal({ stream, onClose, onProgressChanged }) {
  const [tracks, setTracks] = useState([]);
  const [playbackError, setPlaybackError] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const videoRef = useRef(null);
  const lastSyncRef = useRef(0);
  const resumedRef = useRef(false);

  const videoPath = stream?.videoPath || '';
  const displayTitle = stream?.subtitle
    ? `${stream.title} - ${stream.subtitle}`
    : stream?.title || 'Riproduzione';
  const formatUpper = String(stream?.format || '').toUpperCase();
  const isLimitedBrowserFormat = BROWSER_LIMITED_FORMATS.has(formatUpper);

  const streamUrl = `/api/stream?path=${encodeURIComponent(videoPath)}`;
  const externalPlayerUrl = buildExternalVideoUrl(videoPath, displayTitle);
  const externalPlayerLabel = IS_ANDROID ? 'Apri in Player' : 'Apri in VLC (.m3u)';

  const syncProgress = useCallback(
    async (forceCompleted = false) => {
      const vid = videoRef.current;
      if (!vid || !videoPath) return;
      const durationMs =
        Number.isFinite(vid.duration) && vid.duration > 0 ? Math.round(vid.duration * 1000) : 0;
      const positionMs = forceCompleted
        ? Math.max(durationMs, 1000)
        : Math.round((vid.currentTime || 0) * 1000);
      if (!forceCompleted && positionMs < 3000) return;

      lastSyncRef.current = Date.now();
      try {
        await fetch('/api/progress', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            videoPath,
            itemId: stream?.itemId || '',
            type: stream?.type || 'movie',
            title: stream?.title || '',
            subtitle: stream?.subtitle || '',
            season: stream?.season ?? null,
            episode: stream?.episode ?? null,
            posterPath: stream?.posterPath || '',
            remotePoster: stream?.remotePoster || '',
            positionMs,
            durationMs,
          }),
        });
        if (onProgressChanged) onProgressChanged();
      } catch {
        // ignore network error while syncing progress
      }
    },
    [videoPath, stream, onProgressChanged]
  );

  const handleClose = useCallback(() => {
    syncProgress(false);
    onClose();
  }, [syncProgress, onClose]);

  useEffect(() => {
    setPlaybackError(false);
    setTracks([]);
    resumedRef.current = false;
    lastSyncRef.current = 0;
    if (!videoPath) return;

    let cancelled = false;
    fetch(`/api/stream/subtitles?videoPath=${encodeURIComponent(videoPath)}`)
      .then((r) => (r.ok ? r.json() : { tracks: [] }))
      .then((data) => {
        if (!cancelled) setTracks(data.tracks || []);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [videoPath]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleClose]);

  const handleCopyStreamUrl = () => {
    const absUrl = `${window.location.origin}${streamUrl}`;
    navigator.clipboard.writeText(absUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  if (!stream || !videoPath) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-2 sm:p-6 bg-black/90 backdrop-blur-md"
      onClick={(e) => {
        e.stopPropagation();
        handleClose();
      }}
    >
      <div
        className="w-full max-w-5xl bg-slate-950 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="px-4 py-3 bg-slate-900/95 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
              <Play className="w-4 h-4 fill-emerald-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold text-white truncate">
                  {stream.title}
                </h3>
                {formatUpper && (
                  <span className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 border border-slate-700 font-mono text-[10px] shrink-0">
                    {formatUpper}
                  </span>
                )}
              </div>
              {stream.subtitle && (
                <p className="text-xs text-indigo-300 truncate">{stream.subtitle}</p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="p-2 rounded-xl bg-slate-800 hover:bg-amber-500 text-slate-200 hover:text-slate-950 transition-colors cursor-pointer shrink-0"
            title="Chiudi player (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Video Container */}
        <div className="relative bg-black flex items-center justify-center">
          <video
            ref={videoRef}
            key={streamUrl}
            src={streamUrl}
            controls
            autoPlay
            playsInline
            preload="metadata"
            crossOrigin="anonymous"
            onLoadedMetadata={() => {
              const vid = videoRef.current;
              const startMs = Number(stream?.startPositionMs) || 0;
              if (vid && startMs > 0 && !resumedRef.current) {
                resumedRef.current = true;
                const startSec = startMs / 1000;
                if (!Number.isFinite(vid.duration) || startSec < vid.duration - 2) {
                  vid.currentTime = startSec;
                }
              }
            }}
            onTimeUpdate={() => {
              if (Date.now() - lastSyncRef.current >= 10000) {
                syncProgress(false);
              }
            }}
            onPause={() => syncProgress(false)}
            onEnded={() => syncProgress(true)}
            onError={() => setPlaybackError(true)}
            className="w-full max-h-[68vh] bg-black focus:outline-none"
          >
            {tracks.map((t, idx) => (
              <track
                key={t.url}
                kind="subtitles"
                src={t.url}
                srcLang={t.lang}
                label={t.label}
                default={idx === 0}
              />
            ))}
          </video>
        </div>

        {/* Warning / Codec Tip Banner */}
        {playbackError ? (
          <div className="px-4 py-3 bg-rose-950/70 border-t border-rose-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-200">
            <div className="flex items-start sm:items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5 sm:mt-0" />
              <span>
                Il browser non supporta il codec video o audio di questo file ({formatUpper || 'file'}).
                Usa <strong>{externalPlayerLabel}</strong> per riprodurlo senza limiti.
              </span>
            </div>
            <a
              href={externalPlayerUrl}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold shrink-0 self-end sm:self-auto"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {externalPlayerLabel}
            </a>
          </div>
        ) : (
          isLimitedBrowserFormat && (
            <div className="px-4 py-2 bg-amber-500/10 border-t border-amber-500/20 flex items-center gap-2 text-[11px] text-amber-200">
              <Info className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                I file <strong>{formatUpper}</strong> (o con audio AC3/DTS/HEVC) potrebbero non avere
                audio o video nel browser: in tal caso usa <strong>{externalPlayerLabel}</strong>.
              </span>
            </div>
          )
        )}

        {/* Footer Controls */}
        <div className="px-4 py-3 bg-slate-900/90 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-400 min-w-0">
            {tracks.length > 0 ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-medium">
                <Subtitles className="w-3.5 h-3.5" />
                {tracks.length} sottotitol{tracks.length === 1 ? 'o' : 'i'} (.vtt/.srt)
              </span>
            ) : (
              <span className="text-[11px] text-slate-500 truncate font-mono">
                {videoPath}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyStreamUrl}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold transition-colors cursor-pointer"
            >
              {copiedUrl ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  URL copiato
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copia URL Stream
                </>
              )}
            </button>

            <a
              href={externalPlayerUrl}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold transition-colors"
              title="Apri in player esterno (VLC / Nova / MX / IINA)"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {externalPlayerLabel}
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
