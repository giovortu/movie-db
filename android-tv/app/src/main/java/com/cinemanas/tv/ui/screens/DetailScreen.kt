package com.cinemanas.tv.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.automirrored.filled.PlaylistPlay
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import coil.size.Precision
import com.cinemanas.tv.data.ApiClient
import com.cinemanas.tv.data.Episode
import com.cinemanas.tv.data.MediaDetail
import com.cinemanas.tv.data.PlayableItem
import com.cinemanas.tv.data.PlaybackRequest
import com.cinemanas.tv.data.PlayerMode
import com.cinemanas.tv.data.WatchProgressEntry
import com.cinemanas.tv.data.WatchedTogglePayload
import com.cinemanas.tv.player.formatTimeMs
import com.cinemanas.tv.ui.theme.AccentAmber
import com.cinemanas.tv.ui.theme.AccentEmerald
import com.cinemanas.tv.ui.theme.AccentIndigo
import com.cinemanas.tv.ui.theme.BgPrimary
import com.cinemanas.tv.ui.theme.BorderSubtle
import com.cinemanas.tv.ui.theme.SurfaceCard
import com.cinemanas.tv.ui.theme.SurfaceElevated
import com.cinemanas.tv.ui.theme.TextMuted
import com.cinemanas.tv.ui.theme.TextPrimary
import com.cinemanas.tv.ui.theme.TextSecondary
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun DetailScreen(
    itemId: String,
    baseUrl: String,
    apiClient: ApiClient,
    playerMode: PlayerMode,
    refreshToken: Int,
    isCompact: Boolean = false,
    isTvDevice: Boolean = true,
    onPlayConfigured: (PlaybackRequest) -> Unit,
    onPlayExoPlayer: (PlaybackRequest) -> Unit,
    onPlayExternal: (PlayableItem, Long, MediaDetail) -> Unit,
    onPlaySeriesM3u: (MediaDetail, Int?) -> Unit,
    onWatchedChanged: () -> Unit = {},
    onBack: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var detail by remember { mutableStateOf<MediaDetail?>(null) }
    var progressMap by remember { mutableStateOf<Map<String, WatchProgressEntry>>(emptyMap()) }
    var selectedSeason by remember { mutableIntStateOf(1) }
    var loading by remember { mutableStateOf(true) }
    var togglingWatched by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    BackHandler(onBack = onBack)

    LaunchedEffect(itemId, baseUrl, refreshToken) {
        if (detail == null) loading = true
        error = null
        try {
            val (d, prog) = coroutineScope {
                val detailDef = async { apiClient.getMediaDetail(baseUrl, itemId) }
                val progDef = async {
                    apiClient.getProgressCached(baseUrl, forceRefresh = refreshToken > 0)
                }
                detailDef.await() to progDef.await()
            }
            detail = d
            if (d.episodes.isNotEmpty()) {
                val seasons = d.episodes.map { it.season }.distinct().sorted()
                if (!seasons.contains(selectedSeason)) {
                    selectedSeason = seasons.firstOrNull() ?: 1
                }
            }
            progressMap = prog.associateBy { it.videoPath.replace("\\", "/").lowercase() }
        } catch (e: Exception) {
            error = e.message ?: "Errore caricamento scheda"
        } finally {
            loading = false
        }
    }

    fun progressForPath(vp: String?): WatchProgressEntry? {
        if (vp.isNullOrBlank()) return null
        return progressMap[vp.replace("\\", "/").lowercase()]
    }

    fun toggleWatchedState(payload: WatchedTogglePayload) {
        if (togglingWatched) return
        scope.launch {
            togglingWatched = true
            runCatching {
                apiClient.setWatched(baseUrl, payload)
                val updated = apiClient.getMediaDetail(baseUrl, itemId)
                detail = updated
                val prog = apiClient.getProgressCached(baseUrl, forceRefresh = true)
                progressMap = prog.associateBy { it.videoPath.replace("\\", "/").lowercase() }
                onWatchedChanged()
            }
            togglingWatched = false
        }
    }

    when {
        loading && detail == null -> {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = AccentAmber)
            }
        }
        error != null && detail == null -> {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(error.orEmpty(), color = TextMuted)
                    Spacer(Modifier.height(12.dp))
                    TvDetailActionButton(
                        label = "Indietro",
                        icon = Icons.AutoMirrored.Filled.ArrowBack,
                        onClick = onBack,
                    )
                }
            }
        }
        detail != null -> {
            val d = detail!!
            val isTv = d.type == "tvshow"
            val context = LocalContext.current
            val fanart = remember(baseUrl, d.fanartUrl, d.remoteFanart, d.posterUrl) {
                ApiClient.resolveUrl(
                    baseUrl,
                    d.fanartUrl.ifBlank { d.remoteFanart }.ifBlank { d.posterUrl }
                )
            }
            val poster = remember(baseUrl, d.posterUrl, d.remotePoster) {
                ApiClient.resolveUrl(baseUrl, d.posterUrl.ifBlank { d.remotePoster })
            }
            val fanartRequest = remember(fanart, context) {
                if (fanart.isBlank()) null
                else ImageRequest.Builder(context)
                    .data(fanart)
                    .size(960, 540)
                    .precision(Precision.INEXACT)
                    .allowRgb565(true)
                    .crossfade(150)
                    .build()
            }
            val posterRequest = remember(poster, context) {
                if (poster.isBlank()) null
                else ImageRequest.Builder(context)
                    .data(poster)
                    .size(300, 450)
                    .precision(Precision.INEXACT)
                    .allowRgb565(true)
                    .crossfade(false)
                    .build()
            }
            val seasons = remember(d.episodes) {
                d.episodes.map { it.season }.distinct().sorted()
            }
            val seasonEpisodes = remember(d.episodes, selectedSeason) {
                d.episodes.filter { it.season == selectedSeason }
            }

            fun buildMovieRequest(): PlaybackRequest? {
                val vp = d.videoFiles.firstOrNull()?.fullPath ?: d.videoPath
                if (vp.isBlank()) return null
                val prog = progressForPath(vp)
                val format = d.videoFiles.firstOrNull()?.format ?: d.videoFormat
                return PlaybackRequest(
                    itemId = d.id,
                    type = "movie",
                    title = d.title,
                    posterPath = d.posterPath,
                    remotePoster = d.remotePoster,
                    queue = listOf(PlayableItem(videoPath = vp, title = d.title, format = format)),
                    startIndex = 0,
                    startPositionMs = prog?.positionMs ?: 0L,
                )
            }

            fun buildEpisodeRequest(ep: Episode, fromStart: Boolean = false): PlaybackRequest? {
                if (ep.videoPath.isBlank()) return null
                val prog = if (fromStart) null else progressForPath(ep.videoPath)
                val queue = d.episodes
                    .filter { it.season == ep.season && it.videoPath.isNotBlank() }
                    .map { e ->
                        PlayableItem(
                            videoPath = e.videoPath,
                            title = d.title,
                            subtitle = "S${e.season.toString().padStart(2, '0')}E${e.episode.toString().padStart(2, '0')} - ${e.title}",
                            season = e.season,
                            episode = e.episode,
                        )
                    }
                val startIdx = queue.indexOfFirst { it.videoPath.equals(ep.videoPath, ignoreCase = true) }
                    .coerceAtLeast(0)
                return PlaybackRequest(
                    itemId = d.id,
                    type = "episode",
                    title = d.title,
                    subtitle = queue.getOrNull(startIdx)?.subtitle.orEmpty(),
                    posterPath = d.posterPath,
                    remotePoster = d.remotePoster,
                    queue = queue,
                    startIndex = startIdx,
                    startPositionMs = prog?.positionMs ?: 0L,
                )
            }

            fun playFromStart(req: PlaybackRequest, videoPath: String) {
                scope.launch {
                    runCatching {
                        apiClient.deleteProgress(
                            baseUrl = baseUrl,
                            videoPath = videoPath,
                            itemId = d.id,
                            clearWatched = true,
                        )
                        detail = apiClient.getMediaDetail(baseUrl, itemId)
                        val prog = apiClient.getProgressCached(baseUrl, forceRefresh = true)
                        progressMap = prog.associateBy { it.videoPath.replace("\\", "/").lowercase() }
                        onWatchedChanged()
                    }
                    onPlayConfigured(req.copy(startPositionMs = 0L))
                }
            }

            Box(modifier = Modifier.fillMaxSize().background(BgPrimary)) {
                if (fanartRequest != null) {
                    AsyncImage(
                        model = fanartRequest,
                        contentDescription = d.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                }
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                listOf(
                                    BgPrimary.copy(alpha = 0.72f),
                                    BgPrimary.copy(alpha = 0.92f),
                                    BgPrimary,
                                )
                            )
                        )
                )

                LazyColumn(
                    modifier = Modifier
                        .fillMaxSize()
                        .then(if (!isTvDevice) Modifier.systemBarsPadding() else Modifier),
                    contentPadding = PaddingValues(
                        horizontal = if (isCompact) 16.dp else 36.dp,
                        vertical = if (isCompact) 14.dp else 26.dp,
                    ),
                    verticalArrangement = Arrangement.spacedBy(if (isCompact) 16.dp else 20.dp)
                ) {
                    // Header row: Poster + Title + Metadata + Action Buttons
                    item {
                        val primaryPlayFocus = remember(d.id) { FocusRequester() }
                        LaunchedEffect(d.id, isTvDevice) {
                            if (isTvDevice) {
                                runCatching { primaryPlayFocus.requestFocus() }
                            }
                        }

                        val headerActionButtons: @Composable () -> Unit = {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                TvDetailActionButton(
                                    label = "Indietro",
                                    icon = Icons.AutoMirrored.Filled.ArrowBack,
                                    containerColor = BgPrimary.copy(alpha = 0.65f),
                                    contentColor = TextPrimary,
                                    borderColor = BorderSubtle,
                                    onClick = onBack,
                                )

                                if (!isTv) {
                                    val req = buildMovieRequest()
                                    if (req != null) {
                                        val movieVideoPath = req.queue.first().videoPath
                                        val prog = progressForPath(movieVideoPath)
                                        val hasResume = prog != null && prog.positionMs > 0L
                                        TvDetailActionButton(
                                            label = when {
                                                hasResume -> "Riprendi (${formatTimeMs(prog!!.positionMs)}) • ${playerMode.label.substringBefore(" ")}"
                                                d.watched -> "Guarda dall'inizio"
                                                else -> "Riproduci (${playerMode.label.substringBefore(" ")})"
                                            },
                                            icon = Icons.Default.PlayArrow,
                                            containerColor = AccentEmerald,
                                            focusedContainerColor = Color(0xFF34D399),
                                            contentColor = BgPrimary,
                                            focusedContentColor = BgPrimary,
                                            borderColor = AccentEmerald,
                                            modifier = Modifier.focusRequester(primaryPlayFocus),
                                            onClick = {
                                                if (!hasResume && d.watched) {
                                                    playFromStart(req, movieVideoPath)
                                                } else {
                                                    onPlayConfigured(req)
                                                }
                                            },
                                        )

                                        if (hasResume) {
                                            TvDetailActionButton(
                                                label = "Guarda dall'inizio",
                                                containerColor = SurfaceElevated,
                                                contentColor = TextPrimary,
                                                onClick = { playFromStart(req, movieVideoPath) },
                                            )
                                        }

                                        if (playerMode != PlayerMode.EXOPLAYER) {
                                            TvDetailActionButton(
                                                label = "Player Integrato",
                                                icon = Icons.Default.PlayArrow,
                                                iconTint = AccentAmber,
                                                containerColor = SurfaceElevated,
                                                contentColor = TextPrimary,
                                                onClick = { onPlayExoPlayer(req) },
                                            )
                                        } else {
                                            TvDetailActionButton(
                                                label = "VLC / Nova",
                                                icon = Icons.AutoMirrored.Filled.OpenInNew,
                                                iconTint = AccentAmber,
                                                containerColor = SurfaceElevated,
                                                contentColor = TextPrimary,
                                                onClick = {
                                                    onPlayExternal(req.queue.first(), req.startPositionMs, d)
                                                },
                                            )
                                        }
                                    }

                                    val movieVideoPath = d.videoFiles.firstOrNull()?.fullPath ?: d.videoPath
                                    val movieHasProgress = (progressForPath(movieVideoPath)?.positionMs ?: 0L) > 0L
                                    TvDetailActionButton(
                                        label = if (d.watched) "Segna come non visto" else "Segna come visto",
                                        icon = Icons.Default.Flag,
                                        iconTint = if (d.watched) AccentEmerald else TextMuted,
                                        containerColor = if (d.watched) AccentEmerald.copy(alpha = 0.22f) else SurfaceElevated,
                                        contentColor = if (d.watched) AccentEmerald else TextPrimary,
                                        borderColor = if (d.watched) AccentEmerald else BorderSubtle,
                                        enabled = !togglingWatched,
                                        onClick = {
                                            toggleWatchedState(
                                                WatchedTogglePayload(
                                                    videoPath = movieVideoPath,
                                                    itemId = d.id,
                                                    type = "movie",
                                                    title = d.title,
                                                    posterPath = d.posterPath,
                                                    remotePoster = d.remotePoster,
                                                    watched = !d.watched,
                                                    resetProgress = d.watched,
                                                )
                                            )
                                        },
                                    )
                                    if (!d.watched && movieHasProgress) {
                                        TvDetailActionButton(
                                            label = "Segna come non visto",
                                            containerColor = SurfaceElevated,
                                            contentColor = TextPrimary,
                                            borderColor = BorderSubtle,
                                            enabled = !togglingWatched,
                                            onClick = {
                                                toggleWatchedState(
                                                    WatchedTogglePayload(
                                                        videoPath = movieVideoPath,
                                                        itemId = d.id,
                                                        type = "movie",
                                                        title = d.title,
                                                        posterPath = d.posterPath,
                                                        remotePoster = d.remotePoster,
                                                        watched = false,
                                                        resetProgress = true,
                                                    )
                                                )
                                            },
                                        )
                                    }
                                } else {
                                    val playableEpisodes = d.episodes.filter { it.videoPath.isNotBlank() }
                                    val inProgressEp = playableEpisodes
                                        .mapNotNull { ep -> progressForPath(ep.videoPath)?.takeIf { it.positionMs > 0L }?.let { ep to it } }
                                        .maxByOrNull { it.second.updatedAt }
                                        ?.first
                                    val targetEp = inProgressEp
                                        ?: playableEpisodes.firstOrNull { !it.watched }
                                        ?: playableEpisodes.firstOrNull()
                                    if (targetEp != null) {
                                        val req = buildEpisodeRequest(targetEp)
                                        if (req != null) {
                                            val epProg = progressForPath(targetEp.videoPath)
                                            val epHasResume = epProg != null && epProg.positionMs > 0L
                                            val epCode = "S${targetEp.season.toString().padStart(2, '0')}E${targetEp.episode.toString().padStart(2, '0')}"
                                            TvDetailActionButton(
                                                label = when {
                                                    epHasResume -> "Riprendi $epCode (${formatTimeMs(epProg!!.positionMs)})"
                                                    targetEp.watched -> "Guarda $epCode dall'inizio"
                                                    else -> "Riproduci $epCode"
                                                },
                                                icon = Icons.Default.PlayArrow,
                                                containerColor = AccentEmerald,
                                                focusedContainerColor = Color(0xFF34D399),
                                                contentColor = BgPrimary,
                                                focusedContentColor = BgPrimary,
                                                borderColor = AccentEmerald,
                                                modifier = Modifier.focusRequester(primaryPlayFocus),
                                                onClick = {
                                                    if (!epHasResume && targetEp.watched) {
                                                        playFromStart(req, targetEp.videoPath)
                                                    } else {
                                                        onPlayConfigured(req)
                                                    }
                                                },
                                            )
                                            if (epHasResume) {
                                                TvDetailActionButton(
                                                    label = "Dall'inizio",
                                                    containerColor = SurfaceElevated,
                                                    contentColor = TextPrimary,
                                                    onClick = { playFromStart(req, targetEp.videoPath) },
                                                )
                                            }
                                        }
                                    }
                                    if (d.episodes.any { it.videoPath.isNotBlank() } || d.videoFiles.isNotEmpty()) {
                                        TvDetailActionButton(
                                            label = "Serie completa (.m3u)",
                                            icon = Icons.AutoMirrored.Filled.PlaylistPlay,
                                            containerColor = AccentAmber,
                                            focusedContainerColor = Color(0xFFFCD34D),
                                            contentColor = BgPrimary,
                                            focusedContentColor = BgPrimary,
                                            borderColor = AccentAmber,
                                            onClick = { onPlaySeriesM3u(d, null) },
                                        )
                                    }
                                }
                            }
                        }

                        if (isCompact) {
                            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                                    verticalAlignment = Alignment.Top
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .width(114.dp)
                                            .aspectRatio(2f / 3f)
                                            .clip(RoundedCornerShape(12.dp))
                                            .background(SurfaceCard)
                                    ) {
                                        if (posterRequest != null) {
                                            AsyncImage(
                                                model = posterRequest,
                                                contentDescription = d.title,
                                                contentScale = ContentScale.Crop,
                                                modifier = Modifier.fillMaxSize()
                                            )
                                        }
                                    }

                                    Column(
                                        modifier = Modifier.weight(1f),
                                        verticalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        FlowRow(
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            verticalArrangement = Arrangement.spacedBy(4.dp),
                                        ) {
                                            Box(
                                                modifier = Modifier
                                                    .background(
                                                        if (isTv) AccentIndigo else AccentAmber,
                                                        RoundedCornerShape(6.dp)
                                                    )
                                                    .padding(horizontal = 7.dp, vertical = 2.dp)
                                            ) {
                                                Text(
                                                    text = if (isTv) "SERIE TV" else "FILM",
                                                    color = if (isTv) Color.White else BgPrimary,
                                                    fontSize = 10.sp,
                                                    fontWeight = FontWeight.ExtraBold
                                                )
                                            }
                                            d.year?.let {
                                                Text("$it", color = TextSecondary, fontSize = 13.sp)
                                            }
                                            d.rating?.let { r ->
                                                Row(verticalAlignment = Alignment.CenterVertically) {
                                                    Icon(Icons.Default.Star, null, tint = AccentAmber, modifier = Modifier.size(14.dp))
                                                    Spacer(Modifier.width(3.dp))
                                                    Text(String.format("%.1f", r), color = AccentAmber, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                                                }
                                            }
                                            if (isTv && d.episodeCount > 0) {
                                                Text(
                                                    "${d.seasonCount}s • ${d.episodeCount}e",
                                                    color = AccentIndigo,
                                                    fontSize = 13.sp,
                                                    fontWeight = FontWeight.SemiBold
                                                )
                                            } else if (!isTv && d.runtime != null) {
                                                Text("${d.runtime} min", color = TextSecondary, fontSize = 13.sp)
                                            }
                                        }

                                        Text(
                                            text = d.title,
                                            color = TextPrimary,
                                            fontSize = 22.sp,
                                            lineHeight = 26.sp,
                                            fontWeight = FontWeight.ExtraBold
                                        )

                                        if (d.genres.isNotEmpty()) {
                                            Text(
                                                text = d.genres.joinToString(" • "),
                                                color = AccentAmber,
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.Medium
                                            )
                                        }

                                        if (d.directors.isNotEmpty()) {
                                            Text(
                                                text = "Regia: ${d.directors.take(3).joinToString(", ")}",
                                                color = TextMuted,
                                                fontSize = 11.sp
                                            )
                                        }
                                    }
                                }

                                if (d.overview.isNotBlank()) {
                                    Text(
                                        text = d.overview,
                                        color = TextSecondary,
                                        fontSize = 13.sp,
                                        lineHeight = 19.sp,
                                    )
                                }

                                headerActionButtons()
                            }
                        } else {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(24.dp),
                                verticalAlignment = Alignment.Top
                            ) {
                                Box(
                                    modifier = Modifier
                                        .width(190.dp)
                                        .aspectRatio(2f / 3f)
                                        .clip(RoundedCornerShape(14.dp))
                                        .background(SurfaceCard)
                                ) {
                                    if (posterRequest != null) {
                                        AsyncImage(
                                            model = posterRequest,
                                            contentDescription = d.title,
                                            contentScale = ContentScale.Crop,
                                            modifier = Modifier.fillMaxSize()
                                        )
                                    }
                                }

                                Column(
                                    modifier = Modifier.weight(1f),
                                    verticalArrangement = Arrangement.spacedBy(10.dp)
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .background(
                                                    if (isTv) AccentIndigo else AccentAmber,
                                                    RoundedCornerShape(6.dp)
                                                )
                                                .padding(horizontal = 8.dp, vertical = 3.dp)
                                        ) {
                                            Text(
                                                text = if (isTv) "SERIE TV" else "FILM",
                                                color = if (isTv) Color.White else BgPrimary,
                                                fontSize = 11.sp,
                                                fontWeight = FontWeight.ExtraBold
                                            )
                                        }
                                        d.year?.let {
                                            Text("$it", color = TextSecondary, fontSize = 14.sp)
                                        }
                                        d.rating?.let { r ->
                                            Row(verticalAlignment = Alignment.CenterVertically) {
                                                Icon(Icons.Default.Star, null, tint = AccentAmber, modifier = Modifier.size(16.dp))
                                                Spacer(Modifier.width(4.dp))
                                                Text(String.format("%.1f / 10", r), color = AccentAmber, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                                            }
                                        }
                                        if (isTv && d.episodeCount > 0) {
                                            Text(
                                                "${d.seasonCount} Stag. • ${d.episodeCount} Ep.",
                                                color = AccentIndigo,
                                                fontSize = 14.sp,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                        } else if (!isTv && d.runtime != null) {
                                            Text("${d.runtime} min", color = TextSecondary, fontSize = 14.sp)
                                        }
                                    }

                                    Text(
                                        text = d.title,
                                        color = TextPrimary,
                                        fontSize = 32.sp,
                                        fontWeight = FontWeight.ExtraBold
                                    )

                                    if (d.genres.isNotEmpty()) {
                                        Text(
                                            text = d.genres.joinToString(" • "),
                                            color = AccentAmber,
                                            fontSize = 13.sp,
                                            fontWeight = FontWeight.Medium
                                        )
                                    }

                                    if (d.overview.isNotBlank()) {
                                        Text(
                                            text = d.overview,
                                            color = TextSecondary,
                                            fontSize = 14.sp,
                                            lineHeight = 20.sp,
                                            maxLines = 5,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }

                                    if (d.directors.isNotEmpty()) {
                                        Text(
                                            text = "Regia: ${d.directors.take(3).joinToString(", ")}",
                                            color = TextMuted,
                                            fontSize = 12.sp
                                        )
                                    }

                                    Spacer(Modifier.height(4.dp))
                                    headerActionButtons()
                                }
                            }
                        }
                    }

                    // TV Series Seasons & Episodes
                    if (isTv && d.episodes.isNotEmpty()) {
                        item {
                            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                if (isCompact) {
                                    Text(
                                        text = "Episodi (${d.episodes.size})",
                                        color = TextPrimary,
                                        fontSize = 18.sp,
                                        fontWeight = FontWeight.Bold
                                    )
                                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        items(seasons) { s ->
                                            TvFilterChip(
                                                label = "Stagione $s",
                                                selected = selectedSeason == s,
                                                onClick = { selectedSeason = s }
                                            )
                                        }
                                        if (seasonEpisodes.any { it.videoPath.isNotBlank() }) {
                                            item {
                                                TvFilterChip(
                                                    label = "Stag. $selectedSeason (.m3u)",
                                                    selected = false,
                                                    onClick = { onPlaySeriesM3u(d, selectedSeason) }
                                                )
                                            }
                                        }
                                    }
                                } else {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text(
                                            text = "Episodi (${d.episodes.size})",
                                            color = TextPrimary,
                                            fontSize = 20.sp,
                                            fontWeight = FontWeight.Bold
                                        )
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            if (seasonEpisodes.any { it.videoPath.isNotBlank() }) {
                                                TvFilterChip(
                                                    label = "Stagione $selectedSeason (.m3u)",
                                                    selected = false,
                                                    onClick = { onPlaySeriesM3u(d, selectedSeason) }
                                                )
                                            }
                                            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                items(seasons) { s ->
                                                    TvFilterChip(
                                                        label = "Stagione $s",
                                                        selected = selectedSeason == s,
                                                        onClick = { selectedSeason = s }
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        items(seasonEpisodes, key = { it.id }) { ep ->
                            var focused by remember { mutableStateOf(false) }
                            val prog = progressForPath(ep.videoPath)
                            val epHasResume = prog != null && prog.positionMs > 0L
                            val epCode = "S${ep.season.toString().padStart(2, '0')}E${ep.episode.toString().padStart(2, '0')}"

                            Surface(
                                onClick = {
                                    buildEpisodeRequest(ep)?.let { req ->
                                        if (!epHasResume && ep.watched) {
                                            playFromStart(req, ep.videoPath)
                                        } else {
                                            onPlayConfigured(req)
                                        }
                                    }
                                },
                                shape = RoundedCornerShape(12.dp),
                                color = if (focused) SurfaceElevated else SurfaceCard.copy(alpha = 0.9f),
                                border = BorderStroke(
                                    width = if (focused) 2.dp else 1.dp,
                                    color = if (focused) AccentAmber else BorderSubtle.copy(alpha = 0.5f)
                                ),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .onFocusChanged { focused = it.isFocused }
                            ) {
                                Column(modifier = Modifier.padding(14.dp)) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            modifier = Modifier.weight(1f)
                                        ) {
                                            Box(
                                                modifier = Modifier
                                                    .background(AccentIndigo.copy(alpha = 0.25f), RoundedCornerShape(6.dp))
                                                    .padding(horizontal = 8.dp, vertical = 4.dp)
                                            ) {
                                                Text(
                                                    text = epCode,
                                                    color = Color(0xFFA5B4FC),
                                                    fontSize = 12.sp,
                                                    fontWeight = FontWeight.Bold
                                                )
                                            }
                                            Spacer(Modifier.width(12.dp))
                                            Column(modifier = Modifier.weight(1f)) {
                                                Row(
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                                ) {
                                                    Text(
                                                        text = ep.title,
                                                        color = if (focused) AccentAmber else TextPrimary,
                                                        fontSize = 15.sp,
                                                        fontWeight = FontWeight.Bold,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis,
                                                        modifier = Modifier.weight(1f, fill = false)
                                                    )
                                                    if (ep.watched) {
                                                        Row(
                                                            modifier = Modifier
                                                                .background(AccentEmerald.copy(alpha = 0.2f), RoundedCornerShape(6.dp))
                                                                .padding(horizontal = 6.dp, vertical = 2.dp),
                                                            verticalAlignment = Alignment.CenterVertically
                                                        ) {
                                                            Icon(
                                                                imageVector = Icons.Default.Flag,
                                                                contentDescription = "Episodio visto",
                                                                tint = AccentEmerald,
                                                                modifier = Modifier.size(12.dp)
                                                            )
                                                            Spacer(Modifier.width(3.dp))
                                                            Text(
                                                                text = "VISTO",
                                                                color = AccentEmerald,
                                                                fontSize = 10.sp,
                                                                fontWeight = FontWeight.ExtraBold
                                                            )
                                                        }
                                                    }
                                                }
                                                if (ep.overview.isNotBlank()) {
                                                    Text(
                                                        text = ep.overview,
                                                        color = TextSecondary,
                                                        fontSize = 12.sp,
                                                        maxLines = 2,
                                                        overflow = TextOverflow.Ellipsis
                                                    )
                                                }
                                            }
                                        }

                                        if (ep.videoPath.isNotBlank()) {
                                            Row(
                                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                verticalAlignment = Alignment.CenterVertically
                                            ) {
                                                if (epHasResume) {
                                                    Text(
                                                        text = "Riprendi ${formatTimeMs(prog!!.positionMs)}",
                                                        color = AccentAmber,
                                                        fontSize = 11.sp,
                                                        fontWeight = FontWeight.Bold
                                                    )
                                                }
                                                if (epHasResume || ep.watched) {
                                                    var restartFocused by remember { mutableStateOf(false) }
                                                    Surface(
                                                        onClick = {
                                                            buildEpisodeRequest(ep, fromStart = true)?.let { req ->
                                                                playFromStart(req, ep.videoPath)
                                                            }
                                                        },
                                                        shape = RoundedCornerShape(8.dp),
                                                        color = if (restartFocused) AccentAmber else BgPrimary.copy(alpha = 0.7f),
                                                        border = BorderStroke(
                                                            width = if (restartFocused) 2.dp else 1.dp,
                                                            color = if (restartFocused) Color.White else BorderSubtle,
                                                        ),
                                                        modifier = Modifier.onFocusChanged { restartFocused = it.isFocused }
                                                    ) {
                                                        Text(
                                                            text = "Dall'inizio",
                                                            color = if (restartFocused) BgPrimary else TextPrimary,
                                                            fontSize = 11.sp,
                                                            fontWeight = if (restartFocused) FontWeight.Bold else FontWeight.SemiBold,
                                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp)
                                                        )
                                                    }
                                                }
                                                if (!ep.watched && epHasResume) {
                                                    var unwatchFocused by remember { mutableStateOf(false) }
                                                    Surface(
                                                        onClick = {
                                                            toggleWatchedState(
                                                                WatchedTogglePayload(
                                                                    videoPath = ep.videoPath,
                                                                    itemId = d.id,
                                                                    type = "episode",
                                                                    title = d.title,
                                                                    subtitle = "$epCode - ${ep.title}",
                                                                    season = ep.season,
                                                                    episode = ep.episode,
                                                                    posterPath = d.posterPath,
                                                                    remotePoster = d.remotePoster,
                                                                    watched = false,
                                                                    resetProgress = true,
                                                                )
                                                            )
                                                        },
                                                        shape = RoundedCornerShape(8.dp),
                                                        color = if (unwatchFocused) AccentAmber else BgPrimary.copy(alpha = 0.7f),
                                                        border = BorderStroke(
                                                            width = if (unwatchFocused) 2.dp else 1.dp,
                                                            color = if (unwatchFocused) Color.White else BorderSubtle,
                                                        ),
                                                        modifier = Modifier.onFocusChanged { unwatchFocused = it.isFocused }
                                                    ) {
                                                        Text(
                                                            text = if (isCompact) "Non visto" else "Segna come non visto",
                                                            color = if (unwatchFocused) BgPrimary else TextPrimary,
                                                            fontSize = 11.sp,
                                                            fontWeight = if (unwatchFocused) FontWeight.Bold else FontWeight.SemiBold,
                                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp)
                                                        )
                                                    }
                                                }
                                                var flagFocused by remember { mutableStateOf(false) }
                                                Surface(
                                                    onClick = {
                                                        toggleWatchedState(
                                                            WatchedTogglePayload(
                                                                videoPath = ep.videoPath,
                                                                itemId = d.id,
                                                                type = "episode",
                                                                title = d.title,
                                                                subtitle = "$epCode - ${ep.title}",
                                                                season = ep.season,
                                                                episode = ep.episode,
                                                                posterPath = d.posterPath,
                                                                remotePoster = d.remotePoster,
                                                                watched = !ep.watched,
                                                                resetProgress = ep.watched,
                                                            )
                                                        )
                                                    },
                                                    shape = RoundedCornerShape(8.dp),
                                                    color = when {
                                                        flagFocused -> AccentAmber
                                                        ep.watched -> AccentEmerald.copy(alpha = 0.22f)
                                                        else -> BgPrimary.copy(alpha = 0.7f)
                                                    },
                                                    border = BorderStroke(
                                                        width = if (flagFocused) 2.dp else 1.dp,
                                                        color = when {
                                                            flagFocused -> Color.White
                                                            ep.watched -> AccentEmerald
                                                            else -> BorderSubtle
                                                        },
                                                    ),
                                                    modifier = Modifier.onFocusChanged { flagFocused = it.isFocused }
                                                ) {
                                                    Row(
                                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp),
                                                        verticalAlignment = Alignment.CenterVertically,
                                                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                                                    ) {
                                                        Icon(
                                                            imageVector = Icons.Default.Flag,
                                                            contentDescription = if (ep.watched) "Segna come non visto" else "Segna come visto",
                                                            tint = when {
                                                                flagFocused -> BgPrimary
                                                                ep.watched -> AccentEmerald
                                                                else -> TextMuted
                                                            },
                                                            modifier = Modifier.size(14.dp)
                                                        )
                                                        if (!isCompact) {
                                                            Text(
                                                                text = if (ep.watched) "Segna come non visto" else "Segna come visto",
                                                                color = when {
                                                                    flagFocused -> BgPrimary
                                                                    ep.watched -> AccentEmerald
                                                                    else -> TextPrimary
                                                                },
                                                                fontSize = 11.sp,
                                                                fontWeight = if (flagFocused) FontWeight.Bold else FontWeight.SemiBold,
                                                            )
                                                        }
                                                    }
                                                }
                                                Icon(
                                                    imageVector = Icons.Default.PlayArrow,
                                                    contentDescription = if (epHasResume) "Riprendi" else "Riproduci",
                                                    tint = if (focused) AccentAmber else AccentEmerald
                                                )
                                            }
                                        }
                                    }

                                    if (prog != null && prog.progressFraction > 0f) {
                                        Spacer(Modifier.height(8.dp))
                                        LinearProgressIndicator(
                                            progress = { prog.progressFraction },
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .height(4.dp),
                                            color = AccentAmber,
                                            trackColor = BgPrimary,
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // Cast Row
                    if (d.actors.isNotEmpty()) {
                        item {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(
                                    text = "Cast",
                                    color = TextPrimary,
                                    fontSize = 18.sp,
                                    fontWeight = FontWeight.Bold
                                )
                                Text(
                                    text = d.actors.take(12).joinToString(" • ") { a ->
                                        if (a.role.isNotBlank()) "${a.name} (${a.role})" else a.name
                                    },
                                    color = TextMuted,
                                    fontSize = 13.sp,
                                    lineHeight = 19.sp
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TvDetailActionButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    iconTint: Color? = null,
    containerColor: Color = SurfaceElevated,
    focusedContainerColor: Color = AccentAmber,
    contentColor: Color = TextPrimary,
    focusedContentColor: Color = BgPrimary,
    borderColor: Color = BorderSubtle,
    focusedBorderColor: Color = Color.White,
    enabled: Boolean = true,
) {
    var isFocused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (isFocused) 1.06f else 1f,
        animationSpec = tween(durationMillis = 100),
        label = "detailBtnScale",
    )
    val effectiveContainer = if (isFocused) focusedContainerColor else containerColor
    val effectiveContent = if (isFocused) focusedContentColor else contentColor
    val effectiveIconTint = if (isFocused) focusedContentColor else (iconTint ?: contentColor)

    Surface(
        onClick = onClick,
        enabled = enabled,
        shape = RoundedCornerShape(999.dp),
        color = effectiveContainer,
        border = BorderStroke(
            width = if (isFocused) 3.dp else 1.dp,
            color = if (isFocused) focusedBorderColor else borderColor,
        ),
        shadowElevation = if (isFocused) 8.dp else 0.dp,
        modifier = modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .onFocusChanged { isFocused = it.isFocused }
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (icon != null) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = effectiveIconTint,
                    modifier = Modifier.size(18.dp),
                )
            }
            Text(
                text = label,
                color = effectiveContent,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
            )
        }
    }
}
