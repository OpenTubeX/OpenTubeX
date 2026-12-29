package org.opentubex.app.shell.keys

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.abs
import org.opentubex.app.shell.LocalShellLayout

/**
 * Leads a remote from the first column of the page into the rail beside it,
 * which is [railWidth] wide. On its own, Compose goes to anything that starts a
 * little further to the side, such as a tab above the first card.
 */
@Composable
internal fun Modifier.entersRail(railWidth: Dp): Modifier {
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val edge = with(LocalDensity.current) { railWidth.toPx() }
    return onPreviewKeyEvent { event ->
        if (event.type != KeyEventType.KeyDown || event.key != if (isRtl) Key.DirectionRight else Key.DirectionLeft) return@onPreviewKeyEvent false
        val controls = ShownControls.merged().filter { SemanticsProperties.Focused in it.config }
        val from = controls.find { it.config[SemanticsProperties.Focused] } ?: return@onPreviewKeyEvent false
        // These use the key themselves.
        if (SemanticsActions.SetText in from.config || SemanticsActions.SetProgress in from.config) return@onPreviewKeyEvent false
        val width = ShownControls.view?.width ?: return@onPreviewKeyEvent false
        fun SemanticsNode.place() = boundsInRoot.run { if (isRtl) Rect(width - right, top, width - left, bottom) else this }
        val start = from.place()
        val (rail, page) = controls.partition { it.place().center.x < edge }
        val hasNeighbor = page.any { it.id != from.id && it.place().run { right <= start.left + 1 && top < start.bottom && bottom > start.top } }
        if (hasNeighbor) return@onPreviewKeyEvent false
        rail.minByOrNull { abs(it.place().center.y - start.center.y) }?.config?.getOrNull(SemanticsActions.RequestFocus)?.action?.invoke() == true
    }
}

/**
 * Keeps keys at the end of a row, or lets them go on to a list beside the one that it is in. On its own,
 * Compose goes to anything that lies further to that side, such as a button of the header far above. On a TV, the start
 * of the row leads [into the rail][entersRail]. See findSpatialCandidate in src/renderer/helpers/gamepadNavigation.js.
 */
@Composable
internal fun Modifier.staysInRow(): Modifier {
    val isTv = LocalShellLayout.current.isTv
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    return onKeyEvent { event ->
        if (event.type != KeyEventType.KeyDown || event.key != Key.DirectionLeft && event.key != Key.DirectionRight) return@onKeyEvent false
        val toLeft = event.key == Key.DirectionLeft
        if (isTv && toLeft != isRtl) return@onKeyEvent false
        val controls = ShownControls.merged().filter { SemanticsProperties.Focused in it.config }
        val from = controls.find { it.config[SemanticsProperties.Focused] } ?: return@onKeyEvent false
        val around = from.ancestors().toList()
        // A row can have more than what it has laid out.
        if (around.any { it.config.getOrNull(SemanticsProperties.HorizontalScrollAxisRange)?.run { if (toLeft == isRtl) value() < maxValue() else value() > 0f } == true }) return@onKeyEvent false
        val start = from.boundsInRoot
        val list = from.list()
        controls.none { control ->
            val place = control.boundsInRoot
            val isBeyond = if (toLeft) place.right <= start.left + 1 else place.left >= start.right - 1
            // What is in a card is reached through the card, if at all.
            if (!isBeyond || control.ancestors().any { it.id == from.id }) return@none false
            val other = control.list()
            place.isBeside(start) || other?.id != list?.id && (other?.boundsInRoot ?: place).isBeside(start) && (list?.boundsInRoot ?: start).isBeside(place)
        }
    }
}

private fun SemanticsNode.list() = ancestors().find { SemanticsProperties.VerticalScrollAxisRange in it.config }

private fun Rect.isBeside(other: Rect) = top < other.bottom && bottom > other.top
