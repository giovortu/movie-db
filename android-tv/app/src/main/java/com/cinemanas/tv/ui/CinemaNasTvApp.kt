package com.cinemanas.tv.ui

import android.app.Activity
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import com.cinemanas.tv.data.ApiClient
import com.cinemanas.tv.data.AppSettings
import com.cinemanas.tv.data.MediaDetail
import com.cinemanas.tv.data.MediaItem
import com.cinemanas.tv.data.PlayableItem
import com.cinemanas.tv.data.PlaybackRequest
import com.cinemanas.tv.data.PlayerMode
import com.cinemanas.tv.data.SettingsRepository
import com.cinemanas.tv.data.WatchProgressPayload
import com.cinemanas.tv.player.ExternalPlayerLauncher
import com.cinemanas.tv.player.PlayerScreen
import com.cinemanas.tv.ui.components.MobileBottomNavBar
import com.cinemanas.tv.ui.components.NavTab
import com.cinemanas.tv.ui.components.SidebarNav
import com.cinemanas.tv.ui.screens.CatalogGridScreen
import com.cinemanas.tv.ui.screens.DetailScreen
import com.cinemanas.tv.ui.screens.HomeScreen
import com.cinemanas.tv.ui.screens.SearchScreen
import com.cinemanas.tv.ui.screens.SettingsScreen
import com.cinemanas.tv.ui.theme.BgPrimary
import kotlinx.coroutines.launch

private data class ActiveExternalMeta(
    val videoPath: String,
    val itemId: String,
    val type: String,
    val title: String,
    val subtitle: String,
    val season: Int?,
    val episode: Int?,
    val posterPath: String,
    val remotePoster: String,
)

