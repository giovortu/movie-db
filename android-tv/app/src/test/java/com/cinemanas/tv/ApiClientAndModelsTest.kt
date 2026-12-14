package com.cinemanas.tv

import com.cinemanas.tv.data.ApiClient
import com.cinemanas.tv.data.AppSettings
import com.cinemanas.tv.data.LibraryStatus
import com.cinemanas.tv.data.MediaDetail
import com.cinemanas.tv.data.MediaItem
import com.cinemanas.tv.data.MediaListResponse
import com.cinemanas.tv.data.PlayerMode
import com.cinemanas.tv.data.SettingsRepository
import com.cinemanas.tv.data.WatchProgressResponse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ApiClientAndModelsTest {

    @Test
    fun normalizeServerUrl_handlesMissingSchemeAndTrailingSlashes() {
        assertEquals(
            "http://192.168.0.227:3005",
            SettingsRepository.normalizeServerUrl("192.168.0.227:3005/")
        )
        assertEquals(
            "http://192.168.0.227:3005",
            SettingsRepository.normalizeServerUrl("  http://192.168.0.227:3005///  ")
        )
        assertEquals(
            AppSettings.DEFAULT_SERVER_URL,
            SettingsRepository.normalizeServerUrl("   ")
        )
    }

    @Test
    fun apiClient_buildsExpectedStreamAndM3uUrls() {
        val base = "http://192.168.0.227:3005"
        assertEquals(
            "http://192.168.0.227:3005/api/image?path=abc",
            ApiClient.resolveUrl(base, "/api/image?path=abc")
        )
        assertEquals(
            "https://image.tmdb.org/t/p/w342/foo.jpg",
            ApiClient.resolveUrl(base, "https://image.tmdb.org/t/p/w342/foo.jpg")
        )
        assertEquals(
            "http://192.168.0.227:3005/api/stream?path=%2Fmnt%2Fnas%2FTest%20Film.mkv",
            ApiClient.buildStreamUrl(base, "/mnt/nas/Test Film.mkv")
        )
        assertEquals(
            "http://192.168.0.227:3005/api/stream/series/show1/playlist.m3u?season=2",
            ApiClient.buildSeriesM3uUrl(base, "show1", 2)
        )
    }

    @Test
    fun jsonDeserialization_parsesBackendPayloadsCleanly() {
        val client = ApiClient()

        val status = client.json.decodeFromString<LibraryStatus>(
            """{"isScanning":false,"nasRoot":"/mnt/nas/movies","stats":{"totalItems":120,"moviesCount":90,"tvShowsCount":30,"totalEpisodesCount":450}}"""
        )
        assertEquals(90, status.stats.moviesCount)
        assertEquals(30, status.stats.tvShowsCount)

        val list = client.json.decodeFromString<MediaListResponse>(
            """{"total":1,"items":[{"id":"m1","type":"movie","title":"Inception","year":2010,"rating":8.8,"genres":["Fantascienza"],"posterUrl":"/api/image?path=p.jpg"}]}"""
        )
        assertEquals(1, list.items.size)
        assertEquals("Inception", list.items.first().title)

        val detail = client.json.decodeFromString<MediaDetail>(
            """{"id":"tv1","type":"tvshow","title":"Severance","episodes":[{"id":"e1","title":"Pilot","season":1,"episode":1,"videoPath":"/mnt/nas/s01e01.mkv"}]}"""
        )
        assertEquals(1, detail.episodes.size)

        val prog = client.json.decodeFromString<WatchProgressResponse>(
            """{"items":[{"videoPath":"/mnt/nas/Inception.mkv","itemId":"m1","type":"movie","title":"Inception","positionMs":60000,"durationMs":120000}]}"""
        )
        assertEquals(0.5f, prog.items.first().progressFraction, 0.01f)
        assertTrue(PlayerMode.fromStored("NOVA") == PlayerMode.NOVA)
    }

    @Test
    fun filterAndSortLocally_filtersByTypeGenreQueryAndSortsCorrectly() {
        val sample = listOf(
            MediaItem(
                id = "1",
                type = "movie",
                title = "Inception",
                year = 2010,
                rating = 8.8,
                genres = listOf("Fantascienza", "Azione"),
                fileTimestampMs = 1000L,
            ),
            MediaItem(
                id = "2",
                type = "movie",
                title = "Arrival",
                year = 2016,
                rating = 7.9,
                genres = listOf("Fantascienza", "Dramma"),
                fileTimestampMs = 3000L,
            ),
            MediaItem(
                id = "3",
                type = "tvshow",
                title = "Severance",
                year = 2022,
                rating = 8.7,
                genres = listOf("Dramma"),
                fileTimestampMs = 2000L,
            ),
        )

        val moviesByRating = ApiClient.filterAndSortLocally(sample, type = "movie", sort = "rating_desc")
        assertEquals(listOf("1", "2"), moviesByRating.map { it.id })

        val moviesByAdded = ApiClient.filterAndSortLocally(sample, type = "movie", sort = "added_desc")
        assertEquals(listOf("2", "1"), moviesByAdded.map { it.id })

        val dramaOnly = ApiClient.filterAndSortLocally(sample, genre = "dramma", sort = "title_asc")
        assertEquals(listOf("2", "3"), dramaOnly.map { it.id })

        val searchRes = ApiClient.filterAndSortLocally(sample, query = "2022")
        assertEquals(listOf("3"), searchRes.map { it.id })
    }
}
