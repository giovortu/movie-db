package com.cinemanas.tv.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.PlayCircle
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Save
import androidx.compose.material.icons.filled.Wifi
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cinemanas.tv.data.ApiClient
import com.cinemanas.tv.data.AppSettings
import com.cinemanas.tv.data.PlayerMode
import com.cinemanas.tv.data.SettingsRepository
import com.cinemanas.tv.player.ExternalPlayerLauncher
import com.cinemanas.tv.ui.theme.AccentAmber
import com.cinemanas.tv.ui.theme.AccentEmerald
import com.cinemanas.tv.ui.theme.AccentIndigo
import com.cinemanas.tv.ui.theme.AccentRose
import com.cinemanas.tv.ui.theme.BgPrimary
import com.cinemanas.tv.ui.theme.BorderSubtle
import com.cinemanas.tv.ui.theme.SurfaceCard
import com.cinemanas.tv.ui.theme.SurfaceElevated
import com.cinemanas.tv.ui.theme.TextMuted
import com.cinemanas.tv.ui.theme.TextPrimary
import com.cinemanas.tv.ui.theme.TextSecondary
import kotlinx.coroutines.launch

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SettingsScreen(
    settings: AppSettings,
    apiClient: ApiClient,
    isCompact: Boolean = false,
    isTvDevice: Boolean = true,
    onSaveServerUrl: suspend (String) -> String,
    onSelectPlayerMode: suspend (PlayerMode) -> Unit,
    onCatalogMutated: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var urlInput by remember(settings.serverUrl) { mutableStateOf(settings.serverUrl) }
    var connectionFeedback by remember { mutableStateOf<Pair<Boolean, String>?>(null) }
    var actionFeedback by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    val vlcInstalled = remember(context) {
        ExternalPlayerLauncher.isPackageInstalled(context, PlayerMode.VLC.packageName)
    }
    val novaInstalled = remember(context) {
        ExternalPlayerLauncher.isPackageInstalled(context, PlayerMode.NOVA.packageName)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(
                horizontal = if (isCompact) 14.dp else 28.dp,
                vertical = if (isCompact) 14.dp else 22.dp,
            ),
        verticalArrangement = Arrangement.spacedBy(if (isCompact) 16.dp else 22.dp)
    ) {
        Text(
            text = if (isTvDevice) "Impostazioni CinemaNAS TV" else "Impostazioni CinemaNAS",
            color = TextPrimary,
            fontSize = if (isCompact) 22.sp else 26.sp,
            fontWeight = FontWeight.ExtraBold
        )

        // 1. Server URL Section
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(SurfaceCard, RoundedCornerShape(14.dp))
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                text = "Server CinemaNAS (Backend API)",
                color = AccentAmber,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold
            )
            Text(
                text = "Predefinito: ${AppSettings.DEFAULT_SERVER_URL}. Puoi modificarlo se cambia l'IP o la porta.",
                color = TextMuted,
                fontSize = 13.sp
            )

            OutlinedTextField(
                value = urlInput,
                onValueChange = { urlInput = it },
                singleLine = true,
                label = { Text("Indirizzo Server (es. http://192.168.0.227:3005)") },
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = AccentAmber,
                    unfocusedBorderColor = BorderSubtle,
                    focusedTextColor = TextPrimary,
                    unfocusedTextColor = TextPrimary,
                    focusedContainerColor = BgPrimary,
                    unfocusedContainerColor = BgPrimary,
                ),
                modifier = Modifier.fillMaxWidth()
            )

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Button(
                    enabled = !busy,
                    onClick = {
                        scope.launch {
                            busy = true
                            val saved = onSaveServerUrl(urlInput)
                            urlInput = saved
                            connectionFeedback = try {
                                val st = apiClient.getStatus(saved)
                                true to "Salvato e connesso: ${st.stats.moviesCount} Film • ${st.stats.tvShowsCount} Serie TV • ${st.stats.totalEpisodesCount} Episodi"
                            } catch (e: Exception) {
                                false to "Salvato ($saved), ma connessione fallita: ${e.message}"
                            }
                            onCatalogMutated()
                            busy = false
                        }
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = AccentAmber,
                        contentColor = BgPrimary
                    )
                ) {
                    Icon(Icons.Default.Save, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("Salva e Connetti", fontWeight = FontWeight.Bold)
                }

                OutlinedButton(
                    enabled = !busy,
                    onClick = {
                        scope.launch {
                            busy = true
                            val testUrl = SettingsRepository.normalizeServerUrl(urlInput)
                            connectionFeedback = try {
                                val st = apiClient.getStatus(testUrl)
                                true to "Connesso a $testUrl: ${st.stats.moviesCount} Film • ${st.stats.tvShowsCount} Serie TV"
                            } catch (e: Exception) {
                                false to "Errore connessione a $testUrl: ${e.message}"
                            }
                            busy = false
                        }
                    }
                ) {
                    Icon(Icons.Default.Wifi, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("Test Connessione")
                }

                OutlinedButton(
                    enabled = !busy,
                    onClick = { urlInput = AppSettings.DEFAULT_SERVER_URL }
                ) {
                    Text("Ripristina default")
                }
            }

            connectionFeedback?.let { (ok, msg) ->
                Text(
                    text = msg,
                    color = if (ok) AccentEmerald else AccentRose,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium
                )
            }
        }

        // 2. Player Selection (VLC / Nova / ExoPlayer / Chooser)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(SurfaceCard, RoundedCornerShape(14.dp))
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                text = "Player Predefinito (VLC / Nova / Integrato)",
                color = AccentAmber,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold
            )
            Text(
                text = "Scegli quale player aprire quando avvii un film o un episodio. Puoi comunque usare l'altro player dalla scheda dettaglio.",
                color = TextMuted,
                fontSize = 13.sp
            )

            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                PlayerMode.entries.forEach { mode ->
                    val selected = settings.playerMode == mode
                    var isFocused by remember { mutableStateOf(false) }
                    val installBadge = when (mode) {
                        PlayerMode.VLC -> if (vlcInstalled) "Installato" else "Non rilevato"
                        PlayerMode.NOVA -> if (novaInstalled) "Installato" else "Non rilevato"
                        else -> null
                    }

                    Surface(
                        onClick = {
                            scope.launch { onSelectPlayerMode(mode) }
                        },
                        shape = RoundedCornerShape(12.dp),
                        color = when {
                            isFocused -> SurfaceElevated
                            selected -> SurfaceElevated.copy(alpha = 0.75f)
                            else -> BgPrimary
                        },
                        border = BorderStroke(
                            width = if (isFocused) 2.5.dp else if (selected) 1.5.dp else 1.dp,
                            color = when {
                                isFocused -> AccentAmber
                                selected -> AccentEmerald
                                else -> BorderSubtle
                            }
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .onFocusChanged { isFocused = it.isFocused }
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.weight(1f)
                            ) {
                                Icon(
                                    imageVector = if (selected) Icons.Default.CheckCircle else Icons.Default.PlayCircle,
                                    contentDescription = null,
                                    tint = if (selected) AccentEmerald else TextMuted
                                )
                                Spacer(Modifier.width(12.dp))
                                Column {
                                    Text(
                                        text = mode.label,
                                        color = if (isFocused) AccentAmber else TextPrimary,
                                        fontSize = 15.sp,
                                        fontWeight = FontWeight.Bold
                                    )
                                    Text(
                                        text = mode.description,
                                        color = TextSecondary,
                                        fontSize = 12.sp
                                    )
                                }
                            }

                            installBadge?.let { badge ->
                                val isOk = (mode == PlayerMode.VLC && vlcInstalled) ||
                                    (mode == PlayerMode.NOVA && novaInstalled)
                                Text(
                                    text = badge,
                                    color = if (isOk) AccentEmerald else TextMuted,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier
                                        .background(
                                            color = if (isOk) AccentEmerald.copy(alpha = 0.15f) else BorderSubtle.copy(alpha = 0.35f),
                                            shape = RoundedCornerShape(6.dp)
                                        )
                                        .padding(horizontal = 8.dp, vertical = 4.dp)
                                )
                            }
                        }
                    }
                }
            }
        }

        // 3. NAS Management Actions
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(SurfaceCard, RoundedCornerShape(14.dp))
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                text = "Gestione Libreria NAS",
                color = AccentAmber,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold
            )

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Button(
                    enabled = !busy,
                    onClick = {
                        scope.launch {
                            busy = true
                            actionFeedback = try {
                                val r = apiClient.triggerScan(settings.serverUrl)
                                onCatalogMutated()
                                r.message.ifBlank { "Scansione NAS avviata." }
                            } catch (e: Exception) {
                                "Errore scansione: ${e.message}"
                            }
                            busy = false
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = SurfaceElevated)
                ) {
                    Icon(Icons.Default.Refresh, contentDescription = null, tint = AccentAmber)
                    Spacer(Modifier.width(6.dp))
                    Text("Aggiorna NAS", color = TextPrimary)
                }

                Button(
                    enabled = !busy,
                    onClick = {
                        scope.launch {
                            busy = true
                            actionFeedback = try {
                                val r = apiClient.fixSeries(settings.serverUrl)
                                onCatalogMutated()
                                r.message.ifBlank { "Fix Series completato." }
                            } catch (e: Exception) {
                                "Errore Fix Series: ${e.message}"
                            }
                            busy = false
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = AccentIndigo)
                ) {
                    Icon(Icons.Default.Build, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("Fix Series")
                }
            }

            actionFeedback?.let { msg ->
                Text(text = msg, color = AccentEmerald, fontSize = 13.sp)
            }
        }
    }
}
