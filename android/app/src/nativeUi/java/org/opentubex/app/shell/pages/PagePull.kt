package org.opentubex.app.shell.pages

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import org.opentubex.app.shell.find.FindInPage

/**
 * Lets only those drags pull [page] down that src/renderer/helpers/capacitorPullToRefresh.js accepts: of a finger that
 * went down while the page was at its top, and not on something in it that scrolls by itself.
 */
internal class PagePull(private val page: PageState) : NestedScrollConnection {
    private var place: LayoutCoordinates? = null
    /** Where the finger went down in the window. A mouse wheel and keys have none. */
    private var finger: Offset? = null
    /** Null until the finger goes on beyond the top. */
    private var isPull: Boolean? = null

    val modifier = Modifier.nestedScroll(this).onPlaced { place = it }.pointerInput(this) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            isPull = null
            finger = if (down.type == PointerType.Mouse) null else place?.localToRoot(down.position)
            do { val event = awaitPointerEvent(PointerEventPass.Initial) } while (event.changes.any { it.pressed })
            finger = null
        }
    }

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        // Scrolling back to the top and on must not load the page by accident.
        if (consumed.y != 0f) isPull = false
        if (available.y <= 0f) return Offset.Zero
        val at = finger ?: return Offset(0f, available.y)
        val isPull = isPull ?: (page.allowsPullToRefresh && FindInPage.page()?.keepsPull(at) != true).also { isPull = it }
        return if (isPull) Offset.Zero else Offset(0f, available.y)
    }

    /** A list of the page has left its top, or something in one scrolls at [at]. */
    private fun SemanticsNode.keepsPull(at: Offset, isInList: Boolean = false): Boolean {
        val list = config.getOrNull(SemanticsProperties.VerticalScrollAxisRange)
        // Shelves turn pages instead.
        val row = config.getOrNull(SemanticsProperties.HorizontalScrollAxisRange).takeIf { SemanticsActions.PageLeft !in config }
        if (list != null && !isInList) {
            if (list.value() > 0f) return true
        } else if ((list ?: row)?.let { it.maxValue() > 0f && at in boundsInRoot } == true) return true
        return children.any { it.keepsPull(at, isInList || list != null) }
    }
}
