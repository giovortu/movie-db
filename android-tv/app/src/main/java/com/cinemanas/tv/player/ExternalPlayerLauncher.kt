package com.cinemanas.tv.player

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import com.cinemanas.tv.data.PlayerMode

object ExternalPlayerLauncher {

    fun isPackageInstalled(context: Context, packageName: String?): Boolean {
        if (packageName.isNullOrBlank()) return false
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(
                    packageName,
                    PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(packageName, 0)
            }
            true
        } catch (_: PackageManager.NameNotFoundException) {
            false
        }
    }

    fun buildVideoIntent(
        context: Context,
        streamUrl: String,
        title: String,
        positionMs: Long = 0L,
        playerMode: PlayerMode,
    ): Intent {
        val base = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(Uri.parse(streamUrl), "video/*")
            putExtra("title", title)
            putExtra("return_result", true)
            if (positionMs > 0L) {
                // VLC reads long/int `position` and `from_start=false`; Nova/MX read int `position`
                putExtra("from_start", false)
                putExtra("position", positionMs.toInt())
                putExtra("extra_position", positionMs)
            } else {
                putExtra("from_start", true)
            }
        }

        val targetPkg = playerMode.packageName
        if (!targetPkg.isNullOrBlank() && isPackageInstalled(context, targetPkg)) {
            base.setPackage(targetPkg)
            return base
        }

        return Intent.createChooser(base, "Riproduci con...")
    }

    fun buildSeriesM3uIntent(
        context: Context,
        m3uUrl: String,
        title: String,
        playerMode: PlayerMode,
    ): Intent {
        val base = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(Uri.parse(m3uUrl), "audio/x-mpegurl")
            putExtra("title", title)
        }

        val targetPkg = playerMode.packageName
        if (!targetPkg.isNullOrBlank() && isPackageInstalled(context, targetPkg)) {
            base.setPackage(targetPkg)
            return base
        }

        return Intent.createChooser(base, "Apri playlist serie con...")
    }

    /**
     * Parses playback position & duration returned by VLC ("extra_position", "extra_duration")
     * or Nova / MX Player ("position", "duration"). Returns Pair(positionMs, durationMs) or null.
     */
    fun extractPlaybackResult(data: Intent?): Pair<Long, Long>? {
        if (data == null) return null
        val extras = data.extras ?: return null

        fun readLongAny(key: String): Long {
            if (!extras.containsKey(key)) return -1L
            return when (val v = extras.get(key)) {
                is Long -> v
                is Int -> v.toLong()
                is Number -> v.toLong()
                else -> -1L
            }
        }

        val pos = listOf("extra_position", "position")
            .map(::readLongAny)
            .firstOrNull { it >= 0L } ?: -1L
        val dur = listOf("extra_duration", "duration")
            .map(::readLongAny)
            .firstOrNull { it > 0L } ?: 0L

        return if (pos >= 0L) pos to dur else null
    }
}
