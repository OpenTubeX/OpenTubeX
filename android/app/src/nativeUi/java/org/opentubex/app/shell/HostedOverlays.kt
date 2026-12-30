package org.opentubex.app.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import org.opentubex.app.core.Core
import org.opentubex.app.shell.search.SearchState
import org.opentubex.app.shell.tabs.TabStore

/**
 * Prompts of other areas that shared code opens by name: `addToPlaylist`,
 * `createPlaylist`, `openFile` and `searchFilters`. Each area registers the composable that
 * draws its prompt, which calls the given function once it has closed.
 */
object HostedOverlays {
    private val registered = mutableStateMapOf<String, @Composable (close: () -> Unit) -> Unit>()
    /** The open ones, in the order they opened. */
    val open = mutableStateListOf<String>()

    fun register(name: String, content: @Composable (close: () -> Unit) -> Unit) {
        registered[name] = content
    }

    fun content(name: String) = registered[name]

    internal fun show(name: String, isOpen: Boolean) {
        if (!isOpen) hide(name)
        else if (name !in open) open += name
    }

    fun close(name: String) {
        if (hide(name)) Core.launch("shell.closeOverlay", NameInput(name))
    }

    private fun hide(name: String): Boolean {
        if (!open.remove(name)) return false
        // Results that show follow the changed filters.
        if (name == "searchFilters") TabStore.active?.let(SearchState::rerun)
        return true
    }
}
