package org.opentubex.app.shell.tabs

import java.util.UUID
import kotlinx.serialization.Serializable
import org.opentubex.app.shell.Route

/** Closed tabs that can be reopened. */
const val MAX_CLOSED_TABS = 10

@Serializable
enum class TabLoad { Mounting, Loaded, Unloaded }

/** A page of a tab's history. [key] names its saved state, and changes when another page takes its place. */
@Serializable
data class HistoryEntry(
    val route: String,
    val title: String = "",
    /** The page has not published its title yet, such as a video whose details load. */
    val titlePending: Boolean = false,
    val key: String = UUID.randomUUID().toString(),
)

@Serializable
data class Tab(
    val id: String,
    val title: String,
    val history: List<HistoryEntry>,
    val historyIndex: Int = 0,
    val isPinned: Boolean = false,
    val isIncognito: Boolean = false,
    val placementOpenerTabId: String? = null,
    val load: TabLoad = TabLoad.Mounting,
    /** Counts the times the tab's page was built, to match a finished build with its start. */
    val mountRevision: Int = 1,
    val isLoading: Boolean = true,
    val isPlaying: Boolean = false,
    val automaticallyUnloaded: Boolean = false,
) {
    val entry get() = history[historyIndex]
    val route get() = Route(entry.route)
    val canGoBack get() = historyIndex > 0
    val canGoForward get() = historyIndex < history.lastIndex
    val isUnloaded get() = load == TabLoad.Unloaded
}

/**
 * The open tabs, as a value that each change replaces. A port of
 * src/renderer/tabs/capacitorTabState.js, which iOS still uses.
 */
@Serializable
data class TabSession(
    val tabs: List<Tab>,
    val activeTabId: String,
    /** Oldest first. */
    val closedTabs: List<Tab> = emptyList(),
    val selectionRevision: Int = 0,
) {
    val active get() = tabs.first { it.id == activeTabId }
    fun tab(id: String?) = tabs.find { it.id == id }
}

fun newTabId(): String = UUID.randomUUID().toString()

fun createTab(route: String, title: String = "", id: String = newTabId()): Tab {
    val shown = title.ifEmpty { defaultTabTitle(route) }
    return Tab(id = id, title = shown, history = listOf(HistoryEntry(route, shown)))
}

private fun Tab.prepared(rememberHistory: Boolean = true): Tab {
    if (history.isEmpty()) return this
    val index = historyIndex.coerceIn(0, history.lastIndex)
    val current = history[index]
    val shown = title.ifEmpty { defaultTabTitle(current.route) }
    if (!rememberHistory) return copy(title = shown, history = listOf(current.copy(title = shown)), historyIndex = 0)
    return copy(title = shown, history = history.replaced(index, current.copy(title = shown)), historyIndex = index)
}

private fun Tab.isValid() = id.isNotEmpty() && history.isNotEmpty()

private fun <Item> List<Item>.replaced(index: Int, item: Item) = toMutableList().also { it[index] = item }

/** Checks saved tabs, and falls back to one tab with [currentRoute]. Their pages load again. */
fun restoreSession(saved: TabSession?, currentRoute: String, rememberHistory: Boolean = true, createId: () -> String = ::newTabId): TabSession {
    val tabs = saved?.tabs.orEmpty().filter(Tab::isValid).distinctBy(Tab::id).map { tab ->
        val prepared = tab.prepared(rememberHistory)
        if (prepared.isUnloaded) prepared.copy(isLoading = false, isPlaying = false)
        else prepared.copy(load = TabLoad.Mounting, mountRevision = 1, isLoading = true, isPlaying = false, automaticallyUnloaded = false)
    }
    val closedTabs = saved?.closedTabs.orEmpty().filter(Tab::isValid).distinctBy(Tab::id).takeLast(MAX_CLOSED_TABS)
        .map { it.prepared(rememberHistory) }
    if (tabs.isEmpty()) {
        val tab = createTab(currentRoute, id = createId())
        return TabSession(listOf(tab), tab.id, closedTabs)
    }
    return TabSession(
        tabs = tabs,
        activeTabId = tabs.find { it.id == saved?.activeTabId }?.id ?: tabs.first().id,
        closedTabs = closedTabs,
        selectionRevision = saved?.selectionRevision?.coerceAtLeast(0) ?: 0,
    )
}

/** Adds a tab where the `newTabPosition` setting says, and never before pinned ones. */
fun TabSession.adding(tab: Tab, makeActive: Boolean = true, position: String = "end"): TabSession {
    val openerIndex = tabs.indexOfFirst { it.id == activeTabId }
    val pinned = tabs.count(Tab::isPinned)
    var index = tabs.size
    if (position != "end" && openerIndex != -1) {
        index = maxOf(openerIndex + 1, if (tab.isPinned) 0 else pinned)
        if (position == "afterCurrentInOrder") {
            while (tabs.getOrNull(index)?.placementOpenerTabId == activeTabId) index++
        }
    }
    index = if (tab.isPinned) minOf(index, pinned) else maxOf(index, pinned)
    return copy(
        tabs = tabs.toMutableList().also { it.add(index, tab.prepared().copy(placementOpenerTabId = activeTabId)) },
        activeTabId = if (makeActive) tab.id else activeTabId,
        selectionRevision = selectionRevision + if (makeActive) 1 else 0,
    )
}

