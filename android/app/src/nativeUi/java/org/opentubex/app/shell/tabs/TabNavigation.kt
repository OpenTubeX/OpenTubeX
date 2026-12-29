package org.opentubex.app.shell.tabs

import org.opentubex.app.shell.Route

private const val MAX_HISTORY_ENTRIES = 100

/** The history rules of src/renderer/tabs/TabNavigationService.js, on values. */

/** Pages with the same first path segment are the same screen. */
private fun screenOf(route: String) = Route(route).path.trimStart('/').substringBefore('/')

private fun isWatch(route: String) = Route(route).path.startsWith("/watch/")

internal fun entryFor(route: String, title: String? = null) = HistoryEntry(
    route = route,
    title = title?.ifEmpty { null } ?: defaultTabTitle(route),
    titlePending = title.isNullOrEmpty() && isWatch(route),
)

/** A video that never got its details, for example as it was left right away, does not stay in the history. */
private fun Tab.leavesUnresolvedWatch(route: String) = route != entry.route && isWatch(entry.route) && entry.titlePending

/** Another page says itself when it loads, as the one that it takes the place of no longer reports that it has loaded. */
private fun Tab.showing(history: List<HistoryEntry>, index: Int): Tab =
    copy(history = history, historyIndex = index, title = history[index].title, isLoading = isLoading && history[index].key == entry.key)

/** Opens a page after the current one, dropping those ahead. Opening the current page again changes nothing. */
fun Tab.pushing(route: String, title: String? = null): Tab = pushing(entryFor(route, title))

fun Tab.pushing(page: HistoryEntry): Tab {
    if (page.route == entry.route) return this
    val kept = history.take(if (leavesUnresolvedWatch(page.route)) historyIndex else historyIndex + 1)
    val next = (kept + page).takeLast(MAX_HISTORY_ENTRIES)
    return showing(next, next.lastIndex)
}

/**
 * Shows another page in place of the current one. A page that replaces its own
 * route, for example to switch its tab or filter, stays open and keeps its title.
 *
 * @param replacesPath ignores the change when the tab shows another page by now
 */
fun Tab.replacing(route: String, title: String? = null, replacesPath: String? = null): Tab {
    if (replacesPath != null && Route(entry.route).path != replacesPath) return this
    val samePage = screenOf(route) == screenOf(entry.route) && !(isWatch(route) && Route(route).path != Route(entry.route).path)
    val next = if (samePage) entry.copy(route = route, title = title?.ifEmpty { null } ?: entry.title) else entryFor(route, title)
    return showing(history.toMutableList().also { it[historyIndex] = next }, historyIndex)
}

/** Moves through the history, or null when it ends before. */
fun Tab.going(offset: Int): Tab? {
    val target = historyIndex + offset
    if (offset == 0 || target !in history.indices) return null
    if (!leavesUnresolvedWatch(history[target].route)) return showing(history, target)
    return showing(history.filterIndexed { index, _ -> index != historyIndex }, if (target > historyIndex) target - 1 else target)
}

/**
 * The title a page published, for the entry with [key]. The route that stands in
 * for a title never replaces one that the link already gave.
 */
fun Tab.titled(key: String, title: String): Tab {
    val index = history.indexOfFirst { it.key == key }
    if (index == -1 || title.isEmpty()) return this
    val entry = history[index]
    if (title == entry.route && entry.title != entry.route) return this
    val next = history.toMutableList().also { it[index] = entry.copy(title = title, titlePending = false) }
    return copy(history = next, title = if (index == historyIndex) title else this.title)
}

/** The entry of a video page that plays on behind other pages, after it moved on to another video. */
fun Tab.updatingEntry(key: String, route: String, title: String?): Tab {
    val index = history.indexOfFirst { it.key == key }
    // Later navigation can drop the entry, and the page on screen reports its own changes.
    if (index == -1 || index == historyIndex) return this
    val entry = history[index]
    val isSamePage = Route(entry.route).path == Route(route).path
    val next = if (isSamePage) entry.copy(route = route) else entryFor(route, title).copy(key = key)
    return copy(history = history.toMutableList().also { it[index] = next })
}

/** A page of a tab's history menu, by its distance from the current page. */
class HistoryOption(val offset: Int, val entry: HistoryEntry)

private const val HISTORY_MENU_SIZE = 15

/** The entries around the current one, newest first. */
fun Tab.historyMenu(): List<HistoryOption> {
    val half = HISTORY_MENU_SIZE / 2
    val end = when {
        historyIndex < half -> minOf(history.lastIndex, HISTORY_MENU_SIZE - 1)
        history.size - historyIndex < half + 1 -> history.lastIndex
        else -> historyIndex + half
    }
    return (end downTo maxOf(0, end + 1 - HISTORY_MENU_SIZE)).map { HistoryOption(it - historyIndex, history[it]) }
}
