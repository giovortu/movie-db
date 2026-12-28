package com.cinemanas.tv.ui.screens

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
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cinemanas.tv.data.ApiClient
import com.cinemanas.tv.data.MediaItem
import com.cinemanas.tv.ui.components.MediaPosterCard
import com.cinemanas.tv.ui.theme.AccentAmber
import com.cinemanas.tv.ui.theme.BorderSubtle
import com.cinemanas.tv.ui.theme.SurfaceCard
import com.cinemanas.tv.ui.theme.TextMuted
import com.cinemanas.tv.ui.theme.TextPrimary
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

@Composable
fun SearchScreen(
    baseUrl: String,
    apiClient: ApiClient,
    query: String,
    onQueryChange: (String) -> Unit,
    results: List<MediaItem>,
    onResultsChange: (List<MediaItem>) -> Unit,
    gridState: LazyGridState = rememberLazyGridState(),
    refreshToken: Int = 0,
    lastSelectedItemId: String? = null,
    onFocusRestored: () -> Unit = {},
    isCompact: Boolean = false,
    isTvDevice: Boolean = false,
    onSelectMedia: (String) -> Unit,
) {
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val restoreFocusRequester = remember(lastSelectedItemId) { FocusRequester() }

    LaunchedEffect(baseUrl, query, refreshToken) {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) {
            if (results.isNotEmpty()) onResultsChange(emptyList())
            error = null
            loading = false
            return@LaunchedEffect
        }
        val cached = apiClient.peekCatalog(baseUrl)
        if (cached != null) {
            if (results.isEmpty()) delay(120)
            error = null
            val filtered = withContext(Dispatchers.Default) {
                ApiClient.filterAndSortLocally(
                    allItems = cached.items,
                    query = trimmed,
                    sort = "title_asc",
                )
            }
            onResultsChange(filtered)
            loading = false
            return@LaunchedEffect
        }
        if (results.isEmpty()) {
            delay(240)
            loading = true
        }
        error = null
        try {
            val snap = apiClient.getCatalogSnapshot(baseUrl)
            val filtered = withContext(Dispatchers.Default) {
                ApiClient.filterAndSortLocally(
                    allItems = snap.items,
                    query = trimmed,
                    sort = "title_asc",
                )
            }
            onResultsChange(filtered)
        } catch (e: Exception) {
            if (results.isEmpty()) {
                error = e.message ?: "Errore ricerca"
            }
        } finally {
            loading = false
        }
    }

    LaunchedEffect(lastSelectedItemId, results, isTvDevice) {
        if (isTvDevice && !lastSelectedItemId.isNullOrBlank() && results.any { it.id == lastSelectedItemId }) {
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
                vertical = if (isCompact) 12.dp else 20.dp,
            )
    ) {
        Text(
            text = "Cerca nel catalogo",
            color = TextPrimary,
            fontSize = if (isCompact) 20.sp else 24.sp,
            fontWeight = FontWeight.ExtraBold
        )
        Spacer(Modifier.height(12.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            OutlinedTextField(
                value = query,
                onValueChange = onQueryChange,
                singleLine = true,
                placeholder = { Text("Titolo, regista, attore, genere, anno...", color = TextMuted) },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = AccentAmber) },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = {}),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = AccentAmber,
                    unfocusedBorderColor = BorderSubtle,
                    focusedTextColor = TextPrimary,
                    unfocusedTextColor = TextPrimary,
                    focusedContainerColor = SurfaceCard,
                    unfocusedContainerColor = SurfaceCard,
                ),
                modifier = Modifier.weight(1f)
            )
            if (query.isNotEmpty()) {
                Spacer(Modifier.width(10.dp))
                Button(
                    onClick = { onQueryChange("") },
                    colors = ButtonDefaults.buttonColors(containerColor = SurfaceCard)
                ) {
                    Icon(Icons.Default.Clear, contentDescription = "Pulisci")
                    Spacer(Modifier.width(4.dp))
                    Text("Pulisci")
                }
            }
        }

        Spacer(Modifier.height(18.dp))

        when {
            loading && results.isEmpty() -> {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = AccentAmber)
                }
            }
            error != null && results.isEmpty() -> {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text(error.orEmpty(), color = TextMuted)
                }
            }
            query.isBlank() -> {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text(
                        text = "Digita un titolo, attore, regista o genere per cercare.",
                        color = TextMuted,
                        fontSize = 15.sp
                    )
                }
            }
            results.isEmpty() -> {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text("Nessun risultato per \"$query\".", color = TextMuted, fontSize = 15.sp)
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
                    items(results, key = { it.id }) { media ->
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
