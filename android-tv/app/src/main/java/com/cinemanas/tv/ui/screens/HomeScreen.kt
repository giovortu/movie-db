package com.cinemanas.tv.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cinemanas.tv.data.ApiClient
import com.cinemanas.tv.data.CatalogSnapshot
import com.cinemanas.tv.data.FavoriteTogglePayload
import com.cinemanas.tv.data.MediaItem
import com.cinemanas.tv.data.WatchProgressEntry
import com.cinemanas.tv.player.formatTimeMs
import com.cinemanas.tv.ui.components.HeroBanner
import com.cinemanas.tv.ui.components.MediaPosterCard
import com.cinemanas.tv.ui.theme.AccentAmber
import com.cinemanas.tv.ui.theme.AccentRose
import com.cinemanas.tv.ui.theme.BgPrimary
import com.cinemanas.tv.ui.theme.BorderSubtle
import com.cinemanas.tv.ui.theme.SurfaceCard
import com.cinemanas.tv.ui.theme.TextMuted
import com.cinemanas.tv.ui.theme.TextPrimary
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Immutable
private data class HomeRow(
    val title: String,
    val items: List<MediaItem>,
)

private fun buildHomeRows(snap: CatalogSnapshot): List<HomeRow> {
    val allRecent = snap.items
    val builtRows = mutableListOf<HomeRow>()

    if (allRecent.isNotEmpty()) {
        builtRows.add(HomeRow("Aggiunti di recente", allRecent.take(20)))
    }

    val topMovies = ApiClient.filterAndSortLocally(
        allItems = allRecent,
        type = "movie",
        sort = "rating_desc",
    ).take(20)
    if (topMovies.isNotEmpty()) {
        builtRows.add(HomeRow("Film più votati", topMovies))
    }

    val recentSeries = allRecent.filter { it.type == "tvshow" }.take(20)
    if (recentSeries.isNotEmpty()) {
        builtRows.add(HomeRow("Serie TV", recentSeries))
    }

    for (genre in snap.facets.genres.take(3)) {
        val gItems = allRecent.filter { m ->
            m.genres.any { it.equals(genre.name, ignoreCase = true) }
        }
        if (gItems.size >= 3) {
            builtRows.add(HomeRow(genre.name, gItems.take(20)))
        }
    }

    return builtRows
}

@Composable
private fun DebouncedHeroBanner(
    heroCandidateState: MutableState<MediaItem?>,
    baseUrl: String,
    isCompact: Boolean,
    onSelectMedia: (String) -> Unit,
) {
    val candidate = heroCandidateState.value
    var displayed by remember { mutableStateOf(candidate) }

    LaunchedEffect(candidate) {
        if (displayed == null || candidate == null) {
            displayed = candidate
        } else if (displayed?.id != candidate.id) {
            delay(220)
            displayed = candidate
        }
    }

    HeroBanner(
        item = displayed,
        baseUrl = baseUrl,
        isCompact = isCompact,
        onClick = if (isCompact) {
            { displayed?.id?.let(onSelectMedia) }
        } else null,
    )
}

