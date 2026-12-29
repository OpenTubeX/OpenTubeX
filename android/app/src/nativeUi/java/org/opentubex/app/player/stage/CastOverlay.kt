package org.opentubex.app.player.stage

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtListRow
import org.opentubex.app.design.FtSlider
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ShownEffect
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.design.tabular
import org.opentubex.app.items.showSheet
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.controls.OnVideo
import org.opentubex.app.player.controls.PlayerButton
import org.opentubex.app.player.controls.PlayerSurface
import org.opentubex.app.player.controls.formatTime
import org.opentubex.app.player.engine.cast.CastCaption
import org.opentubex.app.player.engine.cast.CastController
import org.opentubex.app.player.engine.cast.CastProtocol
import org.opentubex.app.player.engine.cast.CastRequest
import org.opentubex.app.player.engine.cast.CastState
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.overlays.Poster
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.tabs.TabStore

/** Their names are the same in every language. */
private val PROTOCOL_NAMES = mapOf(CastProtocol.GOOGLE_CAST to "Google Cast", CastProtocol.FCAST to "FCast", CastProtocol.DLNA to "DLNA")

/** Another device plays the video, which this one only controls. */
@Composable
internal fun CastOverlay(model: PlayerModel, modifier: Modifier = Modifier) {
    val cast = CastController.get(LocalContext.current)
    val state by cast.state.collectAsState()
    val error by cast.error.collectAsState()
    LaunchedEffect(error) {
        error?.let {
            ShellOverlays.toast(Toast(it, "circle-exclamation", isImportant = true))
            cast.dismissError()
        }
    }
    val session = state.session
    val stage = state.stage
    if (session == null && stage == null) return
    val name = session?.deviceName ?: state.starting?.name.orEmpty()
    val text = when {
        stage == CastState.Stage.PREPARING -> t("Video.Player.Google Cast.Preparing Video")
        stage == CastState.Stage.CONNECTING -> t("Video.Player.Google Cast.Connecting", "device" to name)
        stage == CastState.Stage.LAUNCHING -> t("Video.Player.Google Cast.Starting Receiver")
        stage == CastState.Stage.LOADING -> t("Video.Player.Google Cast.Loading Video")
        session?.status?.buffering == true -> t("Video.Player.Google Cast.Buffering", "device" to name)
        else -> t("Video.Player.Google Cast.Connected", "device" to name)
    }
    Box(modifier.clickable(remember { MutableInteractionSource() }, null) { if (session != null) showCastMenu(model.handle) }) {
        Poster(model, Modifier.fillMaxSize())
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.6f)))
        Column(Modifier.align(Alignment.Center).padding(16.dp).semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
            FtIcon("cast", null, Modifier.size(40.dp), OnVideo)
            Text(text, color = OnVideo, style = Otx.type.rowTitle, textAlign = TextAlign.Center)
            val status = session?.status
            if (status != null) Text(rememberCastPosition(cast).let { "${formatTime(it)} / ${formatTime(status.duration)}" }, color = OnVideo.copy(alpha = 0.8f), style = Otx.type.supporting.tabular())
            // Side by side, as the picture is low on phones
            if (session != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (status != null) PlayerButton(
                    if (status.paused) "play" else "pause", t(if (status.paused) "Video.Player.Controls.Play" else "Video.Player.Controls.Pause"), { cast.setPaused(!status.paused) },
                    size = 56.dp, shape = 56.dp, iconSize = 32.dp, fill = Color.White.copy(alpha = 0.14f),
                )
                val stop = t(if (status == null) "Video.Player.DLNA.Stop" else "Video.Player.Google Cast.Return")
                PlayerSurface(stop, { cast.stop() }) {
                    Text(stop, Modifier.background(Color.White.copy(alpha = 0.16f), Otx.shapes.full).padding(horizontal = 16.dp, vertical = 10.dp), OnVideo, style = Otx.type.label)
                }
            }
        }
    }
}

@Composable
private fun rememberCastPosition(cast: CastController): Double {
    var position by remember { mutableDoubleStateOf(cast.position) }
    ShownEffect(cast) {
        while (true) {
            position = cast.position
            delay(500)
        }
    }
    return position
}

/** The devices to play the video on, or the remote control of the one that does. The toolbar of the page opens it. */
fun showCastMenu(handle: WatchHandle) {
    showSheet(null) { close ->
        val cast = CastController.get(LocalContext.current)
        val state by cast.state.collectAsState()
        // The remote control goes with its session, instead of looking for devices while the sheet closes.
        var remote by remember { mutableStateOf(state.session) }
        state.session?.let { remote = it }
        LaunchedEffect(state.session == null) { if (state.session == null && remote != null) close() }
        val session = remote
        Column(Modifier.weight(1f, fill = false).fillMaxWidth().scrollsWithBar().padding(horizontal = 16.dp).padding(bottom = 16.dp), Arrangement.spacedBy(8.dp)) {
            if (session == null) Devices(handle, cast, state, close) else Remote(cast, state, session, close)
        }
    }
}

