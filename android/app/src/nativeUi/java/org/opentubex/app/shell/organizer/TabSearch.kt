package org.opentubex.app.shell.organizer

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.shell.SearchedTab
import org.opentubex.app.shell.TabSearchInput
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.shownTitle

/** The tabs whose title or address match, in their order. The core searches, as in all other lists. */
@Composable
internal fun rememberFoundTabs(tabs: List<Tab>, query: String): List<Tab> {
    var found by remember { mutableStateOf<Set<String>?>(null) }
    LaunchedEffect(tabs, query) {
        found = if (query.isBlank()) null else try {
            Core.call<TabSearchInput, Set<String>>("shell.searchTabs", TabSearchInput(query, tabs.map { SearchedTab(it.id, it.shownTitle(), it.entry.route) }))
        } catch (error: CoreException) {
            // The last answer stays until the next letter.
            found
        }
    }
    return remember(tabs, found) { found?.let { ids -> tabs.filter { it.id in ids } } ?: tabs }
}