fun TabSession.activating(tabId: String): TabSession =
    if (tabId == activeTabId || tab(tabId) == null) this else copy(activeTabId = tabId, selectionRevision = selectionRevision + 1)

fun TabSession.updating(tabId: String, update: (Tab) -> Tab): TabSession {
    val index = tabs.indexOfFirst { it.id == tabId }
    if (index == -1) return this
    val updated = update(tabs[index])
    return if (updated == tabs[index]) this else copy(tabs = tabs.replaced(index, updated))
}

fun TabSession.loading(tabId: String) = updating(tabId) { tab ->
    if (!tab.isUnloaded) tab
    else tab.copy(load = TabLoad.Mounting, mountRevision = tab.mountRevision + 1, isLoading = true, isPlaying = false, automaticallyUnloaded = false)
}

/** @param automatically to free memory, not by the user */
fun TabSession.unloading(tabId: String, automatically: Boolean = false) = updating(tabId) { tab ->
    if (tab.isUnloaded) tab
    else tab.copy(load = TabLoad.Unloaded, isLoading = false, isPlaying = false, automaticallyUnloaded = automatically)
}

/** Builds the tab's page anew, without the state it had saved. */
fun TabSession.reloading(tabId: String) = updating(tabId) { tab ->
    tab.copy(
        history = tab.history.replaced(tab.historyIndex, tab.entry.copy(key = UUID.randomUUID().toString())),
        load = TabLoad.Mounting,
        mountRevision = tab.mountRevision + 1,
        isLoading = true,
        isPlaying = false,
        automaticallyUnloaded = false,
    )
}

fun TabSession.completingMount(tabId: String, mountRevision: Int) = updating(tabId) { tab ->
    if (tab.mountRevision != mountRevision || tab.load != TabLoad.Mounting) tab else tab.copy(load = TabLoad.Loaded, isLoading = false)
}

/** Closes a tab. The last one becomes a tab with [fallbackRoute] instead. */
fun TabSession.closing(tabId: String, fallbackRoute: String): TabSession {
    val index = tabs.indexOfFirst { it.id == tabId }
    if (index == -1) return this
    val closing = tabs[index]
    if (tabs.size == 1) {
        val tab = createTab(fallbackRoute, id = tabId).copy(mountRevision = closing.mountRevision + 1)
        return copy(tabs = listOf(tab), activeTabId = tabId, selectionRevision = selectionRevision + 1)
    }
    val remaining = tabs.filterIndexed { position, _ -> position != index }
    val nextActive = if (activeTabId == tabId) remaining[minOf(index, remaining.lastIndex)].id else activeTabId
    return copy(
        tabs = remaining,
        // Closed incognito tabs cannot be reopened.
        closedTabs = if (closing.isIncognito) closedTabs else (closedTabs + closing.prepared()).takeLast(MAX_CLOSED_TABS),
        activeTabId = nextActive,
        selectionRevision = selectionRevision + if (nextActive != activeTabId) 1 else 0,
    )
}

/** Reopens the most recently closed tab, or the one with the given ID. */
fun TabSession.reopening(closedTabId: String? = null, createId: () -> String = ::newTabId): TabSession {
    val index = if (closedTabId == null) closedTabs.lastIndex else closedTabs.indexOfFirst { it.id == closedTabId }
    if (index == -1) return this
    val tab = closedTabs[index].prepared().copy(
        id = createId(), load = TabLoad.Mounting, mountRevision = 1, isLoading = true, isPlaying = false, automaticallyUnloaded = false,
    )
    return copy(
        tabs = if (tab.isPinned) tabs.filter(Tab::isPinned) + tab + tabs.filterNot(Tab::isPinned) else tabs + tab,
        closedTabs = closedTabs.filterIndexed { position, _ -> position != index },
        activeTabId = tab.id,
        selectionRevision = selectionRevision + 1,
    )
}

fun TabSession.pinning(tabId: String, pinned: Boolean): TabSession {
    if ((tab(tabId) ?: return this).isPinned == pinned) return this
    val updated = tabs.map { it.copy(isPinned = if (it.id == tabId) pinned else it.isPinned, placementOpenerTabId = null) }
    return copy(tabs = updated.filter(Tab::isPinned) + updated.filterNot(Tab::isPinned))
}

/** Moves a tab among the pinned or among the other tabs. */
fun TabSession.moving(tabId: String, targetIndex: Int): TabSession {
    val from = tabs.indexOfFirst { it.id == tabId }
    if (from == -1) return this
    val group = tabs.indices.filter { tabs[it].isPinned == tabs[from].isPinned }
    val to = targetIndex.coerceIn(group.first(), group.last())
    if (from == to) return this
    return copy(tabs = tabs.toMutableList().also { it.add(to, it.removeAt(from)) }.map { it.copy(placementOpenerTabId = null) })
}
