package com.cinemanas.tv.data

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable

@Immutable
@Serializable
data class LibraryStats(
    val totalItems: Int = 0,
    val moviesCount: Int = 0,
    val tvShowsCount: Int = 0,
    val totalEpisodesCount: Int = 0,
    val totalNfoFiles: Int = 0,
)

@Serializable
data class LibraryStatus(
    val isScanning: Boolean = false,
    val scannedAt: String? = null,
    val nasRoot: String = "",
    val durationMs: Long = 0,
    val stats: LibraryStats = LibraryStats(),
)

@Immutable
@Serializable
data class FacetEntry(
    val name: String = "",
    val count: Int = 0,
)

@Serializable
data class FacetTypes(
    val all: Int = 0,
    val movie: Int = 0,
    val tvshow: Int = 0,
)

@Immutable
@Serializable
data class FacetsResponse(
    val types: FacetTypes = FacetTypes(),
    val genres: List<FacetEntry> = emptyList(),
    val directors: List<FacetEntry> = emptyList(),
    val actors: List<FacetEntry> = emptyList(),
    val studios: List<FacetEntry> = emptyList(),
    val years: List<Int> = emptyList(),
)

@Immutable
@Serializable
data class Actor(
    val name: String = "",
    val role: String = "",
    val thumb: String = "",
)

@Immutable
@Serializable
data class Episode(
    val id: String = "",
    val title: String = "",
    val season: Int = 1,
    val episode: Int = 0,
    val overview: String = "",
    val rating: Double? = null,
    val aired: String = "",
    val runtime: Int? = null,
    val videoPath: String = "",
    val videoFileName: String = "",
    val nfoPath: String = "",
    val sizeBytes: Long? = null,
    val watched: Boolean = false,
)

@Immutable
@Serializable
data class VideoFile(
    val name: String = "",
    val fullPath: String = "",
    val folderPath: String = "",
    val format: String = "",
    val sizeBytes: Long? = null,
)

@Immutable
@Serializable
data class MediaItem(
    val id: String = "",
    val type: String = "movie",
    val title: String = "",
    val originalTitle: String = "",
    val tagline: String = "",
    val overview: String = "",
    val rating: Double? = null,
    val year: Int? = null,
    val runtime: Int? = null,
    val mpaa: String = "",
    val imdbId: String = "",
    val tmdbId: String = "",
    val directors: List<String> = emptyList(),
    val writers: List<String> = emptyList(),
    val genres: List<String> = emptyList(),
    val studios: List<String> = emptyList(),
    val countries: List<String> = emptyList(),
    val actors: List<Actor> = emptyList(),
    val posterPath: String = "",
    val fanartPath: String = "",
    val remotePoster: String = "",
    val remoteFanart: String = "",
    val posterUrl: String = "",
    val fanartUrl: String = "",
    val logoUrl: String = "",
    val folderPath: String = "",
    val videoPath: String = "",
    val videoFormat: String = "",
    val seasonCount: Int = 0,
    val episodeCount: Int = 0,
    val watched: Boolean = false,
    val watchedEpisodesCount: Int = 0,
    val favorite: Boolean = false,
    val favoriteAddedAt: String = "",
    val fileDate: String = "",
    val fileTimestampMs: Long = 0L,
)

@Immutable
@Serializable
data class MediaDetail(
    val id: String = "",
    val type: String = "movie",
    val title: String = "",
    val originalTitle: String = "",
    val tagline: String = "",
    val overview: String = "",
    val rating: Double? = null,
    val year: Int? = null,
    val runtime: Int? = null,
    val mpaa: String = "",
    val imdbId: String = "",
    val tmdbId: String = "",
    val directors: List<String> = emptyList(),
    val writers: List<String> = emptyList(),
    val genres: List<String> = emptyList(),
    val studios: List<String> = emptyList(),
    val countries: List<String> = emptyList(),
    val actors: List<Actor> = emptyList(),
    val posterPath: String = "",
    val fanartPath: String = "",
    val remotePoster: String = "",
    val remoteFanart: String = "",
    val posterUrl: String = "",
    val fanartUrl: String = "",
    val folderPath: String = "",
    val videoPath: String = "",
    val videoFormat: String = "",
    val seasonCount: Int = 0,
    val episodeCount: Int = 0,
    val watched: Boolean = false,
    val watchedEpisodesCount: Int = 0,
    val favorite: Boolean = false,
    val favoriteAddedAt: String = "",
    val episodes: List<Episode> = emptyList(),
    val videoFiles: List<VideoFile> = emptyList(),
    val videoFolders: List<String> = emptyList(),
)

