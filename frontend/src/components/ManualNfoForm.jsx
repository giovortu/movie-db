import React, { useState, useEffect } from 'react';
import { Save, Film, Tv, FolderPlus, Image as ImageIcon } from 'lucide-react';

function parseSeasonNumber(value, fallback = 1) {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : fallback;
}

function formatActorsToText(actors) {
  if (!Array.isArray(actors)) return typeof actors === 'string' ? actors : '';
  return actors
    .filter((a) => a && (typeof a === 'string' || a.name))
    .map((a) => {
      if (typeof a === 'string') return a;
      return a.role ? `${a.name} - ${a.role}` : a.name;
    })
    .join('\n');
}

function formatListToCsv(val) {
  if (Array.isArray(val)) return val.filter(Boolean).join(', ');
  return typeof val === 'string' ? val : '';
}

function buildInitialState(initialValues = {}) {
  return {
    title: initialValues.title || '',
    originalTitle: initialValues.originalTitle || '',
    tagline: initialValues.tagline || '',
    showTitle: initialValues.showTitle || '',
    year: initialValues.year ? String(initialValues.year) : '',
    premiered: initialValues.premiered || initialValues.aired || '',
    rating: initialValues.rating ? String(initialValues.rating) : '',
    runtime: initialValues.runtime ? String(initialValues.runtime) : '',
    mpaa: initialValues.mpaa || '',
    outline: initialValues.outline || initialValues.plot || initialValues.overview || '',
    directors: formatListToCsv(initialValues.directors),
    writers: formatListToCsv(initialValues.writers),
    genres: formatListToCsv(initialValues.genres),
    studios: formatListToCsv(initialValues.studios),
    actorsText: formatActorsToText(initialValues.actors),
    posterUrl: initialValues.posterUrl || initialValues.remotePoster || '',
    backdropUrl: initialValues.backdropUrl || initialValues.remoteFanart || '',
    imdbId: initialValues.imdbId || '',
    tmdbId: initialValues.tmdbId || '',
    season: initialValues.season !== undefined && initialValues.season !== null ? String(initialValues.season) : '1',
    episode: initialValues.episode !== undefined && initialValues.episode !== null ? String(initialValues.episode) : '1',
    folderName: initialValues.folderName || '',
    fileName: initialValues.fileName || '',
  };
}

