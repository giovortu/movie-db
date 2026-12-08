package com.cinemanas.tv.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

private val Context.settingsDataStore: DataStore<Preferences> by preferencesDataStore(name = "cinemanas_settings")

class SettingsRepository(private val context: Context) {
    private object Keys {
        val SERVER_URL = stringPreferencesKey("server_url")
        val PLAYER_MODE = stringPreferencesKey("player_mode")
    }

    val settingsFlow: Flow<AppSettings> = context.settingsDataStore.data.map { prefs ->
        val rawUrl = prefs[Keys.SERVER_URL]
        val url = if (rawUrl.isNullOrBlank()) {
            AppSettings.DEFAULT_SERVER_URL
        } else {
            normalizeServerUrl(rawUrl)
        }
        val mode = PlayerMode.fromStored(prefs[Keys.PLAYER_MODE])
        AppSettings(serverUrl = url, playerMode = mode)
    }

    suspend fun updateServerUrl(rawUrl: String): String {
        val normalized = normalizeServerUrl(rawUrl)
        context.settingsDataStore.edit { prefs ->
            prefs[Keys.SERVER_URL] = normalized
        }
        return normalized
    }

    suspend fun updatePlayerMode(mode: PlayerMode) {
        context.settingsDataStore.edit { prefs ->
            prefs[Keys.PLAYER_MODE] = mode.name
        }
    }

    companion object {
        fun normalizeServerUrl(raw: String): String {
            val trimmed = raw.trim().trimEnd('/')
            if (trimmed.isEmpty()) return AppSettings.DEFAULT_SERVER_URL
            return if (trimmed.startsWith("http://", ignoreCase = true) ||
                trimmed.startsWith("https://", ignoreCase = true)
            ) {
                trimmed
            } else {
                "http://$trimmed"
            }
        }
    }
}
