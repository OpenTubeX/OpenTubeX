package org.opentubex.app.shell.pages

import org.opentubex.app.core.Core
import org.opentubex.app.model.PagesInput
import org.opentubex.app.shell.tabs.HistoryEntry
import org.opentubex.app.shell.tabs.TabStore

/** The pages of loaded tabs, by the key of their history entry. Main thread only. */
internal object PageStates {
    private val pages = HashMap<String, PageState>()

    fun get(tabId: String, entry: HistoryEntry): PageState {
        val page = pages.getOrPut(entry.key) { PageState(tabId, entry.key, org.opentubex.app.shell.Route(entry.route)) }
        page.tabId = tabId
        if (page.route.fullPath != entry.route) page.route = org.opentubex.app.shell.Route(entry.route)
        return page
    }

    /** Whether a page of the tab has text that would be lost with it. */
    fun hasDraft(tabId: String): Boolean = pages.values.any { page -> page.tabId == tabId && page.drafts.values.any { it() } }

    /** Every page whose state may have been saved. */
    private val known = HashSet<String>()

    /**
     * Ends the pages that are too far back to keep their data, or that can no
     * longer show again. The core keeps what the former loaded.
     *
     * @return the keys of the latter, whose saved scroll positions and inputs can go too
     */
    fun trim(): Set<String> {
        known += pages.keys
        for (key in pages.keys - TabStore.keysNearCurrent) pages.remove(key)?.destroy()
        val forgotten = known - TabStore.liveKeys
        known -= forgotten
        if (forgotten.isNotEmpty()) Core.launch("page.close", PagesInput(forgotten.toList()))
        return forgotten
    }
}