@Composable
fun CinemaNasTvApp(
    settingsRepository: SettingsRepository,
    apiClient: ApiClient,
    isTvDevice: Boolean = false,
) {
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    val isCompact = !isTvDevice && configuration.screenWidthDp < 600
    val scope = rememberCoroutineScope()
    val settings by settingsRepository.settingsFlow.collectAsState(initial = AppSettings())

    var activeTab by remember { mutableStateOf(NavTab.HOME) }
    var selectedDetailId by remember { mutableStateOf<String?>(null) }
    var activePlayback by remember { mutableStateOf<PlaybackRequest?>(null) }
    var catalogRefreshToken by remember { mutableIntStateOf(0) }
    var progressRefreshToken by remember { mutableIntStateOf(0) }
    var pendingExternalMeta by remember { mutableStateOf<ActiveExternalMeta?>(null) }
    val homeListState = rememberLazyListState()
    var moviesGenre by rememberSaveable { mutableStateOf("") }
    var moviesSort by rememberSaveable { mutableStateOf("added_desc") }
    var lastSelectedMovieId by rememberSaveable { mutableStateOf<String?>(null) }
    val moviesGridState = rememberLazyGridState()
    var seriesGenre by rememberSaveable { mutableStateOf("") }
    var seriesSort by rememberSaveable { mutableStateOf("added_desc") }
    var lastSelectedSeriesId by rememberSaveable { mutableStateOf<String?>(null) }
    val seriesGridState = rememberLazyGridState()
    var searchQuery by rememberSaveable { mutableStateOf("") }
    var searchResults by remember { mutableStateOf<List<MediaItem>>(emptyList()) }
    var lastSelectedSearchId by rememberSaveable { mutableStateOf<String?>(null) }
    val searchGridState = rememberLazyGridState()

    val externalPlayerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val meta = pendingExternalMeta
        pendingExternalMeta = null
        if (meta != null && (result.resultCode == Activity.RESULT_OK || result.data != null)) {
            val extracted = ExternalPlayerLauncher.extractPlaybackResult(result.data)
            if (extracted != null) {
                val (posMs, durMs) = extracted
                scope.launch {
                    runCatching {
                        apiClient.saveProgress(
                            settings.serverUrl,
                            WatchProgressPayload(
                                videoPath = meta.videoPath,
                                itemId = meta.itemId,
                                type = meta.type,
                                title = meta.title,
                                subtitle = meta.subtitle,
                                season = meta.season,
                                episode = meta.episode,
                                posterPath = meta.posterPath,
                                remotePoster = meta.remotePoster,
                                positionMs = posMs,
                                durationMs = durMs,
                            )
                        )
                    }
                    apiClient.invalidateCatalog()
                    apiClient.invalidateProgress()
                    catalogRefreshToken++
                    progressRefreshToken++
                }
            }
        }
    }

    fun launchExternalVideo(
        playable: PlayableItem,
        positionMs: Long,
        itemId: String,
        type: String,
        title: String,
        posterPath: String,
        remotePoster: String,
        modeOverride: PlayerMode = settings.playerMode,
    ) {
        val streamUrl = ApiClient.buildStreamUrl(settings.serverUrl, playable.videoPath)
        val displayTitle = if (playable.subtitle.isNotBlank()) {
            "$title — ${playable.subtitle}"
        } else title
        val intent = ExternalPlayerLauncher.buildVideoIntent(
            context = context,
            streamUrl = streamUrl,
            title = displayTitle,
            positionMs = positionMs,
            playerMode = modeOverride,
        )
        pendingExternalMeta = ActiveExternalMeta(
            videoPath = playable.videoPath,
            itemId = itemId,
            type = type,
            title = title,
            subtitle = playable.subtitle,
            season = playable.season,
            episode = playable.episode,
            posterPath = posterPath,
            remotePoster = remotePoster,
        )
        runCatching {
            externalPlayerLauncher.launch(intent)
        }.onFailure {
            pendingExternalMeta = null
            Toast.makeText(context, "Nessun player video trovato su questo dispositivo.", Toast.LENGTH_LONG).show()
        }
    }

    fun launchConfiguredPlayback(req: PlaybackRequest) {
        if (settings.playerMode == PlayerMode.EXOPLAYER) {
            activePlayback = req
            return
        }
        val target = req.queue.getOrNull(req.startIndex) ?: return
        launchExternalVideo(
            playable = target,
            positionMs = req.startPositionMs,
            itemId = req.itemId,
            type = req.type,
            title = req.title,
            posterPath = req.posterPath,
            remotePoster = req.remotePoster,
            modeOverride = settings.playerMode,
        )
    }

    fun launchSeriesM3u(detail: MediaDetail, season: Int?) {
        val m3uUrl = ApiClient.buildSeriesM3uUrl(settings.serverUrl, detail.id, season)
        val modeForM3u = if (settings.playerMode == PlayerMode.EXOPLAYER) {
            PlayerMode.VLC
        } else {
            settings.playerMode
        }
        val title = if (season != null) "${detail.title} - Stagione $season" else detail.title
        val intent = ExternalPlayerLauncher.buildSeriesM3uIntent(
            context = context,
            m3uUrl = m3uUrl,
            title = title,
            playerMode = modeForM3u,
        )
        runCatching {
            context.startActivity(intent)
        }.onFailure {
            Toast.makeText(context, "Nessuna app compatibile con playlist .m3u trovata.", Toast.LENGTH_LONG).show()
        }
    }

    when {
        activePlayback != null -> {
            val req = activePlayback!!
            PlayerScreen(
                request = req,
                baseUrl = settings.serverUrl,
                apiClient = apiClient,
                isTvDevice = isTvDevice,
                onOpenExternal = { item, posMs ->
                    activePlayback = null
                    val extMode = if (settings.playerMode == PlayerMode.EXOPLAYER) PlayerMode.VLC else settings.playerMode
                    launchExternalVideo(
                        playable = item,
                        positionMs = posMs,
                        itemId = req.itemId,
                        type = req.type,
                        title = req.title,
                        posterPath = req.posterPath,
                        remotePoster = req.remotePoster,
                        modeOverride = extMode,
                    )
                },
                onClose = {
                    activePlayback = null
                    apiClient.invalidateCatalog()
                    apiClient.invalidateProgress()
                    catalogRefreshToken++
                    progressRefreshToken++
                },
            )
        }

        selectedDetailId != null -> {
            DetailScreen(
                itemId = selectedDetailId!!,
                baseUrl = settings.serverUrl,
                apiClient = apiClient,
                playerMode = settings.playerMode,
                refreshToken = progressRefreshToken,
                isCompact = isCompact,
                isTvDevice = isTvDevice,
                onPlayConfigured = { req -> launchConfiguredPlayback(req) },
                onPlayExoPlayer = { req -> activePlayback = req },
                onPlayExternal = { item, posMs, detail ->
                    val extMode = if (settings.playerMode == PlayerMode.EXOPLAYER) PlayerMode.VLC else settings.playerMode
                    launchExternalVideo(
                        playable = item,
                        positionMs = posMs,
                        itemId = detail.id,
                        type = detail.type,
                        title = detail.title,
                        posterPath = detail.posterPath,
                        remotePoster = detail.remotePoster,
                        modeOverride = extMode,
                    )
                },
                onPlaySeriesM3u = { detail, season -> launchSeriesM3u(detail, season) },
                onWatchedChanged = {
                    apiClient.invalidateCatalog()
                    apiClient.invalidateProgress()
                    catalogRefreshToken++
                    progressRefreshToken++
                },
                onBack = {
                    selectedDetailId = null
                },
            )
        }

        else -> {
            val renderTabContent: @Composable () -> Unit = {
                when (activeTab) {
                    NavTab.HOME -> HomeScreen(
                        baseUrl = settings.serverUrl,
                        apiClient = apiClient,
                        catalogRefreshToken = catalogRefreshToken,
                        progressRefreshToken = progressRefreshToken,
                        listState = homeListState,
                        isCompact = isCompact,
                        onSelectMedia = { selectedDetailId = it },
                        onResumeProgress = { prog ->
                            launchConfiguredPlayback(
                                PlaybackRequest(
                                    itemId = prog.itemId,
                                    type = prog.type,
                                    title = prog.title,
                                    subtitle = prog.subtitle,
                                    posterPath = prog.posterPath,
                                    remotePoster = prog.remotePoster,
                                    queue = listOf(
                                        PlayableItem(
                                            videoPath = prog.videoPath,
                                            title = prog.title,
                                            subtitle = prog.subtitle,
                                            season = prog.season,
                                            episode = prog.episode,
                                        )
                                    ),
                                    startIndex = 0,
                                    startPositionMs = prog.positionMs,
                                )
                            )
                        },
                        onCatalogMutated = {
                            apiClient.invalidateCatalog()
                            catalogRefreshToken++
                        },
                        onOpenSettings = { activeTab = NavTab.SETTINGS },
                    )

                    NavTab.MOVIES -> CatalogGridScreen(
                        mediaType = "movie",
                        screenTitle = "Film",
                        baseUrl = settings.serverUrl,
                        apiClient = apiClient,
                        refreshToken = catalogRefreshToken,
                        selectedGenre = moviesGenre,
                        onSelectedGenreChange = { next ->
                            if (next != moviesGenre) {
                                scope.launch { moviesGridState.scrollToItem(0) }
                            }
                            moviesGenre = next
                            lastSelectedMovieId = null
                        },
                        sortBy = moviesSort,
                        onSortByChange = { next ->
                            if (next != moviesSort) {
                                scope.launch { moviesGridState.scrollToItem(0) }
                            }
                            moviesSort = next
                            lastSelectedMovieId = null
                        },
                        gridState = moviesGridState,
                        lastSelectedItemId = lastSelectedMovieId,
                        onFocusRestored = { lastSelectedMovieId = null },
                        isCompact = isCompact,
                        isTvDevice = isTvDevice,
                        onSelectMedia = { id ->
                            lastSelectedMovieId = id
                            selectedDetailId = id
                        },
                    )

                    NavTab.SERIES -> CatalogGridScreen(
                        mediaType = "tvshow",
                        screenTitle = "Serie TV",
                        baseUrl = settings.serverUrl,
                        apiClient = apiClient,
                        refreshToken = catalogRefreshToken,
                        selectedGenre = seriesGenre,
                        onSelectedGenreChange = { next ->
                            if (next != seriesGenre) {
                                scope.launch { seriesGridState.scrollToItem(0) }
                            }
                            seriesGenre = next
                            lastSelectedSeriesId = null
                        },
                        sortBy = seriesSort,
                        onSortByChange = { next ->
                            if (next != seriesSort) {
                                scope.launch { seriesGridState.scrollToItem(0) }
                            }
                            seriesSort = next
                            lastSelectedSeriesId = null
                        },
                        gridState = seriesGridState,
                        lastSelectedItemId = lastSelectedSeriesId,
                        onFocusRestored = { lastSelectedSeriesId = null },
                        isCompact = isCompact,
                        isTvDevice = isTvDevice,
                        onSelectMedia = { id ->
                            lastSelectedSeriesId = id
                            selectedDetailId = id
                        },
                    )

                    NavTab.SEARCH -> SearchScreen(
                        baseUrl = settings.serverUrl,
                        apiClient = apiClient,
                        query = searchQuery,
                        onQueryChange = { next ->
                            if (next != searchQuery) {
                                scope.launch { searchGridState.scrollToItem(0) }
                            }
                            searchQuery = next
                            lastSelectedSearchId = null
                            if (next.isBlank()) {
                                searchResults = emptyList()
                            }
                        },
                        results = searchResults,
                        onResultsChange = { searchResults = it },
                        gridState = searchGridState,
                        refreshToken = catalogRefreshToken,
                        lastSelectedItemId = lastSelectedSearchId,
                        onFocusRestored = { lastSelectedSearchId = null },
                        isCompact = isCompact,
                        isTvDevice = isTvDevice,
                        onSelectMedia = { id ->
                            lastSelectedSearchId = id
                            selectedDetailId = id
                        },
                    )

                    NavTab.SETTINGS -> SettingsScreen(
                        settings = settings,
                        apiClient = apiClient,
                        isCompact = isCompact,
                        isTvDevice = isTvDevice,
                        onSaveServerUrl = { settingsRepository.updateServerUrl(it) },
                        onSelectPlayerMode = { settingsRepository.updatePlayerMode(it) },
                        onCatalogMutated = {
                            apiClient.invalidateCatalog()
                            apiClient.invalidateProgress()
                            catalogRefreshToken++
                            progressRefreshToken++
                        },
                    )
                }
            }

            if (isCompact) {
                Scaffold(
                    containerColor = BgPrimary,
                    bottomBar = {
                        MobileBottomNavBar(
                            activeTab = activeTab,
                            onSelectTab = { activeTab = it },
                        )
                    },
                ) { innerPadding ->
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(BgPrimary)
                            .statusBarsPadding()
                            .padding(bottom = innerPadding.calculateBottomPadding())
                    ) {
                        renderTabContent()
                    }
                }
            } else {
                Row(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(BgPrimary)
                        .then(if (!isTvDevice) Modifier.systemBarsPadding() else Modifier)
                ) {
                    SidebarNav(
                        activeTab = activeTab,
                        onSelectTab = { activeTab = it },
                        isTvDevice = isTvDevice,
                    )

                    Box(modifier = Modifier.weight(1f).fillMaxSize()) {
                        renderTabContent()
                    }
                }
            }
        }
    }
}
