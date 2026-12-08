package com.cinemanas.tv

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.cinemanas.tv.data.ApiClient
import com.cinemanas.tv.data.SettingsRepository
import com.cinemanas.tv.ui.CinemaNasTvApp
import com.cinemanas.tv.ui.theme.CinemaNasTvTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val settingsRepository = SettingsRepository(applicationContext)
        val apiClient = ApiClient()

        setContent {
            CinemaNasTvTheme {
                CinemaNasTvApp(
                    settingsRepository = settingsRepository,
                    apiClient = apiClient,
                )
            }
        }
    }
}
