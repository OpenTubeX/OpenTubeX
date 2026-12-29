package org.opentubex.app.watch

import android.graphics.Point
import android.os.Build
import android.view.WindowManager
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
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import kotlin.math.roundToInt

/** How the parts of the page share its room. */
internal class PageShape(
    /** Panels stand beside the start and the end of the video, and not among the cards below it. */
    val hasStart: Boolean,
    val hasEnd: Boolean,
    /** The video spans all columns. */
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
) {
    /** How wide the panels at one side of the video are, with the room at the edge of the page, in a page of [width]. */
    fun sideWidth(width: Dp): Dp = when {
        hasStart && hasEnd -> maxOf((width - gutter * 2) / 4, BOTH_SIDES_MIN) + gutter
        hasStart || hasEnd -> maxOf((width - gutter * 2) / 3, SIDE_MIN) + gutter
        else -> 0.dp
    }
}

/** How many columns of panels fit beside a video in a page of [width], as in useWatchPageColumns.js of the WebView interface. */
internal fun fittingColumns(width: Dp): Int = (width - PAGE_GUTTER * 2).let { room -> if (room >= 1280.dp) 2 else if (room >= 1051.dp) 1 else 0 }

/** How many columns fit while the app fills the screen in landscape, also from a smaller window. Phones have no room for any. */
@Composable
internal fun rememberScreenColumns(): Int {
    val windows = LocalContext.current.getSystemService(WindowManager::class.java)
    val density = LocalDensity.current
    val configuration = LocalConfiguration.current
    return remember(windows, density, configuration) {
        val size = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) windows.maximumWindowMetrics.bounds.let { Point(it.width(), it.height()) }
        else @Suppress("DEPRECATION") Point().also(windows.defaultDisplay::getRealSize)
        with(density) { if (minOf(size.x, size.y).toDp() > 600.dp) fittingColumns(maxOf(size.x, size.y).toDp()) else 0 }
    }
}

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
private val SIDE_MIN = 380.dp
private val BOTH_SIDES_MIN = 300.dp

/**
 * Places the video with its [glow] behind everything, the page below it and the panels at its [start] and [end].
 * The parts stay the same ones in every shape, so that the video plays on while it moves.
 */
@Composable
internal fun WatchLayout(
    shape: PageShape, scroll: PlayerScroll, player: @Composable () -> Unit, glow: @Composable () -> Unit, main: @Composable () -> Unit,
    start: @Composable () -> Unit, end: @Composable () -> Unit, modifier: Modifier = Modifier,
) {
    val theater by animateFloatAsState(if (shape.isTheater) 1f else 0f, tween(400, easing = CubicBezierEasing(0.4f, 0f, 0.2f, 1f)), label = "theater")
    Layout(
        content = {
            Box { glow() }
            Box(Modifier.nestedScroll(scroll)) { main() }
            Box(if (shape.isTheater) Modifier.nestedScroll(scroll) else Modifier) { if (shape.hasStart) start() }
            Box(if (shape.isTheater) Modifier.nestedScroll(scroll) else Modifier) { if (shape.hasEnd) end() }
            Box { player() }
        },
        modifier,
    ) { (glowPart, mainPart, startPart, endPart, playerPart), constraints ->
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        val gutter = shape.gutter.roundToPx()
        val margin = shape.cardMargin.roundToPx()
        val top = shape.top.roundToPx()
        val side = shape.sideWidth(width.toDp()).roundToPx()
        val startWidth = if (shape.hasStart) side else 0
        val endWidth = if (shape.hasEnd) side else 0
        val column = width - startWidth - endWidth
        // Low windows leave room beside the video instead of cutting it off.
        fun videoWidth(room: Int) = minOf(room - 2 * margin, (height * MAX_HEIGHT_SHARE * 16 / 9).roundToInt()).coerceAtLeast(0)
        val edge = if (shape.hasStart) startWidth else gutter
        val besidePanels = width - edge - if (shape.hasEnd) endWidth else gutter
        val playerWidth = lerp(videoWidth(besidePanels), videoWidth(width - 2 * gutter), theater)
        val playerHeight = (playerWidth / shape.aspect).roundToInt().coerceAtMost(shape.maxPlayerHeight.roundToPx())
        val playerRoom = lerp(besidePanels, width - 2 * gutter, theater)
        val playerStart = lerp(edge, gutter, theater) + (playerRoom - playerWidth) / 2
        val covered = top + playerHeight
        scroll.range = if (shape.isPinned) 0f else covered.toFloat()
        val contentHeight = (if (shape.isPinned) height - covered else height).coerceAtLeast(0)
        val mainPlaced = mainPart.measure(Constraints.fixed(column, contentHeight))
        // In theater mode the panels start below the video and scroll with it.
        val sideHeight = lerp(height, contentHeight, theater)
        val startPlaced = startPart.measure(Constraints.fixed(startWidth, sideHeight))
        val endPlaced = endPart.measure(Constraints.fixed(endWidth, sideHeight))
        val playerPlaced = playerPart.measure(Constraints.fixed(playerWidth, playerHeight))
        val glowPlaced = glowPart.measure(Constraints.fixed(playerWidth, playerHeight))
        layout(width, height) {
            val offset = scroll.offset.roundToInt()
            glowPlaced.placeRelative(playerStart, top + offset)
            mainPlaced.placeRelative(startWidth, covered + offset)
            val sideTop = lerp(0, covered + offset, theater)
            startPlaced.placeRelative(0, sideTop)
            endPlaced.placeRelative(startWidth + column, sideTop)
            playerPlaced.placeRelative(playerStart, top + offset)
        }
    }
}
