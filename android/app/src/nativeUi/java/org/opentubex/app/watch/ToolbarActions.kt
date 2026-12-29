package org.opentubex.app.watch

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.lineWidth
import org.opentubex.app.items.EffectSheets
import org.opentubex.app.items.registryName
import org.opentubex.app.items.sheets.showSaveToPlaylist
import org.opentubex.app.items.sheets.showShareMenu
import org.opentubex.app.items.showSheet
import org.opentubex.app.model.ShareInput
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.overlays.promptInset

/** Runs an action of the toolbar, of which some open a menu or sheet of the app. */
internal fun runTool(ui: WatchUi, video: Video, state: WatchState, id: String) {
    when (id) {
        "addToPlaylist" -> video.addToPlaylist?.let { if (ui.usesSheets) ui.open(WatchPanel.Save) else showSaveToPlaylist(it) }
        "share" -> shareVideo(ui, state)
        "download" -> openDownloadMenu(ui)
        // The player owns the devices, see Areas.kt.
        "cast" -> EffectSheets.show("cast", buildJsonObject { put("tabId", ui.tabId) }, ui.navigator)
        "channelSettings" -> showChannelSettings(state.channelSettings, { ui.run("watch.saveChannelSetting") { put("type", it) } }, { ui.run("watch.forgetChannelSetting") { put("type", it) } })
        "formats" -> showFormats(ui)
        else -> ui.action(id)
    }
}

internal fun shareVideo(ui: WatchUi, state: WatchState) {
    val page = WatchSessions.handle(ui.tabId)?.model?.page
    if (page?.isExternal == true) return showShareMenu(ShareInput(externalUrl = page.externalUrl), if (ui.video?.isLive == true) null else ({ ui.position }))
    val query = Route(state.route).query
    // Others cannot open the playlists of this device.
    val playlistId = query["playlistId"].orEmpty().takeIf { query["playlistType"] != "user" }.orEmpty()
    showShareMenu(ShareInput(id = state.videoId, playlistId = playlistId), position = { ui.position })
}

@Serializable
private data class DownloadEntry(val index: Int, val separator: Boolean = false, val label: String = "", val icon: String? = null, val checked: Boolean = false)

/** The saved templates and the entry that opens the dialog with all choices. */
private fun openDownloadMenu(ui: WatchUi) {
    Core.scope.launch(Dispatchers.Main) {
        val entries = ui.ask<List<DownloadEntry>>("watch.downloadMenu") ?: return@launch
        val run = { entry: DownloadEntry -> ui.run("watch.runDownloadMenu") { put("index", entry.index) } }
        val choices = entries.filterNot(DownloadEntry::separator)
        if (choices.size == 1) return@launch run(choices.single())
        ShellOverlays.menu(t("Downloads.Download"), choices.map { entry ->
            MenuEntry(entry.label, entry.icon, startsGroup = entries.getOrNull(entries.indexOf(entry) - 1)?.separator == true, checked = if (entry.checked) true else null, onSelect = { run(entry) })
        })
    }
}

/** Saves how a video plays now for its channel, or forgets that. */
internal fun showChannelSettings(settings: List<ChannelSetting>, onSave: (type: String) -> Unit, onForget: (type: String) -> Unit) {
    val saved = settings.filter { it.forgetLabel != null }
    ShellOverlays.menu(
        t("Video.Save Channel Setting"),
        settings.map { MenuEntry(it.label, it.icon?.let(::registryName), enabled = it.enabled) { onSave(it.type) } } +
            saved.mapIndexed { index, setting -> MenuEntry(setting.forgetLabel.orEmpty(), "trash", startsGroup = index == 0) { onForget(setting.type) } },
    )
}

private class FormatOption(val icon: String, val title: String, val description: String, val isAvailable: Boolean, val isActive: Boolean, val run: () -> Unit)

/** Shows where the streams come from, and changes that for this video. */
private fun showFormats(ui: WatchUi) = showSheet(t("Change Format.Change Media Formats"), prompt = PromptPlace(472.dp, shrinksTitle = false)) { close ->
    val state = ui.state ?: return@showSheet
    val formats = state.formats
    Column(Modifier.padding(start = promptInset, top = 8.dp, end = promptInset), Arrangement.spacedBy(16.dp)) {
        val label = Otx.type.caption.copy(letterSpacing = 0.48.sp)
        Row(
            Modifier.fillMaxWidth().background(Otx.colors.pressed, Otx.shapes.large).padding(horizontal = 14.dp, vertical = 12.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            Text(t("Change Format.Stream Source").uppercase(), Modifier.weight(1f), Otx.colors.textTertiary, style = label)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (formats.playsLocalFile) SourceBadge(t("Downloads.Local File"), "file-video")
                else {
                    SourceBadge(engineName(formats), "circle-play")
                    // The protocol is only known once the chosen engine plays.
                    if (formats.engine == formats.playingEngine) SourceBadge(protocolName(formats.streamType))
                }
            }
        }
        if (!state.offline && formats.canChangeEngine && !formats.playsLocalFile) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(t("Change Format.Stream Extraction Method"), color = Otx.colors.textTertiary, style = Otx.type.caption.copy(fontWeight = FontWeight.Medium, letterSpacing = 0.4.sp))
                EngineChoice(formats.engine) { ui.run("watch.setEngine") { put("engine", it) }; close() }
            }
        }
        Column(Modifier.selectableGroup(), Arrangement.spacedBy(2.dp)) {
            val options = formatOptions(ui, state)
            options.forEachIndexed { index, option -> FormatRow(option, index == 0, index == options.lastIndex) { option.run(); close() } }
        }
    }
}

