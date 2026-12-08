package com.cinemanas.tv.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val BgPrimary = Color(0xFF020617)
val SurfaceCard = Color(0xFF0F172A)
val SurfaceElevated = Color(0xFF1E293B)
val BorderSubtle = Color(0xFF334155)

val AccentAmber = Color(0xFFF59E0B)
val AccentIndigo = Color(0xFF6366F1)
val AccentEmerald = Color(0xFF10B981)
val AccentRose = Color(0xFFF43F5E)

val TextPrimary = Color(0xFFF8FAFC)
val TextSecondary = Color(0xFFCBD5E1)
val TextMuted = Color(0xFF94A3B8)

private val CinemaDarkColors = darkColorScheme(
    primary = AccentAmber,
    onPrimary = BgPrimary,
    secondary = AccentIndigo,
    onSecondary = TextPrimary,
    tertiary = AccentEmerald,
    background = BgPrimary,
    onBackground = TextPrimary,
    surface = SurfaceCard,
    onSurface = TextPrimary,
    surfaceVariant = SurfaceElevated,
    onSurfaceVariant = TextSecondary,
    error = AccentRose,
)

@Composable
fun CinemaNasTvTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = CinemaDarkColors,
        content = content
    )
}
