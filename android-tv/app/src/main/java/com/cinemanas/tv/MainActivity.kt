package com.cinemanas.tv

import android.app.UiModeManager
import android.content.Context
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import coil.Coil
import coil.ImageLoader
import coil.disk.DiskCache
import coil.memory.MemoryCache
import com.cinemanas.tv.data.ApiClient
import com.cinemanas.tv.data.SettingsRepository
import com.cinemanas.tv.ui.CinemaNasTvApp
import com.cinemanas.tv.ui.theme.CinemaNasTvTheme
import java.io.File

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val isTvDevice = detectTvDevice(this)
        if (isTvDevice) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        } else {
            enableEdgeToEdge(
                statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
                navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            )
        }

        val settingsRepository = SettingsRepository(applicationContext)
        val apiClient = ApiClient()

        Coil.setImageLoader(
            ImageLoader.Builder(applicationContext)
                .okHttpClient(apiClient.okHttpClient)
                .memoryCache {
                    MemoryCache.Builder(applicationContext)
                        .maxSizePercent(0.25)
                        .build()
                }
                .diskCache {
                    DiskCache.Builder()
                        .directory(File(applicationContext.cacheDir, "image_cache"))
                        .maxSizeBytes(100L * 1024L * 1024L)
                        .build()
                }
                .allowRgb565(true)
                .respectCacheHeaders(false)
                .build()
        )

        setContent {
            CinemaNasTvTheme {
                CinemaNasTvApp(
                    settingsRepository = settingsRepository,
                    apiClient = apiClient,
                    isTvDevice = isTvDevice,
                )
            }
        }
    }

    companion object {
        fun detectTvDevice(context: Context): Boolean {
            val uiModeManager = context.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
            if (uiModeManager?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION) {
                return true
            }
            return context.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK) &&
                !context.packageManager.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN)
        }
    }
}
