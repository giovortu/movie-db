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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cinemanas.tv.data.ApiClient
import com.cinemanas.tv.data.FacetsResponse
import com.cinemanas.tv.data.MediaItem
import com.cinemanas.tv.data.WatchProgressEntry
import com.cinemanas.tv.player.formatTimeMs
import com.cinemanas.tv.ui.components.HeroBanner
import com.cinemanas.tv.ui.components.MediaPosterCard
import com.cinemanas.tv.ui.theme.AccentAmber
import com.cinemanas.tv.ui.theme.AccentRose
import com.cinemanas.tv.ui.theme.BgPrimary
import com.cinemanas.tv.ui.theme.TextMuted
import com.cinemanas.tv.ui.theme.TextPrimary

private data class HomeRow(
    val title: String,
    val items: List<MediaItem>,
)

@Composable
fun HomeScreen(
    baseUrl: String,
    apiClient: ApiClient,
    refreshToken: Int,
    onSelectMedia: (String) -> Unit,
    onResumeProgress: (WatchProgressEntry) -> Unit,
    onOpenSettings: () -> Unit,
) {
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var progressItems by remember { mutableStateOf<List<WatchProgressEntry>>(emptyList()) }
    var rows by remember { mutableStateOf<List<HomeRow>>(emptyList()) }
    var heroItem by remember { mutableStateOf<MediaItem?>(null) }

    LaunchedEffect(baseUrl, refreshToken) {
        loading = true
        error = null
        try {
            val recentRes = apiClient.getMedia(baseUrl, type = "all", sort = "added_desc")
            val topMoviesRes = apiClient.getMedia(baseUrl, type = "movie", sort = "rating_desc")
            val seriesRes = apiClient.getMedia(baseUrl, type = "tvshow", sort = "added_desc")
            val facets: FacetsResponse = runCatching { apiClient.getFacets(baseUrl) }
                .getOrDefault(FacetsResponse())
            val progressRes = runCatching { apiClient.getProgress(baseUrl).items }
                .getOrDefault(emptyList())

            progressItems = progressRes

            val builtRows = mutableListOf<HomeRow>()
            if (recentRes.items.isNotEmpty()) {
                builtRows.add(HomeRow("Aggiunti di recente", recentRes.items.take(20)))
            }
            if (topMoviesRes.items.isNotEmpty()) {
                builtRows.add(HomeRow("Film più votati", topMoviesRes.items.take(20)))
            }
            if (seriesRes.items.isNotEmpty()) {
                builtRows.add(HomeRow("Serie TV", seriesRes.items.take(20)))
            }

            // Top 3 genres
            for (genre in facets.genres.take(3)) {
                val gItems = recentRes.items.filter { m ->
                    m.genres.any { it.equals(genre.name, ignoreCase = true) }
                }
                if (gItems.size >= 3) {
                    builtRows.add(HomeRow(genre.name, gItems.take(20)))
                }
            }

            rows = builtRows
            if (heroItem == null) {
                heroItem = recentRes.items.firstOrNull()
                    ?: topMoviesRes.items.firstOrNull()
                    ?: seriesRes.items.firstOrNull()
            }
        } catch (e: Exception) {
            error = e.message ?: "Impossibile connettersi a $baseUrl"
        } finally {
            loading = false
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
            LazyColumn(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 24.dp),
                contentPadding = PaddingValues(top = 18.dp, bottom = 36.dp),
                verticalArrangement = Arrangement.spacedBy(22.dp)
            ) {
                item {
                    HeroBanner(item = heroItem, baseUrl = baseUrl)
                }

                if (progressItems.isNotEmpty()) {
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text(
                                text = "Continua a guardare",
                                color = AccentAmber,
                                fontSize = 18.sp,
                                fontWeight = FontWeight.Bold
                            )
                            LazyRow(
                                horizontalArrangement = Arrangement.spacedBy(14.dp),
                                contentPadding = PaddingValues(end = 24.dp)
                            ) {
                                items(progressItems, key = { it.videoPath }) { prog ->
                                    val pseudoItem = MediaItem(
                                        id = prog.itemId,
                                        type = prog.type,
                                        title = prog.title,
                                        posterUrl = prog.posterUrl,
                                        remotePoster = prog.remotePoster,
                                    )
                                    val subText = buildString {
                                        if (prog.subtitle.isNotBlank()) {
                                            append(prog.subtitle)
                                            append(" • ")
                                        }
                                        append(formatTimeMs(prog.positionMs))
                                    }
                                    MediaPosterCard(
                                        item = pseudoItem,
                                        baseUrl = baseUrl,
                                        onClick = { onResumeProgress(prog) },
                                        progressFraction = prog.progressFraction,
                                        subtitleOverride = subText,
                                    )
                                }
                            }
                        }
                    }
                }

                items(rows, key = { it.title }) { row ->
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = row.title,
                                color = TextPrimary,
                                fontSize = 18.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                        LazyRow(
                            horizontalArrangement = Arrangement.spacedBy(14.dp),
                            contentPadding = PaddingValues(end = 24.dp)
                        ) {
                            items(row.items, key = { "${row.title}_${it.id}" }) { media ->
                                MediaPosterCard(
                                    item = media,
                                    baseUrl = baseUrl,
                                    onClick = { onSelectMedia(media.id) },
                                    onFocused = { heroItem = media }
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
