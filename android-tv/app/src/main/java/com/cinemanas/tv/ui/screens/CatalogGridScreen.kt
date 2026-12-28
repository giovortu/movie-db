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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cinemanas.tv.data.ApiClient
import com.cinemanas.tv.data.FacetEntry
import com.cinemanas.tv.data.MediaItem
import com.cinemanas.tv.ui.components.MediaPosterCard
import com.cinemanas.tv.ui.theme.AccentAmber
import com.cinemanas.tv.ui.theme.BgPrimary
import com.cinemanas.tv.ui.theme.BorderSubtle
import com.cinemanas.tv.ui.theme.SurfaceCard
import com.cinemanas.tv.ui.theme.SurfaceElevated
import com.cinemanas.tv.ui.theme.TextMuted
import com.cinemanas.tv.ui.theme.TextPrimary
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

private val SORT_OPTIONS = listOf(
    "added_desc" to "Recenti",
    "title_asc" to "Titolo A-Z",
    "year_desc" to "Anno",
    "rating_desc" to "Rating",
)

@Composable
fun CatalogGridScreen(
    mediaType: String, // "movie" or "tvshow"
    screenTitle: String,
    baseUrl: String,
    apiClient: ApiClient,
    refreshToken: Int,
    selectedGenre: String,
    onSelectedGenreChange: (String) -> Unit,
    sortBy: String,
    onSortByChange: (String) -> Unit,
    gridState: LazyGridState = rememberLazyGridState(),
    lastSelectedItemId: String? = null,
    onFocusRestored: () -> Unit = {},
    isCompact: Boolean = false,
    isTvDevice: Boolean = false,
    onSelectMedia: (String) -> Unit,
) {
    val initialSnap = remember(baseUrl) { apiClient.peekCatalog(baseUrl) }
    var allItems by remember(baseUrl) { mutableStateOf(initialSnap?.items ?: emptyList()) }
    var genres by remember(baseUrl) { mutableStateOf(initialSnap?.facets?.genres ?: emptyList()) }
    var items by remember(mediaType, initialSnap) {
        mutableStateOf(
            initialSnap?.let {
                ApiClient.filterAndSortLocally(
                    allItems = it.items,
                    type = mediaType,
                    genre = selectedGenre,
                    sort = sortBy,
                )
            } ?: emptyList()
        )
    }
    var loading by remember { mutableStateOf(initialSnap == null) }
    var error by remember { mutableStateOf<String?>(null) }
    val restoreFocusRequester = remember(lastSelectedItemId) { FocusRequester() }

    LaunchedEffect(baseUrl, refreshToken) {
        val force = refreshToken > 0
        if (allItems.isEmpty()) loading = true
        error = null
        try {
            val snap = apiClient.getCatalogSnapshot(baseUrl, forceRefresh = force)
            allItems = snap.items
            genres = snap.facets.genres
        } catch (e: Exception) {
            error = e.message ?: "Errore caricamento catalogo"
        } finally {
            loading = false
        }
    }

    LaunchedEffect(allItems, mediaType, selectedGenre, sortBy) {
        items = withContext(Dispatchers.Default) {
            ApiClient.filterAndSortLocally(
                allItems = allItems,
                type = mediaType,
                genre = selectedGenre,
                sort = sortBy,
            )
        }
    }

    LaunchedEffect(lastSelectedItemId, items, isTvDevice) {
        if (isTvDevice && !lastSelectedItemId.isNullOrBlank() && items.any { it.id == lastSelectedItemId }) {
            delay(40)
            runCatching { restoreFocusRequester.requestFocus() }
            onFocusRestored()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(
                horizontal = if (isCompact) 14.dp else 24.dp,
                vertical = if (isCompact) 12.dp else 18.dp,
            )
    ) {
        if (isCompact) {
            Text(
                text = "$screenTitle (${items.size})",
                color = TextPrimary,
                fontSize = 20.sp,
                fontWeight = FontWeight.ExtraBold
            )
            Spacer(Modifier.height(10.dp))
            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                contentPadding = PaddingValues(end = 12.dp)
            ) {
                items(SORT_OPTIONS, key = { it.first }) { (key, label) ->
                    TvFilterChip(
                        label = label,
                        selected = sortBy == key,
                        onClick = { onSortByChange(key) }
                    )
                }
            }
        } else {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "$screenTitle (${items.size})",
                    color = TextPrimary,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.ExtraBold
                )

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SORT_OPTIONS.forEach { (key, label) ->
                        TvFilterChip(
                            label = label,
                            selected = sortBy == key,
                            onClick = { onSortByChange(key) }
                        )
                    }
                }
            }
        }

        Spacer(Modifier.height(if (isCompact) 8.dp else 12.dp))

        if (genres.isNotEmpty()) {
            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                contentPadding = PaddingValues(end = 16.dp)
            ) {
                item {
                    TvFilterChip(
                        label = "Tutti",
                        selected = selectedGenre.isBlank(),
                        onClick = { onSelectedGenreChange("") }
                    )
                }
                items(genres, key = { it.name }) { g ->
                    TvFilterChip(
                        label = g.name,
                        selected = selectedGenre == g.name,
                        onClick = { onSelectedGenreChange(if (selectedGenre == g.name) "" else g.name) }
                    )
                }
            }
            Spacer(Modifier.height(14.dp))
        }

        when {
            loading && items.isEmpty() -> {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = AccentAmber)
                }
            }
            error != null && items.isEmpty() -> {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text(error.orEmpty(), color = TextMuted)
                }
            }
            items.isEmpty() -> {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text("Nessun titolo trovato con questi filtri.", color = TextMuted)
                }
            }
            else -> {
                LazyVerticalGrid(
                    state = gridState,
                    columns = if (isCompact) GridCells.Fixed(3) else GridCells.Adaptive(minSize = 152.dp),
                    horizontalArrangement = Arrangement.spacedBy(if (isCompact) 10.dp else 16.dp),
                    verticalArrangement = Arrangement.spacedBy(if (isCompact) 14.dp else 20.dp),
                    contentPadding = PaddingValues(
                        start = 10.dp,
                        end = 10.dp,
                        top = 10.dp,
                        bottom = 28.dp,
                    ),
                    modifier = Modifier.fillMaxSize()
                ) {
                    items(items, key = { it.id }) { media ->
                        MediaPosterCard(
                            item = media,
                            baseUrl = baseUrl,
                            onClick = { onSelectMedia(media.id) },
                            cardWidth = Dp.Unspecified,
                            focusRequester = if (media.id == lastSelectedItemId) restoreFocusRequester else null,
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun TvFilterChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    var isFocused by remember { mutableStateOf(false) }
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(999.dp),
        color = when {
            isFocused -> AccentAmber
            selected -> SurfaceElevated
            else -> SurfaceCard
        },
        border = BorderStroke(
            width = if (isFocused || selected) 1.5.dp else 1.dp,
            color = if (isFocused || selected) AccentAmber else BorderSubtle
        ),
        modifier = Modifier.onFocusChanged { isFocused = it.isFocused }
    ) {
        Text(
            text = label,
            color = if (isFocused) BgPrimary else if (selected) AccentAmber else TextPrimary,
            fontSize = 12.sp,
            fontWeight = if (selected || isFocused) FontWeight.Bold else FontWeight.Medium,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp)
        )
    }
}
