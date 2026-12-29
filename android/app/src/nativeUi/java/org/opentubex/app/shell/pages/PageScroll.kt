package org.opentubex.app.shell.pages

import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource

/**
 * Watches the pages scroll, whatever list they use. The bottom bar leaves after
 * some way down, and returns after some way up or at the top, like
 * src/renderer/helpers/mobileNavigationScroll.js.
 */
@Stable
class PageScroll(private val distance: Float) : NestedScrollConnection {
    var hidesBars: Boolean by mutableStateOf(false)
        private set

    /** Counts scroll steps, for work that waits until a page rests. Never read it in a composition, which would run again for each frame. */
    var changes: Int by mutableIntStateOf(0)
        private set

    private var traveled = 0f

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        val moved = consumed.y
        if (moved != 0f) {
            changes++
            // Turning around starts the count anew.
            traveled = if (moved > 0f == traveled > 0f) traveled + moved else moved
            if (traveled <= -distance) hidesBars = true
            else if (traveled >= distance) hidesBars = false
        }
        // Nothing left to scroll up to: the page is at its top.
        if (available.y > 0f && moved == 0f) hidesBars = false
        return Offset.Zero
    }

    /** Another page, or a focused bar, shows the bars again. */
    fun showBars() {
        hidesBars = false
        traveled = 0f
    }
}

/** Shows the bars again when the page is back at its top without a scroll, as after its last entries were removed. */
@Composable
internal fun ShowsBarsAtTop(state: ScrollableState) {
    val scroll = LocalPageScroll.current
    val page = LocalPage.current ?: return
    LaunchedEffect(state, scroll) {
        // All pages share the bars, also those only drawn for a gesture that leads to them.
        snapshotFlow { page.isPresented && !state.canScrollBackward }.collect { if (it) scroll.showBars() }
    }
}

val LocalPageScroll = staticCompositionLocalOf { PageScroll(0f) }
