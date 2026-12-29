package org.opentubex.app.shell.search

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.Settings
import org.opentubex.app.design.SuggestionChoice
import org.opentubex.app.items.SearchTarget
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.RerunSearchInput
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.SearchInput
import org.opentubex.app.shell.SearchPreview
import org.opentubex.app.shell.TabIdInput
import org.opentubex.app.shell.find.FindInPage
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.tabs.routeDerivedTitle

/** A row of the search history or a suggestion, and what the keys do with it. */
internal class SearchOption(val target: SearchTarget, val onRemove: (() -> Unit)?, val onPick: () -> Unit) {
    val text get() = target.query
}

/** The header's search field: whether it is open, and its text for each tab. Main thread only. */
internal object SearchState {
    private val texts = mutableStateMapOf<String, TextFieldValue>()
    /** The search that last filled in a tab's text, so the user's own edits stay. */
    private val submitted = HashMap<String, String>()

    var isOpen: Boolean by mutableStateOf(false)
        private set

    /** Counts requests to focus the field, which can come while it is open. */
    var focusRequests: Int by mutableStateOf(0)
        private set

    /** Counts how often the field was closed, which takes its focus where it stays visible. */
    var closings: Int by mutableStateOf(0)
        private set

    var isFocused: Boolean by mutableStateOf(false)

    /** A remote or a gamepad went on from the field into its list. */
    var isListFocused: Boolean by mutableStateOf(false)

    /** Where the field is in the window, which its list continues. */
    var fieldBounds: Rect by mutableStateOf(Rect.Zero)

    /** How far a Back gesture has closed the open search, from 0 to 1. */
    var leaving: (() -> Float)? by mutableStateOf(null)

    /** Rows show below the field, which then joins them. */
    var isListed: Boolean by mutableStateOf(false)
    /** The text is a link, which leads to a page instead of results. */
    var isLink by mutableStateOf(false)

    /** The rows below the field, for the keys of a keyboard. */
    var options: List<SearchOption> by mutableStateOf(emptyList())
    val choice = SuggestionChoice()
    /** The row that the arrow keys chose, whose text the field shows. */
    val chosen: SearchOption? get() = if (isListed) options.getOrNull(choice.index) else null

    /** The user changed the text. A search that a page shows lists the history instead of suggestions until then. */
    var isEdited: Boolean by mutableStateOf(false)
        private set

    /** The results open next, where a remote goes on. */
    var isSubmitted = false
        private set

    fun open(selectText: Boolean = false) {
        if (Settings.get("hideSearchBar", false)) return
        PlayerSlot.exitFullscreen()
        FindInPage.close()
        TabStore.active?.let { tab -> if (selectText) texts[tab.id]?.let { texts[tab.id] = it.copy(selection = TextRange(0, it.text.length)) } }
        isOpen = true
        isEdited = false
        isSubmitted = false
        focusRequests++
    }

    fun close() {
        isOpen = false
        isEdited = false
        closings++
    }

    /** Closes it for a page that opens. */
    fun leave() {
        close()
        isSubmitted = true
    }

    fun text(tabId: String): TextFieldValue = texts[tabId] ?: TextFieldValue()

    fun setText(tabId: String, value: TextFieldValue) {
        // The field shows a chosen row with the cursor at its end. Moving it goes on from that text.
        if (value.text == chosen?.text && value.selection == TextRange(value.text.length)) return
        choice.clear()
        if (value.text != text(tabId).text) isEdited = true
        texts[tabId] = value
    }

    /** Keys that go through the rows below the field, which keeps the focus. */
    fun onKey(event: KeyEvent): Boolean {
        val rows = options
        return isFocused && isListed && choice.onKey(event, rows.size, { rows[it].onRemove != null }, { rows[it].onPick() }, { rows[it].onRemove?.invoke() })
    }

    /** Shows the search that a tab's page is for, also after going back to it. */
    fun followRoute(tabId: String, route: Route) {
        if (!route.path.startsWith("/search/")) return
        val query = routeDerivedTitle(route.path) ?: return
        if (submitted.put(tabId, route.fullPath) == route.fullPath) return
        texts[tabId] = TextFieldValue(query, TextRange(query.length))
    }

    fun forget(tabIds: Set<String>) {
        texts.keys.retainAll(tabIds)
        submitted.keys.retainAll(tabIds)
    }

    /** Goes back to the default filters, in the results that show too. */
    fun clearFilters(tab: Tab) {
        Core.scope.launch {
            try {
                Core.call<TabIdInput, JsonElement>("shell.clearSearchFilters", TabIdInput(tab.id))
                rerun(tab)
            } catch (error: CoreException) {
                // The filters stay as they are.
            }
        }
    }

    /** Searches again with the filters that changed, when the tab shows results. */
    fun rerun(tab: Tab) {
        val route = tab.route
        if (route.path.startsWith("/search/")) Core.launch("shell.rerunSearch", RerunSearchInput(tab.id, route.path, route.query))
    }

    fun submit(tabId: String, query: String, entryId: String? = null, preview: SearchPreview? = null) {
        if (query.isBlank()) return
        leave()
        Core.launch("shell.search", SearchInput(query, entryId, tabId, preview?.title, preview?.avatar))
    }
}