@Serializable
data class MediaListResponse(
    val total: Int = 0,
    val items: List<MediaItem> = emptyList(),
)

@Serializable
data class SubtitleTrack(
    val label: String = "Sottotitoli",
    val lang: String = "it",
    val fileName: String = "",
    val url: String = "",
)

@Serializable
data class SubtitlesResponse(
    val tracks: List<SubtitleTrack> = emptyList(),
)

@Immutable
@Serializable
data class WatchProgressEntry(
    val videoPath: String = "",
    val itemId: String = "",
    val type: String = "movie",
    val title: String = "",
    val subtitle: String = "",
    val season: Int? = null,
    val episode: Int? = null,
    val posterPath: String = "",
    val remotePoster: String = "",
    val posterUrl: String = "",
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val watched: Boolean = false,
    val watchedAt: String = "",
    val updatedAt: String = "",
) {
    val progressFraction: Float
        get() = if (durationMs > 0L) (positionMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f) else 0f
}

@Serializable
data class WatchProgressResponse(
    val items: List<WatchProgressEntry> = emptyList(),
    val watched: List<WatchProgressEntry> = emptyList(),
)

@Serializable
data class WatchedTogglePayload(
    val videoPath: String = "",
    val itemId: String = "",
    val type: String = "movie",
    val title: String = "",
    val subtitle: String = "",
    val season: Int? = null,
    val episode: Int? = null,
    val posterPath: String = "",
    val remotePoster: String = "",
    val watched: Boolean = true,
    val resetProgress: Boolean = false,
)

@Serializable
data class WatchedToggleResponse(
    val watched: Boolean = false,
    val items: List<WatchProgressEntry> = emptyList(),
)

@Serializable
data class FavoriteTogglePayload(
    val itemId: String = "",
    val favorite: Boolean = true,
    val type: String = "movie",
    val title: String = "",
    val posterPath: String = "",
    val remotePoster: String = "",
)

@Serializable
data class FavoriteToggleResponse(
    val favorite: Boolean = false,
    val items: List<MediaItem> = emptyList(),
)

@Serializable
data class WatchProgressPayload(
    val videoPath: String,
    val itemId: String,
    val type: String,
    val title: String,
    val subtitle: String = "",
    val season: Int? = null,
    val episode: Int? = null,
    val posterPath: String = "",
    val remotePoster: String = "",
    val positionMs: Long,
    val durationMs: Long,
)

@Serializable
data class SimpleActionResponse(
    val message: String = "",
)

enum class PlayerMode(
    val label: String,
    val description: String,
    val packageName: String?,
) {
    VLC(
        label = "VLC Media Player",
        description = "Consigliato per MKV, AVI, audio AC3/DTS e playlist serie (.m3u)",
        packageName = "org.videolan.vlc",
    ),
    NOVA(
        label = "Nova Video Player",
        description = "Ottimo con librerie .archos.nfo e sottotitoli automatici",
        packageName = "org.courville.nova",
    ),
    EXOPLAYER(
        label = "ExoPlayer (Integrato)",
        description = "Player interno con ripresa automatica e sottotitoli .srt/.vtt",
        packageName = null,
    ),
    CHOOSER(
        label = "Chiedi ogni volta",
        description = "Mostra il selettore app di Android TV ad ogni riproduzione",
        packageName = null,
    );

    companion object {
        fun fromStored(value: String?): PlayerMode {
            return entries.firstOrNull { it.name.equals(value, ignoreCase = true) } ?: VLC
        }
    }
}

data class AppSettings(
    val serverUrl: String = DEFAULT_SERVER_URL,
    val playerMode: PlayerMode = PlayerMode.VLC,
) {
    companion object {
        const val DEFAULT_SERVER_URL = "http://192.168.0.227:3005"
    }
}

data class PlayableItem(
    val videoPath: String,
    val title: String,
    val subtitle: String = "",
    val season: Int? = null,
    val episode: Int? = null,
    val format: String = "",
)

data class PlaybackRequest(
    val itemId: String,
    val type: String,
    val title: String,
    val subtitle: String = "",
    val posterPath: String = "",
    val remotePoster: String = "",
    val queue: List<PlayableItem>,
    val startIndex: Int = 0,
    val startPositionMs: Long = 0L,
)
