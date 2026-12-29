package org.opentubex.app.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch
import org.opentubex.app.shell.pages.LocalPage

/** Ctrl+F leads to the search of this page instead of the find bar. The page's header focuses it with [OnFind]. */
@Composable
internal fun OwnSearch(scroll: ItemScroll, isOffered: Boolean = true) {
    val page = LocalPage.current ?: return
    val scope = rememberCoroutineScope()
    DisposableEffect(page, scroll, isOffered) {
        if (isOffered) page.onFind = {
            scope.launch {
                // The search is at the top, and only there while that is on screen.
                scroll.scrollToTop(animated = false)
                page.findRequests++
            }
        }
        onDispose { page.onFind = null }
    }
}

/** Runs [focus] each time that the page's search is asked for. */
@Composable
internal fun OnFind(focus: () -> Unit) {
    val requests = LocalPage.current?.findRequests ?: return
    val latest by rememberUpdatedState(focus)
    var seen by remember { mutableIntStateOf(requests) }
    LaunchedEffect(requests) {
        if (requests == seen) return@LaunchedEffect
        seen = requests
        latest()
    }
}