private fun engineName(formats: Formats): String = when {
    formats.engine != "yt-dlp" -> t("Settings.General Settings.Stream Extraction Method.Built-in")
    // The version proves that the streams really came from yt-dlp.
    formats.playingEngine == "yt-dlp" && formats.engineVersion != null -> "yt-dlp ${formats.engineVersion}"
    else -> "yt-dlp"
}

private fun protocolName(type: String?): String = when (type) {
    "sabr", "hls", "dash" -> type.uppercase()
    else -> t("Change Format.Protocols.Progressive")
}

private fun formatOptions(ui: WatchUi, state: WatchState): List<FormatOption> = buildList {
    val formats = state.formats
    val unavailable = t("Change Format.Not Available For This Video")
    for (file in formats.downloads) {
        val isAudio = file.mode == "audio"
        add(
            FormatOption(
                if (isAudio) "volume-high" else "file-video", t(if (isAudio) "Change Format.Local Audio File" else "Change Format.Local Video File"),
                t("Change Format.Descriptions.Local File"), true, formats.playsLocalFile && file.active,
            ) { ui.run("watch.useDownload") { put("downloadId", file.id) } },
        )
    }
    if (state.offline) return@buildList
    if (formats.playsLocalFile) {
        add(FormatOption("circle-play", t("Change Format.Online Video"), t("Change Format.Descriptions.Online Video"), true, false) { ui.run("watch.useOnline") })
        return@buildList
    }
    fun online(id: String, icon: String, title: String, description: String, isAvailable: Boolean) =
        add(FormatOption(icon, t(title), if (isAvailable) t(description) else unavailable, isAvailable, formats.active == id) { ui.run("watch.setFormat") { put("format", id) } })
    online("dash", "photo-film", "Change Format.Use Dash Formats", "Change Format.Descriptions.Dash", formats.dash)
    online("legacy", "file-video", "Change Format.Use Legacy Formats", "Change Format.Descriptions.Legacy", formats.legacy)
    online("audio", "volume-high", "Change Format.Use Audio Formats", "Change Format.Descriptions.Audio", formats.audio)
}

/** Two halves that share an outline, with the chosen one filled. */
@Composable
private fun EngineChoice(engine: String, onChoose: (String) -> Unit) {
    val colors = Otx.colors
    val corner = 20.dp * Otx.shapes.roundness
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).clip(Otx.shapes.largeIncreased).border(lineWidth(1.dp), colors.border, Otx.shapes.largeIncreased).selectableGroup()) {
        for ((index, id) in listOf("built-in", "yt-dlp").withIndex()) {
            val isChosen = engine == id
            val color = if (isChosen) colors.onSelected else colors.text
            if (index > 0) Spacer(Modifier.width(lineWidth(1.dp)).fillMaxHeight().background(colors.border))
            Row(
                Modifier.weight(1f).background(if (isChosen) colors.selected else Color.Transparent).rowButton({ onChoose(id) }, if (index == 0) RoundedCornerShape(topStart = corner, bottomStart = corner) else RoundedCornerShape(topEnd = corner, bottomEnd = corner)).semantics { selected = isChosen }.heightIn(min = 50.dp).padding(horizontal = 12.dp, vertical = 8.dp),
                Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically,
            ) {
                if (isChosen) FtIcon("check", null, Modifier.size(21.6.dp), color)
                Text(t("Settings.General Settings.Stream Extraction Method.${if (id == "yt-dlp") id else "Built-in"}"), color = color, style = Otx.type.label.copy(letterSpacing = 0.1.sp))
            }
        }
    }
}

@Composable
private fun SourceBadge(text: String, icon: String? = null) {
    // The one of the engine stands out, as it can be changed below.
    val color = if (icon != null) Otx.colors.onAccent else Otx.colors.textSecondary
    Row(
        Modifier.background(if (icon != null) Otx.colors.accent else Otx.colors.card, CircleShape).padding(horizontal = 10.dp, vertical = 4.dp),
        Arrangement.spacedBy(5.dp),
        Alignment.CenterVertically,
    ) {
        if (icon != null) FtIcon(icon, null, Modifier.size(14.4.dp), color)
        Text(text, color = color, maxLines = 1, style = Otx.type.caption.copy(fontWeight = FontWeight.SemiBold))
    }
}

@Composable
private fun FormatRow(option: FormatOption, isFirst: Boolean, isLast: Boolean, onClick: () -> Unit) = Row(
    Modifier
        .segment(isFirst, isLast, option.isActive)
        .then(if (option.isAvailable) Modifier.rowButton(onClick, shape = segmentShape(isFirst, isLast)) else Modifier)
        .alpha(if (option.isAvailable) 1f else 0.5f)
        .padding(horizontal = 14.dp, vertical = 12.dp),
    Arrangement.spacedBy(12.dp),
    Alignment.CenterVertically,
) {
    Box(Modifier.width(22.5.dp), Alignment.Center) { FtIcon(option.icon, null, Modifier.size(21.6.dp), if (option.isAvailable) Otx.colors.accent else Otx.colors.textTertiary) }
    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
        Text(option.title, style = Otx.type.plain.copy(fontWeight = FontWeight.SemiBold))
        Text(option.description, color = Otx.colors.textTertiary, style = Otx.type.plainSmall.copy(fontSize = 13.sp, lineHeight = 17.sp))
    }
    if (option.isActive) FtIcon("check", null, Modifier.size(19.2.dp), Otx.colors.accent)
}
