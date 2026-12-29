package org.opentubex.app.shell.tabs

import kotlinx.serialization.Serializable

/** Tabs as devices share them. Desktop versions only open their own kind of URL. */
@Serializable
data class SyncedTab(val id: String = "", val url: String = "", val title: String? = null, val isPinned: Boolean = false)

@Serializable
data class SyncedSession(
    val sessionId: String? = null,
    val updatedAt: Long? = null,
    val activeTabId: String? = null,
    val tabs: List<SyncedTab> = emptyList(),
)

@Serializable
data class ReadTab(val id: String, val url: String)

fun syncUrl(route: String) = "app://bundle/index.html#$route"

/** The route of a synced tab. Electron keeps it in the hash of the app's page, mobile versions once used paths. */
fun syncRoute(url: String): String {
    val address = Regex("^[a-z][a-z0-9+.-]*://[^/?#]*(.*)$", RegexOption.IGNORE_CASE).find(url)?.groupValues?.get(1) ?: url
    val path = address.substringBefore('#').substringBefore('?')
    val hash = address.substringAfter('#', "")
    if ((path.isEmpty() || path == "/" || path == "/index.html") && hash.startsWith("/")) return hash
    if (path == "/index.html" || address.isEmpty()) return "/"
    return if (address.startsWith("/")) address else "/"
}

/** Incognito tabs never leave this device. */
fun TabSession.toSynced(sessionId: String, updatedAt: Long): SyncedSession {
    val shared = tabs.filterNot(Tab::isIncognito)
    return SyncedSession(
        sessionId = sessionId,
        updatedAt = updatedAt,
        activeTabId = shared.find { it.id == activeTabId }?.id ?: shared.firstOrNull()?.id,
        tabs = shared.map { SyncedTab(it.id, syncUrl(it.entry.route), it.title, it.isPinned) },
    )
}

/**
 * Takes over the tabs that another device changed.
 *
 * @param readTabs the tabs that [synced] is based on. The user opened other tabs, and
 *   other pages in these, since then, so those stay.
 */
fun TabSession.applying(synced: SyncedSession, readTabs: List<ReadTab>?): TabSession {
    val previous = tabs.associateBy(Tab::id)
    val readUrls = readTabs?.associate { it.id to it.url }
    fun isChangedSince(tab: Tab) = readUrls != null && readUrls[tab.id] != syncUrl(tab.entry.route)

    val taken = synced.tabs.filter { it.id.isNotEmpty() }.distinctBy(SyncedTab::id).map { tab ->
        val route = syncRoute(tab.url)
        val title = normalizeLegacyTitle(tab.title)
        val current = previous[tab.id]
        when {
            current != null && isChangedSince(current) -> current.copy(isPinned = tab.isPinned)
            current?.entry?.route == route -> current.copy(title = title.ifEmpty { current.title }, isPinned = tab.isPinned)
            // Tabs in the background load once selected, like after a restart.
            else -> createTab(route, title, tab.id).copy(
                isPinned = tab.isPinned, load = TabLoad.Unloaded, isLoading = false, mountRevision = (current?.mountRevision ?: 0) + 1,
            )
        }
    }
    if (taken.isEmpty()) return this
    // The synced session cannot close incognito tabs and those changed while the
    // sync ran, nor pull the user out of one.
    fun staysHere(tab: Tab) = tab.isIncognito || isChangedSince(tab)
    val takenIds = taken.mapTo(HashSet(), Tab::id)
    val local = tabs.filter { it.id !in takenIds && staysHere(it) }
    val nextActive = if (staysHere(active)) activeTabId else synced.activeTabId?.takeIf(takenIds::contains) ?: taken.first().id
    return copy(
        tabs = (taken + local).sortedByDescending(Tab::isPinned),
        activeTabId = nextActive,
        selectionRevision = selectionRevision + 1,
    ).loading(nextActive)
}
