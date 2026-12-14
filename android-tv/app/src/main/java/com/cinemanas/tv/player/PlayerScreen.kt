package com.cinemanas.tv.player

import android.app.Activity
import android.content.pm.ActivityInfo
import android.net.Uri
import android.view.KeyEvent
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.ClosedCaption
import androidx.compose.material.icons.filled.FastForward
import androidx.compose.material.icons.filled.FastRewind
import androidx.compose.material.icons.filled.OpenInNew
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.ScreenRotation
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import com.cinemanas.tv.data.ApiClient
import com.cinemanas.tv.data.PlayableItem
import com.cinemanas.tv.data.PlaybackRequest
import com.cinemanas.tv.data.SubtitleTrack
import com.cinemanas.tv.data.WatchProgressPayload
import com.cinemanas.tv.ui.theme.AccentAmber
import com.cinemanas.tv.ui.theme.AccentEmerald
import com.cinemanas.tv.ui.theme.BgPrimary
import com.cinemanas.tv.ui.theme.SurfaceCard
import com.cinemanas.tv.ui.theme.TextMuted
import com.cinemanas.tv.ui.theme.TextPrimary
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(UnstableApi::class)
@kotlin.OptIn(ExperimentalLayoutApi::class)
@Composable
fun PlayerScreen(
    request: PlaybackRequest,
    baseUrl: String,
    apiClient: ApiClient,
    isTvDevice: Boolean = true,
    onOpenExternal: (PlayableItem, Long) -> Unit,
    onClose: () -> Unit,
) {
    val context = LocalContext.current
    val activity = context as? Activity
    val scope = rememberCoroutineScope()
    var forceLandscape by remember { mutableStateOf(false) }

    DisposableEffect(isTvDevice) {
        onDispose {
            if (!isTvDevice) {
                activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
        }
    }

    var currentIndex by remember { mutableIntStateOf(request.startIndex.coerceIn(0, (request.queue.size - 1).coerceAtLeast(0))) }
    val currentPlayable = request.queue.getOrNull(currentIndex) ?: return

    var subtitles by remember { mutableStateOf<List<SubtitleTrack>>(emptyList()) }
    var subtitlesEnabled by remember { mutableStateOf(true) }
    var showOverlay by remember { mutableStateOf(true) }
    var isPlaying by remember { mutableStateOf(true) }
    var positionMs by remember { mutableLongStateOf(request.startPositionMs) }
    var durationMs by remember { mutableLongStateOf(0L) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    val exoPlayer = remember(context, apiClient) {
        val dsFactory = OkHttpDataSource.Factory(apiClient.okHttpClient)
        ExoPlayer.Builder(context)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dsFactory))
            .build()
    }

    fun persistCurrentProgress() {
        val pos = exoPlayer.currentPosition.coerceAtLeast(0L)
        val dur = exoPlayer.duration.let { if (it == C.TIME_UNSET || it < 0L) 0L else it }
        val item = request.queue.getOrNull(currentIndex) ?: return
        scope.launch {
            runCatching {
                apiClient.saveProgress(
                    baseUrl,
                    WatchProgressPayload(
                        videoPath = item.videoPath,
                        itemId = request.itemId,
                        type = request.type,
                        title = request.title,
                        subtitle = item.subtitle.ifBlank { request.subtitle },
                        season = item.season,
                        episode = item.episode,
                        posterPath = request.posterPath,
                        remotePoster = request.remotePoster,
                        positionMs = pos,
                        durationMs = dur,
                    )
                )
            }
        }
    }

    DisposableEffect(exoPlayer) {
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
                if (!playing) persistCurrentProgress()
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_ENDED) {
                    persistCurrentProgress()
                    if (currentIndex + 1 < request.queue.size) {
                        currentIndex += 1
                    } else {
                        onClose()
                    }
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                errorMessage = "Codec non supportato da ExoPlayer (${error.errorCodeName}). Apri in VLC o Nova Video Player."
                showOverlay = true
            }
        }
        exoPlayer.addListener(listener)
        onDispose {
            persistCurrentProgress()
            exoPlayer.removeListener(listener)
            exoPlayer.release()
        }
    }

    // Load current queue item + its companion subtitles
    LaunchedEffect(currentIndex, baseUrl) {
        errorMessage = null
        val item = request.queue.getOrNull(currentIndex) ?: return@LaunchedEffect
        val subs = runCatching {
            apiClient.getSubtitles(baseUrl, item.videoPath).tracks
        }.getOrDefault(emptyList())
        subtitles = subs

        val streamUrl = ApiClient.buildStreamUrl(baseUrl, item.videoPath)
        val subConfigs = subs.mapIndexed { idx, track ->
            MediaItem.SubtitleConfiguration.Builder(
                Uri.parse(ApiClient.resolveUrl(baseUrl, track.url))
            )
                .setMimeType(MimeTypes.TEXT_VTT)
                .setLanguage(track.lang)
                .setLabel(track.label)
                .setSelectionFlags(if (idx == 0) C.SELECTION_FLAG_DEFAULT else 0)
                .build()
        }

        val mediaItem = MediaItem.Builder()
            .setUri(streamUrl)
            .setSubtitleConfigurations(subConfigs)
            .build()

        exoPlayer.setMediaItem(mediaItem)
        exoPlayer.prepare()
        val resumePos = if (currentIndex == request.startIndex) request.startPositionMs else 0L
        if (resumePos > 0L) {
            exoPlayer.seekTo(resumePos)
        }
        exoPlayer.playWhenReady = true
    }

    // Update position & auto-sync every 15s + auto-hide overlay
    LaunchedEffect(exoPlayer, currentIndex) {
        var ticks = 0
        while (true) {
            positionMs = exoPlayer.currentPosition.coerceAtLeast(0L)
            durationMs = exoPlayer.duration.let { if (it == C.TIME_UNSET || it < 0L) 0L else it }
            ticks++
            if (ticks % 15 == 0 && exoPlayer.isPlaying) {
                persistCurrentProgress()
            }
            delay(1000)
        }
    }

    LaunchedEffect(showOverlay, isPlaying) {
        if (showOverlay && isPlaying && errorMessage == null) {
            delay(5000)
            showOverlay = false
        }
    }

    BackHandler {
        persistCurrentProgress()
        onClose()
    }

    val tapInteraction = remember { MutableInteractionSource() }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .clickable(
                interactionSource = tapInteraction,
                indication = null,
            ) {
                if (errorMessage == null) {
                    showOverlay = !showOverlay
                }
            }
            .onPreviewKeyEvent { keyEvent ->
                if (keyEvent.nativeKeyEvent.action == KeyEvent.ACTION_DOWN) {
                    when (keyEvent.nativeKeyEvent.keyCode) {
                        KeyEvent.KEYCODE_DPAD_CENTER,
                        KeyEvent.KEYCODE_ENTER,
                        KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                            if (!showOverlay) {
                                if (exoPlayer.isPlaying) exoPlayer.pause() else exoPlayer.play()
                                showOverlay = true
                                return@onPreviewKeyEvent true
                            }
                        }
                        KeyEvent.KEYCODE_DPAD_LEFT,
                        KeyEvent.KEYCODE_MEDIA_REWIND -> {
                            if (!showOverlay) {
                                exoPlayer.seekTo((exoPlayer.currentPosition - 15_000L).coerceAtLeast(0L))
                                showOverlay = true
                                return@onPreviewKeyEvent true
                            }
                        }
                        KeyEvent.KEYCODE_DPAD_RIGHT,
                        KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                            if (!showOverlay) {
                                val target = exoPlayer.currentPosition + 15_000L
                                val max = if (durationMs > 0L) durationMs else target
                                exoPlayer.seekTo(target.coerceAtMost(max))
                                showOverlay = true
                                return@onPreviewKeyEvent true
                            }
                        }
                        KeyEvent.KEYCODE_DPAD_UP,
                        KeyEvent.KEYCODE_DPAD_DOWN,
                        KeyEvent.KEYCODE_MENU -> {
                            showOverlay = true
                        }
                    }
                }
                false
            }
    ) {
        AndroidView(
            factory = { ctx ->
                PlayerView(ctx).apply {
                    useController = false
                    player = exoPlayer
                }
            },
            modifier = Modifier.fillMaxSize()
        )

        if (showOverlay || errorMessage != null) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            listOf(
                                Color(0xCC020617),
                                Color.Transparent,
                                Color(0xE6020617),
                            )
                        )
                    )
                    .then(if (!isTvDevice) Modifier.systemBarsPadding() else Modifier)
                    .padding(if (isTvDevice) 32.dp else 18.dp)
            ) {
                // Top Info
                Column(modifier = Modifier.align(Alignment.TopStart)) {
                    Text(
                        text = request.title,
                        color = TextPrimary,
                        fontSize = if (isTvDevice) 26.sp else 20.sp,
                        fontWeight = FontWeight.Bold
                    )
                    if (currentPlayable.subtitle.isNotBlank()) {
                        Text(
                            text = currentPlayable.subtitle,
                            color = AccentAmber,
                            fontSize = if (isTvDevice) 16.sp else 13.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                }

                // Error Banner if codec fails
                errorMessage?.let { err ->
                    Column(
                        modifier = Modifier
                            .align(Alignment.Center)
                            .background(SurfaceCard, RoundedCornerShape(16.dp))
                            .padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Text(text = err, color = Color(0xFFFCA5A5), fontSize = 16.sp)
                        Spacer(modifier = Modifier.height(16.dp))
                        Button(
                            onClick = { onOpenExternal(currentPlayable, positionMs) },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = AccentAmber,
                                contentColor = BgPrimary
                            )
                        ) {
                            Icon(Icons.Default.OpenInNew, contentDescription = null)
                            Spacer(Modifier.width(8.dp))
                            Text("Apri in VLC / Nova", fontWeight = FontWeight.Bold)
                        }
                    }
                }

                // Bottom Controls
                Column(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                ) {
                    val fraction = if (durationMs > 0L) {
                        (positionMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f)
                    } else 0f

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(formatTimeMs(positionMs), color = TextPrimary, fontSize = 13.sp)
                        Text(
                            if (durationMs > 0L) formatTimeMs(durationMs) else "--:--",
                            color = TextMuted,
                            fontSize = 13.sp
                        )
                    }
                    Spacer(Modifier.height(4.dp))
                    if (isTvDevice || durationMs <= 0L) {
                        LinearProgressIndicator(
                            progress = { fraction },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(6.dp),
                            color = AccentAmber,
                            trackColor = Color(0x44FFFFFF),
                        )
                    } else {
                        Slider(
                            value = fraction,
                            onValueChange = { newFrac ->
                                val seekTarget = (newFrac * durationMs).toLong().coerceIn(0L, durationMs)
                                positionMs = seekTarget
                                exoPlayer.seekTo(seekTarget)
                            },
                            colors = SliderDefaults.colors(
                                thumbColor = AccentAmber,
                                activeTrackColor = AccentAmber,
                                inactiveTrackColor = Color(0x55FFFFFF),
                            ),
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                    Spacer(Modifier.height(if (isTvDevice) 16.dp else 10.dp))

                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(onClick = {
                            persistCurrentProgress()
                            onClose()
                        }) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = null)
                            Spacer(Modifier.width(6.dp))
                            Text("Indietro")
                        }

                        Button(
                            onClick = {
                                exoPlayer.seekTo((exoPlayer.currentPosition - 15_000L).coerceAtLeast(0L))
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = SurfaceCard)
                        ) {
                            Icon(Icons.Default.FastRewind, contentDescription = "-15s")
                            Text(" -15s")
                        }

                        Button(
                            onClick = {
                                if (exoPlayer.isPlaying) exoPlayer.pause() else exoPlayer.play()
                            },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = AccentEmerald,
                                contentColor = BgPrimary
                            )
                        ) {
                            Icon(
                                if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                                contentDescription = null
                            )
                            Spacer(Modifier.width(6.dp))
                            Text(if (isPlaying) "Pausa" else "Riproduci", fontWeight = FontWeight.Bold)
                        }

                        Button(
                            onClick = {
                                val nextPos = exoPlayer.currentPosition + 15_000L
                                val max = if (durationMs > 0L) durationMs else nextPos
                                exoPlayer.seekTo(nextPos.coerceAtMost(max))
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = SurfaceCard)
                        ) {
                            Text("+15s ")
                            Icon(Icons.Default.FastForward, contentDescription = "+15s")
                        }

                        if (currentIndex + 1 < request.queue.size) {
                            Button(
                                onClick = {
                                    persistCurrentProgress()
                                    currentIndex += 1
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = SurfaceCard)
                            ) {
                                Icon(Icons.Default.SkipNext, contentDescription = null)
                                Spacer(Modifier.width(4.dp))
                                Text("Prossimo Ep.")
                            }
                        }

                        if (subtitles.isNotEmpty()) {
                            Button(
                                onClick = {
                                    subtitlesEnabled = !subtitlesEnabled
                                    val paramsBuilder = exoPlayer.trackSelectionParameters.buildUpon()
                                    paramsBuilder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !subtitlesEnabled)
                                    exoPlayer.trackSelectionParameters = paramsBuilder.build()
                                },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = if (subtitlesEnabled) Color(0xFF4F46E5) else SurfaceCard
                                )
                            ) {
                                Icon(Icons.Default.ClosedCaption, contentDescription = null)
                                Spacer(Modifier.width(4.dp))
                                Text(if (subtitlesEnabled) "Sub: ON" else "Sub: OFF")
                            }
                        }

                        if (!isTvDevice && activity != null) {
                            Button(
                                onClick = {
                                    forceLandscape = !forceLandscape
                                    activity.requestedOrientation = if (forceLandscape) {
                                        ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                                    } else {
                                        ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                                    }
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = SurfaceCard)
                            ) {
                                Icon(Icons.Default.ScreenRotation, contentDescription = "Ruota")
                                Spacer(Modifier.width(4.dp))
                                Text(if (forceLandscape) "Auto" else "Ruota")
                            }
                        }

                        Button(
                            onClick = {
                                persistCurrentProgress()
                                exoPlayer.pause()
                                onOpenExternal(currentPlayable, exoPlayer.currentPosition.coerceAtLeast(0L))
                            },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = AccentAmber,
                                contentColor = BgPrimary
                            )
                        ) {
                            Icon(Icons.Default.OpenInNew, contentDescription = null)
                            Spacer(Modifier.width(6.dp))
                            Text("VLC / Nova", fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }
    }
}

fun formatTimeMs(ms: Long): String {
    if (ms <= 0L) return "00:00"
    val totalSec = ms / 1000L
    val hours = totalSec / 3600L
    val minutes = (totalSec % 3600L) / 60L
    val seconds = totalSec % 60L
    return if (hours > 0L) {
        String.format("%d:%02d:%02d", hours, minutes, seconds)
    } else {
        String.format("%02d:%02d", minutes, seconds)
    }
}
