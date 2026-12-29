package org.opentubex.app.library

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonSize
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.items.act
import org.opentubex.app.items.showSheet
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.overlays.promptButtonGap
import org.opentubex.app.shell.overlays.promptInset

@Serializable
private data class ExportInput(val page: String, val format: String)

@Serializable
private data class PreloadInput(val page: String, val neverAskAgain: Boolean = false)

private class ExportFormat(val id: String, val icon: String, val label: String, val extension: String)

private val FORMATS = listOf(
    ExportFormat("database", "database", "Settings.Data Settings.Export OpenTubeX", ".db"),
    ExportFormat("youtube", "fab:youtube", "Settings.Data Settings.Export YouTube", ".csv"),
    ExportFormat("urls", "link", "User Playlists.Export list of URLs", ".txt"),
)

/** Offers the kinds of files that a playlist can be saved as. The core then opens the system's picker. */
internal fun showPlaylistExport(corePage: String, onClosed: () -> Unit) = showSheet(t("Settings.Data Settings.Select Export Type"), onClosed, PromptPlace(360.dp, fillsPhones = false)) { close ->
    Column(Modifier.weight(1f, fill = false).scrollsWithBar().padding(start = promptInset, top = 12.dp, end = promptInset), Arrangement.spacedBy(8.dp)) {
        for (format in FORMATS) FtButton("${t(format.label)} (${format.extension})", {
            close()
            act("playlist.export", ExportInput(corePage, format.id))
        }, Modifier.fillMaxWidth(), format.icon, size = ButtonSize.Medium)
    }
    FtButton(t("Close"), close, Modifier.fillMaxWidth().padding(start = promptInset, top = promptButtonGap, end = promptInset), "xmark", ButtonVariant.Outlined, size = ButtonSize.Medium)
}

/** Asks before many videos are requested at once, which YouTube can take for an attack. */
internal fun askToPreload(corePage: String, onClosed: () -> Unit) {
    fun preload(neverAskAgain: Boolean) {
        onClosed()
        act("playlist.preload", PreloadInput(corePage, neverAskAgain))
    }
    ShellOverlays.prompt(
        t("Playlist.Preload Playlist Warning Title"), t("Playlist.Preload Playlist Warning"),
        listOf(
            PromptButton(t("Yes"), "forward", primary = true) { preload(false) },
            PromptButton(t("No"), "xmark", onSelect = onClosed),
            PromptButton(t("Confirmations.Never Ask Again"), "eye-slash") { preload(true) },
        ),
        onDismiss = onClosed,
    )
}
