package org.opentubex.app.player.stage

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import org.opentubex.app.player.WatchHandle

/**
 * The panels of a page that also show beside a fullscreen video. Each area
 * registers the content of its panels at startup, by the names of the page:
 * `metadata`, `transcript`, `sponsorBlock`, `liveChat`, `comments`, `playlist`,
 * `queue`, `recommendations` and `chapters`.
 */
object PlayerPanels {
    class Panel(
        val title: @Composable (WatchHandle) -> String,
        /** Buttons in the header, before the one that closes the panel. */
        val actions: @Composable (WatchHandle) -> Unit = {},
        /** Fills the panel and scrolls by itself. */
        val content: @Composable (handle: WatchHandle, close: () -> Unit) -> Unit,
    )

    private val registered = mutableStateMapOf<String, Panel>()

    fun register(id: String, panel: Panel) {
        registered[id] = panel
    }

    operator fun get(id: String): Panel? = registered[id]

    /** What a Short that fills the window tells about itself. */
    var aboutShort: @Composable (WatchHandle, Modifier) -> Unit = { _, _ -> }
}

/** The place in the frame of a dock where its panel puts a header with buttons of its own. */
@Stable
class DockHeader(val isSheet: Boolean) {
    var content: (@Composable () -> Unit)? by mutableStateOf(null)
}

val LocalDockHeader = staticCompositionLocalOf<DockHeader?> { null }

/** The panels that are open in fullscreen. They stay open for the next video and the next time. */
@Stable
class Docks {
    /** In the order in which they show. */
    val open = mutableStateListOf<String>()
    /** How the panels share the height, 1 unless the viewer moved a divider. */
    val weights = mutableStateMapOf<String, Float>()
    /** Those of which only the header shows. */
    var collapsed: Set<String> by mutableStateOf(emptySet())
        private set
    /** The places of all panels, which moving one changes. */
    private val order = ORDER.toMutableList()

    fun isOpen(id: String) = id in open

    /** @param isPortrait where only one panel has room */
    fun toggle(id: String, isPortrait: Boolean) {
        if (id in open) open.remove(id) else add(id, isPortrait)
    }

    fun set(id: String, isOpen: Boolean) {
        val name = if (id == "chat") "liveChat" else id
        if (isOpen) add(name, isPortrait = false) else open.remove(name)
    }

    private fun add(id: String, isPortrait: Boolean) {
        if (PlayerPanels[id] == null || id in open) return
        if (isPortrait) open.clear()
        val index = open.indexOfFirst { order.indexOf(it) > order.indexOf(id) }
        if (index < 0) open.add(id) else open.add(index, id)
    }

    /** Puts a panel right before or after another one. */
    fun move(id: String, isAfter: Boolean, other: String) {
        for (list in listOf(open, order)) {
            list.remove(id)
            list.add(list.indexOf(other) + if (isAfter) 1 else 0, id)
        }
    }

    /** Collapses a panel to its header, unless no other one could take its height, or expands it again. */
    fun toggleCollapsed(id: String) {
        collapsed = if (id in collapsed) collapsed - id else if (open.any { it != id && it !in collapsed }) collapsed + id else return
    }

    companion object {
        val ORDER = listOf("metadata", "transcript", "sponsorBlock", "liveChat", "comments", "queue", "playlist", "recommendations", "chapters")
    }
}