@Composable
fun HomeScreen(
    baseUrl: String,
    apiClient: ApiClient,
    catalogRefreshToken: Int,
    progressRefreshToken: Int,
    listState: LazyListState = rememberLazyListState(),
    isCompact: Boolean = false,
    onSelectMedia: (String) -> Unit,
    onResumeProgress: (WatchProgressEntry) -> Unit,
    onCatalogMutated: () -> Unit = {},
    onOpenSettings: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val initialSnap = remember(baseUrl) { apiClient.peekCatalog(baseUrl) }
    val initialRows = remember(initialSnap) { initialSnap?.let { buildHomeRows(it) } ?: emptyList() }
    val initialFavorites = remember(initialSnap) {
        initialSnap?.items
            ?.filter { it.favorite }
            ?.sortedByDescending { it.favoriteAddedAt }
            ?: emptyList()
    }

    var loading by remember { mutableStateOf(initialSnap == null) }
    var error by remember { mutableStateOf<String?>(null) }
    var progressItems by remember {
        mutableStateOf(apiClient.peekProgress(baseUrl) ?: emptyList())
    }
    var favoriteItems by remember { mutableStateOf(initialFavorites) }
    var manageFavorites by remember { mutableStateOf(false) }
    var removingFavoriteId by remember { mutableStateOf<String?>(null) }
    var rows by remember { mutableStateOf(initialRows) }
    val heroCandidateState = remember {
        mutableStateOf(initialSnap?.items?.firstOrNull())
    }

    LaunchedEffect(baseUrl, catalogRefreshToken) {
        val force = catalogRefreshToken > 0
        if (rows.isEmpty()) loading = true
        error = null
        try {
            val (snap, prog) = coroutineScope {
                val snapDef = async { apiClient.getCatalogSnapshot(baseUrl, forceRefresh = force) }
                val progDef = async { apiClient.getProgressCached(baseUrl, forceRefresh = force) }
                snapDef.await() to progDef.await()
            }
            val (builtRows, builtFavs) = withContext(Dispatchers.Default) {
                buildHomeRows(snap) to snap.items
                    .filter { it.favorite }
                    .sortedByDescending { it.favoriteAddedAt }
            }
            progressItems = prog
            favoriteItems = builtFavs
            if (builtFavs.isEmpty()) manageFavorites = false
            rows = builtRows
            if (heroCandidateState.value == null) {
                heroCandidateState.value = snap.items.firstOrNull()
            }
        } catch (e: Exception) {
            error = e.message ?: "Impossibile connettersi a $baseUrl"
        } finally {
            loading = false
        }
    }

    LaunchedEffect(baseUrl, progressRefreshToken) {
        if (progressRefreshToken > 0) {
            progressItems = apiClient.getProgressCached(baseUrl, forceRefresh = true)
        }
    }

    when {
        loading && rows.isEmpty() -> {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    CircularProgressIndicator(color = AccentAmber)
                    Spacer(Modifier.height(14.dp))
                    Text("Caricamento catalogo da $baseUrl...", color = TextMuted, fontSize = 14.sp)
                }
            }
        }

        error != null && rows.isEmpty() -> {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier.padding(32.dp)
                ) {
                    Text(
                        text = "Connessione al server non riuscita",
                        color = AccentRose,
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(text = "$baseUrl\n${error.orEmpty()}", color = TextMuted, fontSize = 13.sp)
                    Spacer(Modifier.height(20.dp))
                    Button(
                        onClick = onOpenSettings,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = AccentAmber,
                            contentColor = BgPrimary
                        )
                    ) {
                        Text("Apri Impostazioni Server", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        else -> {
            val horizontalPad = if (isCompact) 14.dp else 24.dp
            val rowCardWidth = if (isCompact) 118.dp else 156.dp
            val rowSpacing = if (isCompact) 10.dp else 14.dp

            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(top = if (isCompact) 12.dp else 18.dp, bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(if (isCompact) 10.dp else 12.dp)
            ) {
                item(key = "hero_banner") {
                    Box(modifier = Modifier.padding(horizontal = horizontalPad)) {
                        DebouncedHeroBanner(
                            heroCandidateState = heroCandidateState,
                            baseUrl = baseUrl,
                            isCompact = isCompact,
                            onSelectMedia = onSelectMedia,
                        )
                    }
                }

                if (progressItems.isNotEmpty()) {
                    item(key = "continue_watching") {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(
                                text = "Continua a guardare",
                                color = AccentAmber,
                                fontSize = if (isCompact) 16.sp else 18.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = horizontalPad)
                            )
                            LazyRow(
                                horizontalArrangement = Arrangement.spacedBy(rowSpacing),
                                contentPadding = PaddingValues(
                                    horizontal = horizontalPad,
                                    vertical = 10.dp,
                                )
                            ) {
                                items(progressItems, key = { it.videoPath }) { prog ->
                                    val pseudoItem = remember(prog) {
                                        MediaItem(
                                            id = prog.itemId,
                                            type = prog.type,
                                            title = prog.title,
                                            posterUrl = prog.posterUrl,
                                            remotePoster = prog.remotePoster,
                                        )
                                    }
                                    val subText = remember(prog.subtitle, prog.positionMs) {
                                        buildString {
                                            if (prog.subtitle.isNotBlank()) {
                                                append(prog.subtitle)
                                                append(" • ")
                                            }
                                            append(formatTimeMs(prog.positionMs))
                                        }
                                    }
                                    MediaPosterCard(
                                        item = pseudoItem,
                                        baseUrl = baseUrl,
                                        onClick = { onResumeProgress(prog) },
                                        cardWidth = rowCardWidth,
                                        progressFraction = prog.progressFraction,
                                        subtitleOverride = subText,
                                    )
                                }
                            }
                        }
                    }
                }

                if (favoriteItems.isNotEmpty()) {
                    item(key = "favorites_row") {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = horizontalPad),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = "Preferiti (${favoriteItems.size})",
                                    color = AccentRose,
                                    fontSize = if (isCompact) 16.sp else 18.sp,
                                    fontWeight = FontWeight.Bold
                                )
                                TvFilterChip(
                                    label = if (manageFavorites) "Fine gestione" else "Gestisci",
                                    selected = manageFavorites,
                                    onClick = { manageFavorites = !manageFavorites }
                                )
                            }
                            LazyRow(
                                horizontalArrangement = Arrangement.spacedBy(rowSpacing),
                                contentPadding = PaddingValues(
                                    horizontal = horizontalPad,
                                    vertical = 10.dp,
                                )
                            ) {
                                items(favoriteItems, key = { "fav_${it.id}" }) { media ->
                                    Column(
                                        modifier = Modifier.width(rowCardWidth),
                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                        horizontalAlignment = Alignment.CenterHorizontally,
                                    ) {
                                        MediaPosterCard(
                                            item = media,
                                            baseUrl = baseUrl,
                                            onClick = { onSelectMedia(media.id) },
                                            onFocused = { heroCandidateState.value = media },
                                            cardWidth = rowCardWidth,
                                        )
                                        if (manageFavorites) {
                                            var removeFocused by remember { mutableStateOf(false) }
                                            Surface(
                                                onClick = {
                                                    if (removingFavoriteId != null) return@Surface
                                                    scope.launch {
                                                        removingFavoriteId = media.id
                                                        runCatching {
                                                            apiClient.setFavorite(
                                                                baseUrl,
                                                                FavoriteTogglePayload(
                                                                    itemId = media.id,
                                                                    favorite = false,
                                                                    type = media.type,
                                                                    title = media.title,
                                                                )
                                                            )
                                                            favoriteItems = favoriteItems.filterNot { it.id == media.id }
                                                            if (favoriteItems.isEmpty()) manageFavorites = false
                                                            onCatalogMutated()
                                                        }
                                                        removingFavoriteId = null
                                                    }
                                                },
                                                enabled = removingFavoriteId != media.id,
                                                shape = RoundedCornerShape(999.dp),
                                                color = if (removeFocused) AccentAmber else AccentRose.copy(alpha = 0.22f),
                                                border = BorderStroke(
                                                    width = if (removeFocused) 2.5.dp else 1.dp,
                                                    color = if (removeFocused) Color.White else AccentRose,
                                                ),
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .onFocusChanged { removeFocused = it.isFocused }
                                            ) {
                                                Box(
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .padding(vertical = 5.dp),
                                                    contentAlignment = Alignment.Center,
                                                ) {
                                                    Text(
                                                        text = "Rimuovi",
                                                        color = if (removeFocused) BgPrimary else Color(0xFFFDA4AF),
                                                        fontSize = 11.sp,
                                                        fontWeight = FontWeight.Bold,
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                items(rows, key = { it.title }) { row ->
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = horizontalPad),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = row.title,
                                color = TextPrimary,
                                fontSize = if (isCompact) 16.sp else 18.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                        LazyRow(
                            horizontalArrangement = Arrangement.spacedBy(rowSpacing),
                            contentPadding = PaddingValues(
                                horizontal = horizontalPad,
                                vertical = 10.dp,
                            )
                        ) {
                            items(row.items, key = { "${row.title}_${it.id}" }) { media ->
                                MediaPosterCard(
                                    item = media,
                                    baseUrl = baseUrl,
                                    onClick = { onSelectMedia(media.id) },
                                    onFocused = { heroCandidateState.value = media },
                                    cardWidth = rowCardWidth,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
