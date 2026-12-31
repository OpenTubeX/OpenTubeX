package org.opentubex.app.shell.tabs

import kotlinx.serialization.Serializable
import org.opentubex.app.shell.Route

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

/**
 * A page as other devices may get it, without what names a file of this device,
 * or null for one that plays such a file. See `getShareableRoute` in src/localFiles.js.
 */
fun shareableRoute(route: String): String? {
    val page = Route(route)
    return if (page.isLocalFile) null else page.with("downloadId", null).with("downloadFilePath", null).fullPath
}

/** The address that other devices get, null for a tab that never leaves this one. */
val Tab.syncUrl: String? get() = if (isIncognito) null else shareableRoute(entry.route)?.let(::syncUrl)

/** Incognito tabs and those of local files never leave this device. */
fun TabSession.toSynced(sessionId: String, updatedAt: Long): SyncedSession {
    val shared = tabs.mapNotNull { tab -> tab.syncUrl?.let { SyncedTab(tab.id, it, tab.title, tab.isPinned) } }
    return SyncedSession(
        sessionId = sessionId,
        updatedAt = updatedAt,
        activeTabId = shared.find { it.id == activeTabId }?.id ?: shared.firstOrNull()?.id,
        tabs = shared,
    )
}

/**
 * A tab that plays a local file stays, so the page that it had before needs an ID of its
 * own once another device moved it to the session that shows here now.
 */
fun TabSession.newIdsFor(synced: SyncedSession): Map<String, String> {
    val taken = synced.tabs.mapTo(HashSet(), SyncedTab::id)
    return tabs.filter { it.syncUrl == null && it.id in taken }.associate { it.id to newTabId() }
}

/**
 * Takes over the tabs that another device changed.
 *
 * @param readTabs the tabs that [synced] is based on. The user opened other tabs, and
 *   other pages in these, since then, so those stay.
 * @param newIds see [newIdsFor]
 */
fun TabSession.applying(synced: SyncedSession, readTabs: List<ReadTab>?, newIds: Map<String, String> = emptyMap()): TabSession {
    val previous = tabs.associateBy(Tab::id)
    val readUrls = readTabs?.associate { it.id to it.url }
    fun isChangedSince(tab: Tab) = readUrls != null && readUrls[tab.id] != tab.syncUrl
    // The synced session cannot close tabs that never sync and those changed while the
    // sync ran, nor pull the user out of one.
    fun staysHere(tab: Tab) = tab.syncUrl == null || isChangedSince(tab)

    val taken = synced.tabs.filter { it.id.isNotEmpty() }.distinctBy(SyncedTab::id).map { it.copy(id = newIds[it.id] ?: it.id) }.map { tab ->
        val route = syncRoute(tab.url)
        val title = normalizeLegacyTitle(tab.title)
        val current = previous[tab.id]
        when {
            current != null && staysHere(current) -> current.copy(isPinned = tab.isPinned)
            current != null && current.syncUrl?.let(::syncRoute) == route -> current.copy(title = title.ifEmpty { current.title }, isPinned = tab.isPinned)
            // Tabs in the background load once selected, like after a restart.
            else -> createTab(route, title, tab.id).copy(
                isPinned = tab.isPinned, load = TabLoad.Unloaded, isLoading = false, mountRevision = (current?.mountRevision ?: 0) + 1,
            )
        }
    }
    if (taken.isEmpty()) return this
    val takenIds = taken.mapTo(HashSet(), Tab::id)
    val local = tabs.filter { it.id !in takenIds && staysHere(it) }
    val nextActive = if (staysHere(active)) activeTabId else synced.activeTabId?.let { newIds[it] ?: it }?.takeIf(takenIds::contains) ?: taken.first().id
    return copy(
        tabs = (taken + local).sortedByDescending(Tab::isPinned),
        activeTabId = nextActive,
        selectionRevision = selectionRevision + 1,
    ).loading(nextActive)
}
