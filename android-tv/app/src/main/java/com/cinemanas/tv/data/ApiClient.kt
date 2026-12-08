package com.cinemanas.tv.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.TimeUnit

class ApiClient(
    val okHttpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build(),
) {
    val json: Json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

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
        val body = json.encodeToString(payload).toRequestBody(jsonMediaType)
        return postJson("${cleanBase(baseUrl)}/api/progress", body)
    }

    suspend fun deleteProgress(baseUrl: String, videoPath: String): WatchProgressResponse =
        withContext(Dispatchers.IO) {
            val url = "${cleanBase(baseUrl)}/api/progress".toHttpUrl().newBuilder()
                .addQueryParameter("videoPath", videoPath)
                .build()
            val req = Request.Builder().url(url).delete().build()
            okHttpClient.newCall(req).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) throw IOException("HTTP ${resp.code}: $text")
                json.decodeFromString<WatchProgressResponse>(text)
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
