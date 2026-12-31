package org.opentubex.app.design

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import org.opentubex.app.core.rememberSetting

private const val HIDE_AFTER_MS = 1300L
private const val FADE_MS = 150
private val LEAST_LENGTH = 33.dp
private val MARGIN = 2.dp
/** How far from the edge a finger can take the bar. */
private val GRIP = 24.dp

/** Where the visible part of a list starts, and how much of it that is, both from 0 to 1. */
private class Visible(val start: Float, val share: Float)

/**
 * @param stays whether it shows as long as the list can scroll, instead of while it does
 * @param onHold tells when a finger takes the bar and lets go of it, which the list itself does not count as a scroll
 */
@Composable
fun Modifier.ftScrollbar(state: LazyListState, stays: Boolean = false, onHold: (Boolean) -> Unit = {}): Modifier = scrollbar(state, stays, onHold) {
    val info = state.layoutInfo
    val items = info.visibleItemsInfo
    if (items.isEmpty()) return@scrollbar null
    // Rows differ in height, so their average stands for the ones that are out of view.
    val average = items.sumOf { it.size }.toFloat() / items.size + info.mainAxisItemSpacing
    visible(
        scrolled = items.first().index * average - items.first().offset,
        viewport = (info.viewportEndOffset - info.viewportStartOffset).toFloat(),
        total = info.totalItemsCount * average - info.mainAxisItemSpacing + info.beforeContentPadding + info.afterContentPadding,
    )
}

@Composable
fun Modifier.ftScrollbar(state: LazyGridState): Modifier = scrollbar(state) {
    val info = state.layoutInfo
    val items = info.visibleItemsInfo
    if (items.isEmpty()) return@scrollbar null
    val rows = items.groupBy { it.row }
    // Not the grid's own cells, of which an item can take several.
    val columns = rows.values.maxOf { it.size }
    val average = rows.values.sumOf { row -> row.maxOf { it.size.height } }.toFloat() / rows.size + info.mainAxisItemSpacing
    visible(
        scrolled = items.first().index / columns * average - items.first().offset.y,
        viewport = (info.viewportEndOffset - info.viewportStartOffset).toFloat(),
        total = (info.totalItemsCount + columns - 1) / columns * average - info.mainAxisItemSpacing + info.beforeContentPadding + info.afterContentPadding,
    )
}

@Composable
fun Modifier.ftScrollbar(state: ScrollState): Modifier = scrollbar(state) {
    visible(state.value.toFloat(), state.viewportSize.toFloat(), (state.maxValue + state.viewportSize).toFloat())
}

/** Scrolls what has no room, with a bar at its side. */
@Composable
internal fun Modifier.scrollsWithBar(): Modifier {
    val scroll = rememberScrollState()
    return ftScrollbar(scroll).verticalScroll(scroll)
}

private fun visible(scrolled: Float, viewport: Float, total: Float): Visible? =
    if (total <= viewport || viewport <= 0f) null
    else Visible((scrolled / total).coerceIn(0f, 1f), (viewport / total).coerceIn(0f, 1f))

/** The bar's place in a list of this height, with its margins. */
private fun Density.thumb(visible: Visible, height: Float): ClosedFloatingPointRange<Float> {
    val margin = MARGIN.toPx()
    val track = height - 2 * margin
    val length = (track * visible.share).coerceAtLeast(LEAST_LENGTH.toPx()).coerceAtMost(track)
    val room = 1 - visible.share
    val top = margin + (track - length) * if (room <= 0f) 0f else (visible.start / room).coerceIn(0f, 1f)
    return top..top + length
}

/**
 * A thin bar that shows while something scrolls, or always with that setting.
 * While it shows, a finger can drag it, which widens it to the width of the settings.
 */
@Composable
private fun Modifier.scrollbar(state: ScrollableState, stays: Boolean = false, onHold: (Boolean) -> Unit = {}, read: () -> Visible?): Modifier {
    val always = rememberSetting("alwaysShowScrollbars", false).value || stays
    val chosen = Appearance.number("scrollbarThumbWidth", 6, 4..20)
    val color = Otx.colors.token("scrollbar-color", Otx.colors.textTertiary)
    val alpha = remember { Animatable(0f) }
    var held by remember { mutableStateOf(false) }
    val width by animateDpAsState(if (held) chosen.dp else chosen.coerceAtMost(6).dp, OtxMotion.fastEffects())
    LaunchedEffect(state, always) {
        if (always) {
            alpha.snapTo(1f)
            return@LaunchedEffect
        }
        snapshotFlow { state.isScrollInProgress || held }.collectLatest { scrolls ->
            if (scrolls) {
                alpha.animateTo(1f, tween(FADE_MS))
            } else if (alpha.value > 0f) {
                delay(HIDE_AFTER_MS)
                alpha.animateTo(0f, tween(FADE_MS))
            }
        }
    }
    val current by rememberUpdatedState(read)
    val tell by rememberUpdatedState(onHold)
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    return pointerInput(state, rtl) {
        awaitEachGesture {
            // Before the list below can take the touch.
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            val visible = current() ?: return@awaitEachGesture
            val bar = thumb(visible, size.height.toFloat())
            val fromEdge = if (rtl) down.position.x else size.width - down.position.x
            if (alpha.value < 1f || fromEdge > GRIP.toPx() || down.position.y !in bar) return@awaitEachGesture
            // How far the list goes for each pixel of the bar.
            val room = size.height - 2 * MARGIN.toPx() - (bar.endInclusive - bar.start)
            val ratio = size.height * (1 / visible.share - 1) / room.coerceAtLeast(1f)
            var moved = 0f
            try {
                while (true) {
                    val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id } ?: break
                    if (!change.pressed) break
                    // A tap is for the row that reaches below the bar.
                    if (!held) {
                        moved += change.positionChange().y
                        if (abs(moved) < viewConfiguration.touchSlop / 2) continue
                        held = true
                        tell(true)
                    }
                    state.dispatchRawDelta(change.positionChange().y * ratio)
                    change.consume()
                }
            } finally {
                if (held) tell(false)
                held = false
            }
        }
    }.drawWithContent {
        drawContent()
        if (alpha.value <= 0f) return@drawWithContent
        val bar = thumb(read() ?: return@drawWithContent, size.height)
        val thumb = width.toPx()
        val left = if (rtl) MARGIN.toPx() else size.width - thumb - MARGIN.toPx()
        drawRoundRect(color, Offset(left, bar.start), Size(thumb, bar.endInclusive - bar.start), CornerRadius(thumb / 2), alpha = alpha.value)
    }
}

/** Scrolls only what does not fit, as the content would otherwise take the swipes of the player around it. */
@Composable
internal fun Modifier.scrollsOverflow(state: ScrollState = rememberScrollState()): Modifier {
    return verticalScroll(state, enabled = state.canScrollForward || state.canScrollBackward)
}
