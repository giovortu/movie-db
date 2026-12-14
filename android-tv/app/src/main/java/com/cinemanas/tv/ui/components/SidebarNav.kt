package com.cinemanas.tv.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Tv
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cinemanas.tv.ui.theme.AccentAmber
import com.cinemanas.tv.ui.theme.BgPrimary
import com.cinemanas.tv.ui.theme.BorderSubtle
import com.cinemanas.tv.ui.theme.SurfaceCard
import com.cinemanas.tv.ui.theme.SurfaceElevated
import com.cinemanas.tv.ui.theme.TextMuted
import com.cinemanas.tv.ui.theme.TextPrimary

enum class NavTab(val label: String, val shortLabel: String, val icon: ImageVector) {
    HOME("Home", "Home", Icons.Default.Home),
    MOVIES("Film", "Film", Icons.Default.Movie),
    SERIES("Serie TV", "Serie", Icons.Default.Tv),
    SEARCH("Cerca", "Cerca", Icons.Default.Search),
    SETTINGS("Impostazioni", "Opzioni", Icons.Default.Settings),
}

@Composable
fun SidebarNav(
    activeTab: NavTab,
    onSelectTab: (NavTab) -> Unit,
    isTvDevice: Boolean = true,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .width(196.dp)
            .fillMaxHeight()
            .background(SurfaceCard)
            .padding(horizontal = 14.dp, vertical = 22.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        // Brand Header
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 8.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(34.dp)
                    .background(AccentAmber, RoundedCornerShape(8.dp)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Default.Movie,
                    contentDescription = null,
                    tint = BgPrimary,
                    modifier = Modifier.size(20.dp)
                )
            }
            Spacer(Modifier.width(10.dp))
            Column {
                Text(
                    text = "CinemaNAS",
                    color = TextPrimary,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.ExtraBold
                )
                Text(
                    text = if (isTvDevice) "Google TV" else "Mobile",
                    color = AccentAmber,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }

        Spacer(Modifier.height(12.dp))

        NavTab.entries.forEach { tab ->
            val selected = tab == activeTab
            var isFocused by remember { mutableStateOf(false) }

            Surface(
                onClick = { onSelectTab(tab) },
                shape = RoundedCornerShape(10.dp),
                color = when {
                    isFocused -> AccentAmber
                    selected -> SurfaceElevated
                    else -> Color.Transparent
                },
                border = if (selected && !isFocused) {
                    BorderStroke(1.dp, AccentAmber.copy(alpha = 0.5f))
                } else null,
                modifier = Modifier
                    .fillMaxWidth()
                    .onFocusChanged { isFocused = it.isFocused }
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = tab.icon,
                        contentDescription = tab.label,
                        tint = when {
                            isFocused -> BgPrimary
                            selected -> AccentAmber
                            else -> TextMuted
                        },
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(Modifier.width(12.dp))
                    Text(
                        text = tab.label,
                        color = when {
                            isFocused -> BgPrimary
                            selected -> TextPrimary
                            else -> TextMuted
                        },
                        fontSize = 14.sp,
                        fontWeight = if (selected || isFocused) FontWeight.Bold else FontWeight.Medium
                    )
                }
            }
        }
    }
}

@Composable
fun MobileBottomNavBar(
    activeTab: NavTab,
    onSelectTab: (NavTab) -> Unit,
) {
    Column(modifier = Modifier.background(SurfaceCard)) {
        HorizontalDivider(color = BorderSubtle.copy(alpha = 0.6f), thickness = 1.dp)
        NavigationBar(
            containerColor = SurfaceCard,
            contentColor = TextPrimary,
            tonalElevation = 0.dp,
            modifier = Modifier.navigationBarsPadding(),
        ) {
            NavTab.entries.forEach { tab ->
                val selected = tab == activeTab
                NavigationBarItem(
                    selected = selected,
                    onClick = { onSelectTab(tab) },
                    icon = {
                        Icon(
                            imageVector = tab.icon,
                            contentDescription = tab.label,
                            modifier = Modifier.size(22.dp)
                        )
                    },
                    label = {
                        Text(
                            text = tab.shortLabel,
                            fontSize = 11.sp,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    },
                    colors = NavigationBarItemDefaults.colors(
                        selectedIconColor = BgPrimary,
                        selectedTextColor = AccentAmber,
                        indicatorColor = AccentAmber,
                        unselectedIconColor = TextMuted,
                        unselectedTextColor = TextMuted,
                    ),
                )
            }
        }
    }
}