@Composable
private fun Devices(handle: WatchHandle, cast: CastController, state: CastState, close: () -> Unit) {
    val protocols = Settings.get("castProtocols", emptyList<CastProtocol>())
    LaunchedEffect(Unit) { cast.discover(protocols) }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(t("Video.Player.Cast"), Modifier.weight(1f), Otx.colors.text, style = Otx.type.sheetTitle)
        FtIconButton("arrows-rotate", t("Theme Discovery.Refresh"), { if (!state.isDiscovering) cast.discover(protocols) }, spins = state.isDiscovering)
    }
    for (device in state.devices) FtListRow(
        device.name, supporting = PROTOCOL_NAMES[device.protocol].takeIf { protocols.size > 1 }, leading = { FtIcon("cast", null) },
        onClick = {
            close()
            val model = handle.model
            val captions = model.media.captions
            cast.start(device, CastRequest(
                model.page.videoId.takeIf { handle.area == "watch" }, model.page.title, captions.map { CastCaption(it.url, it.label, it.language, it.mimeType) }, model.captions.selected?.track?.url,
                TabStore.session?.tab(handle.tabId)?.isIncognito == true,
            ))
        },
    )
    if (state.devices.isEmpty()) Text(
        t(if (state.isDiscovering) "Theme Discovery.Loading" else if (protocols == listOf(CastProtocol.DLNA)) "Video.Player.DLNA.No Devices" else "Video.Player.Google Cast.No Devices"),
        Modifier.fillMaxWidth().padding(16.dp).semantics { liveRegion = LiveRegionMode.Polite }, Otx.colors.textSecondary, style = Otx.type.supporting, textAlign = TextAlign.Center,
    )
}

@Composable
private fun Remote(cast: CastController, state: CastState, session: CastState.Session, close: () -> Unit) {
    val status = session.status
    Text(session.deviceName, color = Otx.colors.text, style = Otx.type.sheetTitle, maxLines = 1, overflow = TextOverflow.Ellipsis)
    Text(PROTOCOL_NAMES[session.device.protocol].orEmpty(), color = Otx.colors.textSecondary, style = Otx.type.supporting)
    if (status != null) {
        // The position goes on during a drag, and until the device has moved.
        var picked by remember { mutableStateOf<Float?>(null) }
        LaunchedEffect(state.isBusy) { if (!state.isBusy) picked = null }
        if (!session.isLive && status.duration > 0) FtSlider(
            t("Video.Player.Google Cast.Position"), picked ?: rememberCastPosition(cast).toFloat().coerceIn(0f, status.duration.toFloat()), { cast.seekTo(it.toDouble()) }, 0f..status.duration.toFloat(), 1f,
            onPreview = { picked = it },
            format = { "${formatTime(it.toDouble())} / ${formatTime(status.duration)}" }, enabled = !state.isBusy,
        )
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
            if (!session.isLive) FtIconButton("rewind-10", t("Video.Player.Google Cast.Rewind"), { cast.seekBy(-10.0) }, size = 48.dp, enabled = !state.isBusy)
            FtIconButton(if (status.paused) "play" else "pause", t(if (status.paused) "Video.Player.Controls.Play" else "Video.Player.Controls.Pause"), { cast.setPaused(!status.paused) }, variant = IconButtonVariant.Primary, size = 56.dp)
            if (!session.isLive) FtIconButton("forward-10", t("Video.Player.Google Cast.Forward"), { cast.seekBy(10.0) }, size = 48.dp, enabled = !state.isBusy)
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            FtIconButton(if (status.muted) "volume-xmark" else "volume-high", t(if (status.muted) "Video.Player.Controls.Unmute" else "Video.Player.Controls.Mute"), { cast.setMuted(!status.muted) }, selected = status.muted)
            FtSlider(t("Settings.Channel Settings.Volume"), status.volume.toFloat(), { cast.setVolume(it.toDouble()) }, 0f..1f, 0.05f, Modifier.weight(1f), format = { "${(it * 100).toInt()}%" }, showsLabel = false)
        }
        if (session.captions.isNotEmpty()) {
            FtListRow(t("Video.Player.Google Cast.Subtitles Off"), leading = { if (status.activeTrackIds.isEmpty()) FtIcon("check", null) }, onClick = { cast.showCaption(null) })
            session.captions.forEachIndexed { index, caption ->
                FtListRow(caption.label, leading = { if (index + 1 in status.activeTrackIds) FtIcon("check", null) }, onClick = { cast.showCaption(index) })
            }
        }
    }
    FtButton(t(if (status == null) "Video.Player.DLNA.Stop" else "Video.Player.Google Cast.Return"), { cast.stop(); close() }, Modifier.fillMaxWidth(), icon = "stop", variant = ButtonVariant.Tonal)
}
