export function isAndroidBrowser() {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
}

export function buildAndroidIntentUrl({
  relativePath,
  mimeType,
  title = '',
  fallbackRelativePath = '',
}) {
  if (typeof window === 'undefined' || !window.location) {
    return relativePath;
  }
  const scheme = (window.location.protocol || 'http:').replace(':', '') || 'http';
  const host = window.location.host;
  const fallbackUrl = fallbackRelativePath
    ? `${window.location.origin}${fallbackRelativePath}`
    : '';

  const extras = [
    'action=android.intent.action.VIEW',
    `scheme=${scheme}`,
    `type=${mimeType}`,
  ];
  if (title) {
    extras.push(`S.title=${encodeURIComponent(title)}`);
  }
  if (fallbackUrl) {
    extras.push(`S.browser_fallback_url=${encodeURIComponent(fallbackUrl)}`);
  }

  return `intent://${host}${relativePath}#Intent;${extras.join(';')};end`;
}

export function buildExternalVideoUrl(videoPath, title = '') {
  const m3uPath = `/api/stream/playlist.m3u?path=${encodeURIComponent(
    videoPath
  )}&title=${encodeURIComponent(title || '')}`;
  if (!isAndroidBrowser()) {
    return m3uPath;
  }
  const streamPath = `/api/stream?path=${encodeURIComponent(videoPath)}`;
  return buildAndroidIntentUrl({
    relativePath: streamPath,
    mimeType: 'video/*',
    title,
    fallbackRelativePath: m3uPath,
  });
}

export function buildExternalSeriesUrl(showId, { season = null, title = '' } = {}) {
  const seasonQuery =
    season !== null && season !== undefined ? `?season=${encodeURIComponent(season)}` : '';
  const m3uPath = `/api/stream/series/${encodeURIComponent(showId)}/playlist.m3u${seasonQuery}`;
  if (!isAndroidBrowser()) {
    return m3uPath;
  }
  return buildAndroidIntentUrl({
    relativePath: m3uPath,
    mimeType: 'audio/x-mpegurl',
    title,
    fallbackRelativePath: m3uPath,
  });
}
