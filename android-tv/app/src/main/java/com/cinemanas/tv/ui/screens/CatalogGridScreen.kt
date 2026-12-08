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
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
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
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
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
    onSelectMedia: (String) -> Unit,
) {
    var genres by remember { mutableStateOf<List<FacetEntry>>(emptyList()) }
    var selectedGenre by remember { mutableStateOf("") }
    var sortBy by remember { mutableStateOf("added_desc") }
    var items by remember { mutableStateOf<List<MediaItem>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(baseUrl, refreshToken) {
        genres = runCatching { apiClient.getFacets(baseUrl).genres.take(14) }
            .getOrDefault(emptyList())
    }

    LaunchedEffect(baseUrl, mediaType, selectedGenre, sortBy, refreshToken) {
        loading = true
        error = null
        try {
            items = apiClient.getMedia(
                baseUrl = baseUrl,
                type = mediaType,
                genre = selectedGenre,
                sort = sortBy
            ).items
        } catch (e: Exception) {
            error = e.message ?: "Errore caricamento catalogo"
        } finally {
            loading = false
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 24.dp, vertical = 18.dp)
    ) {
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
                        onClick = { sortBy = key }
                    )
                }
            }
        }

        Spacer(Modifier.height(12.dp))

        if (genres.isNotEmpty()) {
            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                contentPadding = PaddingValues(end = 16.dp)
            ) {
                item {
                    TvFilterChip(
                        label = "Tutti",
                        selected = selectedGenre.isBlank(),
                        onClick = { selectedGenre = "" }
                    )
                }
                items(genres, key = { it.name }) { g ->
                    TvFilterChip(
                        label = g.name,
                        selected = selectedGenre == g.name,
                        onClick = { selectedGenre = if (selectedGenre == g.name) "" else g.name }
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
                    columns = GridCells.Adaptive(minSize = 152.dp),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalArrangement = Arrangement.spacedBy(20.dp),
                    contentPadding = PaddingValues(bottom = 32.dp),
                    modifier = Modifier.fillMaxSize()
                ) {
                    items(items, key = { it.id }) { media ->
                        MediaPosterCard(
                            item = media,
                            baseUrl = baseUrl,
                            onClick = { onSelectMedia(media.id) },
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
