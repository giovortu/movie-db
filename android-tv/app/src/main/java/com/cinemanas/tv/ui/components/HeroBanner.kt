package com.cinemanas.tv.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import coil.size.Precision
import com.cinemanas.tv.data.ApiClient
import com.cinemanas.tv.data.MediaItem
import com.cinemanas.tv.ui.theme.AccentAmber
import com.cinemanas.tv.ui.theme.AccentIndigo
import com.cinemanas.tv.ui.theme.BgPrimary
import com.cinemanas.tv.ui.theme.SurfaceCard
import com.cinemanas.tv.ui.theme.TextMuted
import com.cinemanas.tv.ui.theme.TextPrimary
import com.cinemanas.tv.ui.theme.TextSecondary

@Composable
fun HeroBanner(
    item: MediaItem?,
    baseUrl: String,
    isCompact: Boolean = false,
    onClick: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(if (isCompact) 205.dp else 230.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(SurfaceCard)
            .then(if (onClick != null && item != null) Modifier.clickable(onClick = onClick) else Modifier)
    ) {
        if (item != null) {
            val context = LocalContext.current
            val backdrop = remember(baseUrl, item.fanartUrl, item.remoteFanart, item.posterUrl) {
                ApiClient.resolveUrl(
                    baseUrl,
                    item.fanartUrl.ifBlank { item.remoteFanart }.ifBlank { item.posterUrl }
                )
            }
            val backdropRequest = remember(backdrop, context) {
                if (backdrop.isBlank()) null
                else ImageRequest.Builder(context)
                    .data(backdrop)
                    .size(960, 540)
                    .precision(Precision.INEXACT)
                    .allowRgb565(true)
                    .crossfade(150)
                    .build()
            }
            if (backdropRequest != null) {
                AsyncImage(
                    model = backdropRequest,
                    contentDescription = item.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            }

            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.horizontalGradient(
                            colors = listOf(
                                BgPrimary.copy(alpha = 0.96f),
                                BgPrimary.copy(alpha = 0.78f),
                                Color.Transparent,
                            )
                        )
                    )
            )
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(
                                Color.Transparent,
                                BgPrimary.copy(alpha = 0.85f),
                            )
                        )
                    )
            )

            Column(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .fillMaxWidth(if (isCompact) 1f else 0.68f)
                    .padding(if (isCompact) 16.dp else 24.dp),
                verticalArrangement = Arrangement.spacedBy(if (isCompact) 5.dp else 6.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    val isTv = item.type == "tvshow"
                    Box(
                        modifier = Modifier
                            .background(
                                color = if (isTv) AccentIndigo else AccentAmber,
                                shape = RoundedCornerShape(6.dp)
                            )
                            .padding(horizontal = 8.dp, vertical = 3.dp)
                    ) {
                        Text(
                            text = if (isTv) "SERIE TV" else "FILM",
                            color = if (isTv) Color.White else BgPrimary,
                            fontSize = 10.sp,
                            fontWeight = FontWeight.ExtraBold
                        )
                    }

                    item.year?.let {
                        Text(text = it.toString(), color = TextSecondary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    }

                    item.rating?.let { r ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(
                                imageVector = Icons.Default.Star,
                                contentDescription = null,
                                tint = AccentAmber,
                                modifier = Modifier.size(14.dp)
                            )
                            Spacer(Modifier.width(3.dp))
                            Text(
                                text = String.format("%.1f", r),
                                color = AccentAmber,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }

                    if (item.genres.isNotEmpty()) {
                        Text(
                            text = item.genres.take(3).joinToString(" • "),
                            color = TextMuted,
                            fontSize = 12.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                Text(
                    text = item.title,
                    color = TextPrimary,
                    fontSize = if (isCompact) 20.sp else 28.sp,
                    fontWeight = FontWeight.ExtraBold,
                    maxLines = if (isCompact) 2 else 1,
                    overflow = TextOverflow.Ellipsis
                )

                if (item.overview.isNotBlank()) {
                    Text(
                        text = item.overview,
                        color = TextSecondary,
                        fontSize = if (isCompact) 12.sp else 13.sp,
                        lineHeight = if (isCompact) 16.sp else 18.sp,
                        maxLines = if (isCompact) 2 else 3,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
    }
}
