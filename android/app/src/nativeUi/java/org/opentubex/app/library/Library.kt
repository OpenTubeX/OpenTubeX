package org.opentubex.app.library

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import org.opentubex.app.items.EffectSheets
import org.opentubex.app.items.HostedSheet
import org.opentubex.app.shell.HostedOverlays
import org.opentubex.app.shell.pages.PageRegistry

/** Registers the pages of the library, and the sheets that the core asks for. Runs once per process. */
internal fun startLibrary() {
    PageRegistry.register("/history") { HistoryScreen(it) }
    PageRegistry.register("/userplaylists") { PlaylistsScreen(it) }
    PageRegistry.register("/playlist/:id") { PlaylistScreen(it) }
    PageRegistry.register("/subscribedchannels") { ChannelsScreen(it) }
    PageRegistry.register("/stats") { StatsScreen(it) }
    PageRegistry.register("/notes") { NotesScreen(it) }

    HostedOverlays.register("openFile") { close -> HostedSheet { showOpenFile(close) } }

    EffectSheets.register("editPlaylist") { input, _, onClosed ->
        openPlaylistEditor(input.text("page"))
        onClosed()
    }
    EffectSheets.register("exportPlaylist") { input, _, onClosed -> showPlaylistExport(input.text("page"), onClosed) }
    EffectSheets.register("download") { input, _, onClosed -> showDownloadPrompt(input, onClosed) }
    EffectSheets.register("downloadDetails") { input, _, onClosed -> showDownloadDetails(input.text("id").toLong(), onClosed) }
    EffectSheets.register("downloadLog") { input, _, onClosed -> showDownloadLog(input.text("id").toLong(), onClosed) }
    EffectSheets.register("confirmPreload") { input, _, onClosed -> askToPreload(input.text("page"), onClosed) }
}

private fun JsonElement.text(name: String): String = (this as? JsonObject)?.get(name)?.jsonPrimitive?.contentOrNull.orEmpty()
