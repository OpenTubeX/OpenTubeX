package org.opentubex.app.items

import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.shell.LocalShellLayout

/** How much of the top of a list the page's header covers, in pixels. */
internal val LocalCoveredTop = staticCompositionLocalOf<() -> Float> { { 0f } }

/** Room for the ring around what has the focus. */
private val MARGIN = 8.dp
/** What a remote selects is also larger than it takes room for. */
private val TV_MARGIN = 20.dp

/**
 * Scrolls what gets the focus clear of the bars over the list, which would hide
 * it from those who use a keyboard.
 */
@Composable
internal fun ScrollsClearOfBars(bottom: Dp, content: @Composable () -> Unit) {
    val top = LocalCoveredTop.current
    val density = LocalDensity.current
    val margin = if (LocalShellLayout.current.isTv) TV_MARGIN else MARGIN
    val spec = remember(top, bottom, density, margin) {
        with(density) { ClearOfBars(top, bottom.toPx(), margin.toPx()) }
    }
    CompositionLocalProvider(LocalBringIntoViewSpec provides spec, content)
}

private class ClearOfBars(private val top: () -> Float, private val bottom: Float, private val margin: Float) : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float {
        val start = top() + margin
        val end = containerSize - bottom - margin
        return when {
            offset < start -> offset - start
            // Something higher than the space keeps its top in view.
            offset + size > end -> minOf(offset + size - end, offset - start)
            else -> 0f
        }
    }
}
