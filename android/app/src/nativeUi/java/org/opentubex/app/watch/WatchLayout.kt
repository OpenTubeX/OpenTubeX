package org.opentubex.app.watch

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import kotlin.math.roundToInt

/** How the parts of the page share its room. */
internal class PageShape(
    /** The panels stand beside the video, and not among the cards below it. */
    val hasSidebar: Boolean,
    /** The video spans both columns. */
    val isTheater: Boolean,
    /** Stays in view while what is below it scrolls. */
    val isPinned: Boolean,
    /** Room at the edges of the page, which phones leave out. */
    val gutter: Dp,
    /** What each card leaves free beside itself on top of that. */
    val cardMargin: Dp,
    val top: Dp,
    /** The width of the video divided by its height. */
    val aspect: Float,
    val maxPlayerHeight: Dp,
)

/** Lets a video that does not stay in view scroll away before the page below it scrolls, as one page would. */
@Stable
internal class PlayerScroll(offset: Float = 0f) : NestedScrollConnection {
    /** From 0 down to minus the height of the video. */
    var offset by mutableFloatStateOf(offset)
        private set
    internal var range = 0f
        set(value) {
            field = value
            if (offset < -value) offset = -value
        }

    private fun move(delta: Float): Float {
        val next = (offset + delta).coerceIn(-range, 0f)
        val used = next - offset
        if (used != 0f) offset = next
        return used
    }

    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset = if (available.y < 0f) Offset(0f, move(available.y)) else Offset.Zero

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset = if (available.y > 0f) Offset(0f, move(available.y)) else Offset.Zero

    /** Moves the video and the page below it by [delta], and returns how much of that was left to scroll. */
    fun scrollPage(delta: Float, list: LazyListState): Float {
        if (delta < 0f) return move(delta).let { it - list.dispatchRawDelta(-(delta - it)) }
        val back = -list.dispatchRawDelta(-delta)
        return back + move(delta - back)
    }

    suspend fun show() = animate(offset, 0f, animationSpec = tween(300)) { value, _ -> offset = value.coerceIn(-range, 0f) }

    companion object {
        val Saver = Saver<PlayerScroll, Float>({ it.offset }, ::PlayerScroll)
    }
}

/** The most of the window's height that a video takes. */
private const val MAX_HEIGHT_SHARE = 0.8f
private val SIDEBAR_MIN = 380.dp

/**
 * Places the video with its [glow] behind everything, the page below it and the panels beside it. The parts stay
 * the same ones in every shape, so that the video plays on while it moves.
 */
@Composable
internal fun WatchLayout(shape: PageShape, scroll: PlayerScroll, player: @Composable () -> Unit, glow: @Composable () -> Unit, main: @Composable () -> Unit, sidebar: @Composable () -> Unit, modifier: Modifier = Modifier) {
    val theater by animateFloatAsState(if (shape.isTheater) 1f else 0f, tween(400, easing = CubicBezierEasing(0.4f, 0f, 0.2f, 1f)), label = "theater")
    Layout(
        content = {
            Box { glow() }
            Box(Modifier.nestedScroll(scroll)) { main() }
            Box(if (shape.isTheater) Modifier.nestedScroll(scroll) else Modifier) { if (shape.hasSidebar) sidebar() }
            Box { player() }
        },
        modifier,
    ) { (glowPart, mainPart, sidePart, playerPart), constraints ->
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        val gutter = shape.gutter.roundToPx()
        val margin = shape.cardMargin.roundToPx()
        val top = shape.top.roundToPx()
        val sideWidth = if (shape.hasSidebar) maxOf((width - 2 * gutter) / 3, SIDEBAR_MIN.roundToPx()) + gutter else 0
        val column = width - sideWidth
        // Low windows leave room beside the video instead of cutting it off.
        fun videoWidth(room: Int) = minOf(room - 2 * margin, (height * MAX_HEIGHT_SHARE * 16 / 9).roundToInt()).coerceAtLeast(0)
        val besidePanels = if (shape.hasSidebar) column - gutter else width - 2 * gutter
        val playerWidth = lerp(videoWidth(besidePanels), videoWidth(width - 2 * gutter), theater)
        val playerHeight = (playerWidth / shape.aspect).roundToInt().coerceAtMost(shape.maxPlayerHeight.roundToPx())
        val playerRoom = lerp(besidePanels, width - 2 * gutter, theater)
        val playerStart = gutter + (playerRoom - playerWidth) / 2
        val covered = top + playerHeight
        scroll.range = if (shape.isPinned) 0f else covered.toFloat()
        val contentHeight = (if (shape.isPinned) height - covered else height).coerceAtLeast(0)
        val mainPlaced = mainPart.measure(Constraints.fixed(column, contentHeight))
        // In theater mode the panels start below the video and scroll with it.
        val sidePlaced = sidePart.measure(Constraints.fixed(sideWidth, lerp(height, contentHeight, theater)))
        val playerPlaced = playerPart.measure(Constraints.fixed(playerWidth, playerHeight))
        val glowPlaced = glowPart.measure(Constraints.fixed(playerWidth, playerHeight))
        layout(width, height) {
            val offset = scroll.offset.roundToInt()
            glowPlaced.placeRelative(playerStart, top + offset)
            mainPlaced.placeRelative(0, covered + offset)
            sidePlaced.placeRelative(column, lerp(0, covered + offset, theater))
            playerPlaced.placeRelative(playerStart, top + offset)
        }
    }
}