export default function ManualNfoForm({
  mode = 'unmatched', // 'unmatched' | 'edit' | 'create'
  mediaType = 'movie', // 'movie' | 'episode' | 'tvshow'
  onMediaTypeChange = null,
  initialValues = {},
  saving = false,
  submitLabel = 'Salva .archos.nfo sul NAS',
  onSubmit,
  onCancel = null,
}) {
  const [form, setForm] = useState(() => buildInitialState(initialValues));

  useEffect(() => {
    setForm(buildInitialState(initialValues));
  }, [initialValues]);

  const setField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.title.trim() || saving) return;

    const meta = {
      title: form.title.trim(),
      originalTitle: form.originalTitle.trim(),
      tagline: form.tagline.trim(),
      showTitle: form.showTitle.trim(),
      year: form.year ? parseInt(form.year, 10) : null,
      premiered: form.premiered.trim(),
      aired: form.premiered.trim(),
      rating: form.rating ? parseFloat(form.rating) : null,
      runtime: form.runtime ? parseInt(form.runtime, 10) : null,
      mpaa: form.mpaa.trim(),
      outline: form.outline.trim(),
      plot: form.outline.trim(),
      directors: form.directors,
      writers: form.writers,
      genres: form.genres,
      studios: form.studios,
      actors: form.actorsText,
      posterUrl: form.posterUrl.trim(),
      backdropUrl: form.backdropUrl.trim(),
      imdbId: form.imdbId.trim(),
      tmdbId: form.tmdbId.trim(),
      season: parseSeasonNumber(form.season, 1),
      episode: Number(form.episode) || 1,
    };

    onSubmit({
      type: mediaType,
      folderName: form.folderName.trim(),
      fileName: form.fileName.trim(),
      meta,
    });
  };

  const suggestedFolder = form.title.trim()
    ? form.year.trim()
      ? `${form.title.trim()} (${form.year.trim()})`
      : form.title.trim()
    : 'Titolo Film (Anno)';

  return (
    <form
      onSubmit={handleSubmit}
      className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
          {mode === 'create' ? (
            <>
              <FolderPlus className="w-4 h-4" />
              Nuova Scheda .archos.nfo Manuale (senza file video)
            </>
          ) : mode === 'edit' ? (
            <>Compilazione / Modifica Manuale .archos.nfo</>
          ) : (
            <>Compilazione Manuale File .archos.nfo (Nova Video Player)</>
          )}
        </h4>

        {mode === 'create' && onMediaTypeChange && (
          <div className="flex items-center bg-slate-900 p-1 rounded-lg border border-slate-800">
            <button
              type="button"
              onClick={() => onMediaTypeChange('movie')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                mediaType === 'movie'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              Film
            </button>
            <button
              type="button"
              onClick={() => onMediaTypeChange('tvshow')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                mediaType === 'tvshow'
                  ? 'bg-indigo-500 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Tv className="w-3.5 h-3.5" />
              Serie TV
            </button>
          </div>
        )}
      </div>

      {/* Standalone NAS Path Options */}
      {mode === 'create' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs p-3 rounded-lg bg-slate-900/60 border border-slate-800/80">
          <div>
            <label className="block text-slate-400 mb-1">
              Cartella sul NAS (opzionale)
            </label>
            <input
              type="text"
              value={form.folderName}
              onChange={(e) => setField('folderName', e.target.value)}
              placeholder={suggestedFolder}
              className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white font-mono"
            />
          </div>
          {mediaType === 'movie' && (
            <div>
              <label className="block text-slate-400 mb-1">
                Nome file .archos.nfo (opzionale)
              </label>
              <input
                type="text"
                value={form.fileName}
                onChange={(e) => setField('fileName', e.target.value)}
                placeholder={form.title.trim() || 'NomeFile'}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white font-mono"
              />
            </div>
          )}
        </div>
      )}

      {/* Core Metadata */}
      <div className="grid grid-cols-1 sm:grid-cols-6 gap-3 text-xs">
        <div className="sm:col-span-4">
          <label className="block text-slate-400 mb-1">
            {mediaType === 'episode'
              ? 'Titolo Episodio *'
              : mediaType === 'tvshow'
                ? 'Titolo Serie TV *'
                : 'Titolo Film *'}
          </label>
          <input
            type="text"
            required
            value={form.title}
            onChange={(e) => setField('title', e.target.value)}
            placeholder="Es. Il film introvabile"
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-slate-400 mb-1">Anno</label>
          <input
            type="number"
            min="1888"
            max="2100"
            value={form.year}
            onChange={(e) => setField('year', e.target.value)}
            placeholder="2024"
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
          />
        </div>

        <div className="sm:col-span-3">
          <label className="block text-slate-400 mb-1">Titolo Originale</label>
          <input
            type="text"
            value={form.originalTitle}
            onChange={(e) => setField('originalTitle', e.target.value)}
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
          />
        </div>

        <div className="sm:col-span-3">
          <label className="block text-slate-400 mb-1">Tagline</label>
          <input
            type="text"
            value={form.tagline}
            onChange={(e) => setField('tagline', e.target.value)}
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
          />
        </div>

        {mediaType === 'episode' && (
          <>
            <div className="sm:col-span-4">
              <label className="block text-slate-400 mb-1">Titolo Serie TV</label>
              <input
                type="text"
                value={form.showTitle}
                onChange={(e) => setField('showTitle', e.target.value)}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
              />
            </div>
            <div className="sm:col-span-1">
              <label className="block text-slate-400 mb-1">Stag.</label>
              <input
                type="number"
                min="0"
                value={form.season}
                onChange={(e) => setField('season', e.target.value)}
                className="w-full px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white font-mono"
              />
            </div>
            <div className="sm:col-span-1">
              <label className="block text-slate-400 mb-1">Ep.</label>
              <input
                type="number"
                min="1"
                value={form.episode}
                onChange={(e) => setField('episode', e.target.value)}
                className="w-full px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white font-mono"
              />
            </div>
          </>
        )}

        <div className="sm:col-span-1">
          <label className="block text-slate-400 mb-1">Voto (0-10)</label>
          <input
            type="number"
            step="0.1"
            min="0"
            max="10"
            value={form.rating}
            onChange={(e) => setField('rating', e.target.value)}
            placeholder="7.5"
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
          />
        </div>

        <div className="sm:col-span-1">
          <label className="block text-slate-400 mb-1">Durata (min)</label>
          <input
            type="number"
            min="1"
            value={form.runtime}
            onChange={(e) => setField('runtime', e.target.value)}
            placeholder="110"
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-slate-400 mb-1">
            {mediaType === 'episode' ? 'Data messa in onda' : 'Data uscita (YYYY-MM-DD)'}
          </label>
          <input
            type="text"
            value={form.premiered}
            onChange={(e) => setField('premiered', e.target.value)}
            placeholder="2024-05-15"
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white font-mono"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-slate-400 mb-1">Classificazione (MPAA)</label>
          <input
            type="text"
            value={form.mpaa}
            onChange={(e) => setField('mpaa', e.target.value)}
            placeholder="PG-13 / T / VM14"
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
          />
        </div>

        <div className="sm:col-span-3">
          <label className="block text-slate-400 mb-1">Generi (separati da virgola)</label>
          <input
            type="text"
            value={form.genres}
            onChange={(e) => setField('genres', e.target.value)}
            placeholder="Dramma, Fantascienza, Thriller"
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
          />
        </div>

        <div className="sm:col-span-3">
          <label className="block text-slate-400 mb-1">Studio / Casa di produzione</label>
          <input
            type="text"
            value={form.studios}
            onChange={(e) => setField('studios', e.target.value)}
            placeholder="A24, Warner Bros."
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
          />
        </div>

        <div className="sm:col-span-3">
          <label className="block text-slate-400 mb-1">Regista (separati da virgola)</label>
          <input
            type="text"
            value={form.directors}
            onChange={(e) => setField('directors', e.target.value)}
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
          />
        </div>

        <div className="sm:col-span-3">
          <label className="block text-slate-400 mb-1">Sceneggiatori (separati da virgola)</label>
          <input
            type="text"
            value={form.writers}
            onChange={(e) => setField('writers', e.target.value)}
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
          />
        </div>

        <div className="sm:col-span-6">
          <label className="block text-slate-400 mb-1">Trama / Sinossi</label>
          <textarea
            rows={3}
            value={form.outline}
            onChange={(e) => setField('outline', e.target.value)}
            placeholder="Inserisci la trama del film o della serie..."
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
          />
        </div>

        <div className="sm:col-span-6">
          <label className="block text-slate-400 mb-1">
            Cast / Attori (uno per riga: <code>Nome Attore - Ruolo</code>)
          </label>
          <textarea
            rows={3}
            value={form.actorsText}
            onChange={(e) => setField('actorsText', e.target.value)}
            placeholder={'Mario Rossi - Protagonista\nGiulia Bianchi - Antagonista'}
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white font-mono"
          />
        </div>

        {/* Artwork URLs & External IDs */}
        <div className="sm:col-span-3">
          <label className="block text-slate-400 mb-1 flex items-center gap-1">
            <ImageIcon className="w-3.5 h-3.5 text-amber-400" />
            URL Locandina (Poster)
          </label>
          <div className="flex items-center gap-2">
            <input
              type="url"
              value={form.posterUrl}
              onChange={(e) => setField('posterUrl', e.target.value)}
              placeholder="https://..."
              className="flex-1 px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
            />
            {form.posterUrl.startsWith('http') && (
              <img
                src={form.posterUrl}
                alt="Anteprima poster"
                className="w-9 h-12 rounded object-cover border border-slate-700 shrink-0"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            )}
          </div>
        </div>

        <div className="sm:col-span-3">
          <label className="block text-slate-400 mb-1 flex items-center gap-1">
            <ImageIcon className="w-3.5 h-3.5 text-indigo-400" />
            URL Sfondo (Fanart / Backdrop)
          </label>
          <input
            type="url"
            value={form.backdropUrl}
            onChange={(e) => setField('backdropUrl', e.target.value)}
            placeholder="https://..."
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
          />
        </div>

        <div className="sm:col-span-3">
          <label className="block text-slate-400 mb-1">IMDb ID (opzionale)</label>
          <input
            type="text"
            value={form.imdbId}
            onChange={(e) => setField('imdbId', e.target.value)}
            placeholder="tt1234567"
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white font-mono"
          />
        </div>

        <div className="sm:col-span-3">
          <label className="block text-slate-400 mb-1">TMDb ID (opzionale)</label>
          <input
            type="text"
            value={form.tmdbId}
            onChange={(e) => setField('tmdbId', e.target.value)}
            placeholder="12345"
            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white font-mono"
          />
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800/80">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs cursor-pointer"
          >
            Annulla
          </button>
        )}
        <button
          type="submit"
          disabled={saving || !form.title.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-50"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Salvataggio...' : submitLabel}
        </button>
      </div>
    </form>
  );
}
