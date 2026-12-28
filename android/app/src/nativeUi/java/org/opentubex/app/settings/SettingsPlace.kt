package org.opentubex.app.settings

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.serialization.Serializable

/** A page inside a category. [argument] tells pages apart that show different things, such as the theme that is edited. */
@Immutable
internal data class OpenSubpage(val id: String, val argument: String? = null)

/**
 * A place in the settings: the menu without a [category], a category's list of
 * tabs without a [tab], and otherwise the tab or the innermost of its [subpages].
 */
@Immutable
internal data class SettingsPath(val category: String? = null, val tab: String? = null, val subpages: List<OpenSubpage> = emptyList()) {
    val depth: Int get() = (if (category == null) 0 else 1) + (if (tab == null) 0 else 1) + subpages.size
}

/** Where the row of a setting is, see `locate` in src/nativeCore/api/settingsSearch.js. */
@Immutable
@Serializable
internal class SettingPlace(val category: String, val tab: String, val subpages: List<String> = emptyList(), val row: String? = null)

/** The views that share the window with the settings. */
internal enum class SettingsView(val id: String?) { Settings(null), Downloads("downloads"), Profiles("profile"), About("about"), Shortcuts("shortcuts") }

/**
 * Where the settings are. It lives as long as the process, so that the window
 * opens again where it was left. Main thread only.
 */
@Stable
internal class SettingsPlace {
    var view by mutableStateOf(SettingsView.Settings)
        private set
    private var returnsToSettings by mutableStateOf(false)
    var path by mutableStateOf(SettingsPath())
        private set
    var query by mutableStateOf("")
    var highlight: Highlight? by mutableStateOf(null)
        private set

    /** A dialog over the page, by its key in [SettingsDialogs]. */
    var dialog: OpenSubpage? by mutableStateOf(null)

    /** Set by the layout: whether a page replaces the menu, and which categories list their tabs as rows. */
    var isOnePane by mutableStateOf(true)
    var listsTabs: Set<String> by mutableStateOf(emptySet())

    /** The category that was open last, which keys go on from in the menu. */
    var lastCategory: String? = null
        private set
    private val lastTabs = HashMap<String, String>()
    private val scrolls = HashMap<SettingsPath, LazyListState>()

    /** Use it through [rememberScroll], as a page that leaves is forgotten here while it still shows. */
    fun scroll(path: SettingsPath): LazyListState = scrolls.getOrPut(path) { LazyListState() }

    /** Opens a category at the tab that it showed last. */
    fun openCategory(category: SettingsTree.Category, hiddenTabs: Set<String>) {
        val tabs = category.visibleTabs(hiddenTabs)
        val tab = if (category.id in listsTabs) null else (tabs.find { it.id == lastTabs[category.id] } ?: tabs.first()).id
        go(SettingsPath(category.id, tab))
    }

    fun openTab(tab: String) = go(SettingsPath(path.category, tab))

    fun openSubpage(id: String, argument: String? = null) = go(path.copy(subpages = path.subpages + OpenSubpage(id, argument)))

    /** Goes on to a page below the open one, with what that one was to show and point out. */
    fun forward(id: String) {
        val shown = highlight
        go(path.copy(subpages = path.subpages.dropLast(1) + OpenSubpage(path.subpages.last().id) + OpenSubpage(id)))
        highlight = shown
    }

    fun openView(view: SettingsView, returnsToSettings: Boolean = true) {
        this.view = view
        this.returnsToSettings = returnsToSettings
    }

    /** Leaves a view that was opened by itself for the settings. */
    fun openMenu() {
        view = SettingsView.Settings
        if (isOnePane) go(SettingsPath())
    }

    /** Opens any place, and points out a row or section there. */
    fun open(category: String, tab: String?, subpages: List<String> = emptyList(), row: String? = null) =
        open(SettingsPath(category, tab, subpages.map { OpenSubpage(it) }), row?.let { Highlight(SharedRows[it] ?: it) })

    fun open(target: SettingPlace) = open(target.category, target.tab, target.subpages, target.row)

    /** Opens what a search found, and points it out. */
    fun open(match: SettingMatch) {
        val key = match.whole ?: match.row?.let { SharedRows[it] ?: it } ?: match.section?.let { SECTION + it }
        // What stands for a whole category shows one of its tabs, instead of the list of them.
        val tab = match.tab ?: tabOf(match.category)
        val argument = match.subpageTab ?: match.previewMode
        val subpages = match.subpages.mapIndexed { index, id -> OpenSubpage(id, argument.takeIf { index == match.subpages.lastIndex }) }
        open(SettingsPath(match.category, tab, subpages), key?.let { Highlight(it, match.label) })
    }

    private fun open(next: SettingsPath, highlight: Highlight?) {
        view = SettingsView.Settings
        query = ""
        if (next != path) go(next)
        this.highlight = highlight
    }

    /** The tab that a category showed last, or its first one. */
    private fun tabOf(category: String): String? {
        val tabs = SettingsTree.loaded?.category(category)?.visibleTabs(SettingsPages.states?.hiddenTabs.orEmpty()) ?: return null
        return (tabs.find { it.id == lastTabs[category] } ?: tabs.firstOrNull())?.id
    }

    fun clearHighlight(shown: Highlight) {
        if (highlight === shown) highlight = null
    }

    fun go(next: SettingsPath) {
        val opensOther = next.category != path.category || next.tab != path.tab
        path = next
        highlight = null
        next.category?.let { lastCategory = it }
        next.tab?.let { lastTabs[next.category!!] = it }
        // A page keeps its position while another is open above it, and starts at the top otherwise.
        if (opensOther) scrolls.keys.retainAll { it.category == null || it.category == next.category && it.tab == null }
        else scrolls.keys.retainAll { it.subpages.size <= next.subpages.size && next.subpages.subList(0, it.subpages.size) == it.subpages || it.category == null }
    }

    /** The page that Back leads to, or null where it closes the window. */
    fun parent(path: SettingsPath = this.path): SettingsPath? = when {
        path.subpages.isNotEmpty() -> path.copy(subpages = path.subpages.dropLast(1))
        path.tab != null && path.category in listsTabs -> path.copy(tab = null)
        path.category != null && isOnePane -> SettingsPath()
        else -> null
    }

    /** Whether Back stays within the window. */
    val canGoBack: Boolean get() = if (view != SettingsView.Settings) returnsToSettings else query.isNotEmpty() || parent() != null

    /** Goes one step back. Returns false where that closes the window. */
    fun back(): Boolean {
        if (view != SettingsView.Settings) {
            if (!returnsToSettings) return false
            view = SettingsView.Settings
            return true
        }
        if (query.isNotEmpty()) {
            query = ""
            return true
        }
        go(parent() ?: return false)
        return true
    }

    companion object {
        /** The place of the one settings window. */
        val current = SettingsPlace()
    }
}

internal fun SettingsTree.Category.visibleTabs(hiddenTabs: Set<String>): List<SettingsTree.Tab> = tabs.filter { "$id/${it.id}" !in hiddenTabs }

@Composable
internal fun rememberScroll(path: SettingsPath): LazyListState {
    val place = LocalSettingsScope.current.place
    return remember(path) { place.scroll(path) }
}
