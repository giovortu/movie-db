package com.cinemanas.tv.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.TimeUnit

data class CatalogSnapshot(
    val baseUrl: String,
    val items: List<MediaItem>,
    val facets: FacetsResponse,
    val fetchedAtMs: Long,
)

class ApiClient(
    val okHttpClient: OkHttpClient = defaultOkHttpClient(),
) {
    val json: Json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    private val catalogMutex = Mutex()
    @Volatile
    private var cachedCatalog: CatalogSnapshot? = null
    @Volatile
    private var cachedProgressBaseUrl: String? = null
    @Volatile
    private var cachedProgress: List<WatchProgressEntry>? = null

    fun peekCatalog(baseUrl: String): CatalogSnapshot? {
        val clean = cleanBase(baseUrl)
        val snap = cachedCatalog ?: return null
        return if (snap.baseUrl == clean) snap else null
    }

    fun peekProgress(baseUrl: String): List<WatchProgressEntry>? {
        val clean = cleanBase(baseUrl)
        return if (cachedProgressBaseUrl == clean) cachedProgress else null
    }

    fun invalidateCatalog() {
        cachedCatalog = null
    }

    fun invalidateProgress() {
        cachedProgress = null
    }

    /**
     * Carica (o restituisce dalla cache in RAM) l'intero catalogo + facets con una sola chiamata parallela,
     * evitando di scaricare /api/media più volte su Home, Film, Serie TV e Cerca.
     */
    suspend fun getCatalogSnapshot(
        baseUrl: String,
        forceRefresh: Boolean = false,
    ): CatalogSnapshot {
        val clean = cleanBase(baseUrl)
        if (!forceRefresh) {
            cachedCatalog?.let { snap ->
                if (snap.baseUrl == clean) return snap
            }
        }
        return catalogMutex.withLock {
            if (!forceRefresh) {
                cachedCatalog?.let { snap ->
                    if (snap.baseUrl == clean) return@withLock snap
                }
            }
            coroutineScope {
                val mediaDeferred = async {
                    getMedia(baseUrl = clean, type = "all", sort = "added_desc")
                }
                val facetsDeferred = async {
                    runCatching { getFacets(clean) }.getOrDefault(FacetsResponse())
                }
                val snap = CatalogSnapshot(
                    baseUrl = clean,
                    items = mediaDeferred.await().items,
                    facets = facetsDeferred.await(),
                    fetchedAtMs = System.currentTimeMillis(),
                )
                cachedCatalog = snap
                snap
            }
        }
    }

    suspend fun getProgressCached(
        baseUrl: String,
        forceRefresh: Boolean = false,
    ): List<WatchProgressEntry> {
        val clean = cleanBase(baseUrl)
        if (!forceRefresh && cachedProgressBaseUrl == clean) {
            cachedProgress?.let { return it }
        }
        val items = runCatching { getProgress(clean).items }.getOrDefault(emptyList())
        cachedProgressBaseUrl = clean
        cachedProgress = items
        return items
    }

    suspend fun getStatus(baseUrl: String): LibraryStatus =
        getJson("${cleanBase(baseUrl)}/api/status")

    suspend fun getFacets(baseUrl: String): FacetsResponse =
        getJson("${cleanBase(baseUrl)}/api/facets")

    suspend fun getMedia(
        baseUrl: String,
        type: String = "all",
        genre: String = "",
        query: String = "",
        sort: String = "title_asc",
    ): MediaListResponse {
        val urlBuilder = "${cleanBase(baseUrl)}/api/media".toHttpUrl().newBuilder()
        urlBuilder.addQueryParameter("type", type)
        urlBuilder.addQueryParameter("sort", sort)
        if (genre.isNotBlank()) urlBuilder.addQueryParameter("genre", genre)
        if (query.isNotBlank()) urlBuilder.addQueryParameter("q", query)
        return getJson(urlBuilder.build().toString())
    }

    suspend fun getMediaDetail(baseUrl: String, id: String): MediaDetail {
        val encoded = encodeParam(id)
        return getJson("${cleanBase(baseUrl)}/api/media/$encoded")
    }

    suspend fun getSubtitles(baseUrl: String, videoPath: String): SubtitlesResponse {
        val url = "${cleanBase(baseUrl)}/api/stream/subtitles".toHttpUrl().newBuilder()
            .addQueryParameter("videoPath", videoPath)
            .build()
            .toString()
        return getJson(url)
    }

    suspend fun getProgress(baseUrl: String): WatchProgressResponse =
        getJson("${cleanBase(baseUrl)}/api/progress")

    suspend fun saveProgress(baseUrl: String, payload: WatchProgressPayload): WatchProgressResponse {
        val clean = cleanBase(baseUrl)
        val body = json.encodeToString(payload).toRequestBody(jsonMediaType)
        val res = postJson<WatchProgressResponse>("$clean/api/progress", body)
        cachedProgressBaseUrl = clean
        cachedProgress = res.items
        return res
    }

    suspend fun setWatched(baseUrl: String, payload: WatchedTogglePayload): WatchedToggleResponse {
        val clean = cleanBase(baseUrl)
        val body = json.encodeToString(payload).toRequestBody(jsonMediaType)
        val res = postJson<WatchedToggleResponse>("$clean/api/watched", body)
        cachedProgressBaseUrl = clean
        cachedProgress = res.items
        invalidateCatalog()
        return res
    }

    suspend fun setFavorite(baseUrl: String, payload: FavoriteTogglePayload): FavoriteToggleResponse {
        val clean = cleanBase(baseUrl)
        val body = json.encodeToString(payload).toRequestBody(jsonMediaType)
        val res = postJson<FavoriteToggleResponse>("$clean/api/favorites", body)
        invalidateCatalog()
        return res
    }

    suspend fun deleteProgress(
        baseUrl: String,
        videoPath: String,
        itemId: String = "",
        clearWatched: Boolean = false,
    ): WatchProgressResponse =
        withContext(Dispatchers.IO) {
            val clean = cleanBase(baseUrl)
            val urlBuilder = "$clean/api/progress".toHttpUrl().newBuilder()
                .addQueryParameter("videoPath", videoPath)
            if (itemId.isNotBlank()) {
                urlBuilder.addQueryParameter("itemId", itemId)
            }
            if (clearWatched) {
                urlBuilder.addQueryParameter("clearWatched", "true")
            }
            val req = Request.Builder().url(urlBuilder.build()).delete().build()
            okHttpClient.newCall(req).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) throw IOException("HTTP ${resp.code}: $text")
                val res = json.decodeFromString<WatchProgressResponse>(text)
                cachedProgressBaseUrl = clean
                cachedProgress = res.items
                if (clearWatched) {
                    invalidateCatalog()
                }
                res
            }
        }

    suspend fun triggerScan(baseUrl: String): SimpleActionResponse =
        postJson("${cleanBase(baseUrl)}/api/scan", "".toRequestBody(jsonMediaType))

    suspend fun fixSeries(baseUrl: String): SimpleActionResponse =
        postJson("${cleanBase(baseUrl)}/api/fix-series", "".toRequestBody(jsonMediaType))

    private suspend inline fun <reified T> getJson(url: String): T = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(url).get().build()
        okHttpClient.newCall(req).execute().use { resp ->
            val body = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) {
                throw IOException("HTTP ${resp.code}: ${body.take(200)}")
            }
            json.decodeFromString<T>(body)
        }
    }

    private suspend inline fun <reified T> postJson(
        url: String,
        body: okhttp3.RequestBody,
    ): T = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(url).post(body).build()
        okHttpClient.newCall(req).execute().use { resp ->
            val text = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) {
                throw IOException("HTTP ${resp.code}: ${text.take(200)}")
            }
            json.decodeFromString<T>(text)
        }
    }

    companion object {
        fun defaultOkHttpClient(): OkHttpClient {
            val dispatcher = Dispatcher().apply {
                maxRequests = 64
                maxRequestsPerHost = 16
            }
            return OkHttpClient.Builder()
                .dispatcher(dispatcher)
                .connectionPool(ConnectionPool(12, 5, TimeUnit.MINUTES))
                .connectTimeout(10, TimeUnit.SECONDS)
                .readTimeout(30, TimeUnit.SECONDS)
                .writeTimeout(15, TimeUnit.SECONDS)
                .build()
        }

        fun filterAndSortLocally(
            allItems: List<MediaItem>,
            type: String = "all",
            genre: String = "",
            query: String = "",
            sort: String = "added_desc",
        ): List<MediaItem> {
            val qLower = query.trim().lowercase()
            val gLower = genre.trim().lowercase()
            val filtered = allItems.filter { item ->
                if (type != "all" && item.type != type) return@filter false
                if (gLower.isNotEmpty() && item.genres.none { it.equals(gLower, ignoreCase = true) }) {
                    return@filter false
                }
                if (qLower.isNotEmpty()) {
                    val match = item.title.contains(qLower, ignoreCase = true) ||
                        item.originalTitle.contains(qLower, ignoreCase = true) ||
                        item.overview.contains(qLower, ignoreCase = true) ||
                        item.directors.any { it.contains(qLower, ignoreCase = true) } ||
                        item.actors.any { it.name.contains(qLower, ignoreCase = true) } ||
                        item.genres.any { it.contains(qLower, ignoreCase = true) } ||
                        item.studios.any { it.contains(qLower, ignoreCase = true) } ||
                        (item.year != null && item.year.toString() == qLower)
                    if (!match) return@filter false
                }
                true
            }
            return when (sort) {
                "title_asc" -> filtered.sortedBy { it.title.lowercase() }
                "title_desc" -> filtered.sortedByDescending { it.title.lowercase() }
                "year_desc" -> filtered.sortedWith(
                    compareByDescending<MediaItem> { it.year ?: 0 }.thenBy { it.title.lowercase() }
                )
                "rating_desc" -> filtered.sortedWith(
                    compareByDescending<MediaItem> { it.rating ?: 0.0 }.thenBy { it.title.lowercase() }
                )
                "added_desc" -> filtered.sortedWith(
                    compareByDescending<MediaItem> { it.fileTimestampMs }
                        .thenByDescending { it.fileDate }
                        .thenBy { it.title.lowercase() }
                )
                else -> filtered
            }
        }

        fun cleanBase(baseUrl: String): String = SettingsRepository.normalizeServerUrl(baseUrl)

        fun resolveUrl(baseUrl: String, pathOrUrl: String?): String {
            if (pathOrUrl.isNullOrBlank()) return ""
            val trimmed = pathOrUrl.trim()
            if (trimmed.startsWith("http://", ignoreCase = true) ||
                trimmed.startsWith("https://", ignoreCase = true)
            ) {
                return trimmed
            }
            val clean = cleanBase(baseUrl)
            return if (trimmed.startsWith("/")) "$clean$trimmed" else "$clean/$trimmed"
        }

        fun buildStreamUrl(baseUrl: String, videoPath: String): String {
            return "${cleanBase(baseUrl)}/api/stream?path=${encodeParam(videoPath)}"
        }

        fun buildSingleM3uUrl(baseUrl: String, videoPath: String, title: String): String {
            return "${cleanBase(baseUrl)}/api/stream/playlist.m3u?path=${encodeParam(videoPath)}&title=${encodeParam(title)}"
        }

        fun buildSeriesM3uUrl(baseUrl: String, showId: String, season: Int? = null): String {
            val base = "${cleanBase(baseUrl)}/api/stream/series/${encodeParam(showId)}/playlist.m3u"
            return if (season != null) "$base?season=$season" else base
        }

        private fun encodeParam(value: String): String {
            return URLEncoder.encode(value, StandardCharsets.UTF_8.name()).replace("+", "%20")
        }
    }
}
