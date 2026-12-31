package org.opentubex.app.items

import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.neverEqualPolicy
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import org.opentubex.app.design.Otx
import org.opentubex.app.design.cardBackground
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.shell.LocalShellLayout

/**
 * The surface of a page that is one list, as most are. It fills a phone's
 * window, and leaves the page's background free beside it in wider ones. Pages
 * of several cards give each of them a [cardBackground] instead. TVs show no
 * cards, as their dark page and the focus already set things apart.
 *
 * @param below what the card leaves below the last thing in it
 * @param isBlank leaves out the surface, for a page that shows nothing
 */
@Composable
fun PageCard(modifier: Modifier = Modifier, below: Dp = CARD_END, isBlank: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val window = Otx.window
    if (LocalShellLayout.current.isTv) return Column(modifier.fillMaxSize().padding(horizontal = 16.dp), content = content)
    val end = remember(below) { PageCardEnd(below) }
    val corner = 12.dp * Otx.shapes.roundness
    Box((if (window.isNarrow) modifier else modifier.pageGaps(pageTopGap())).fillMaxSize().onPlaced { end.card = it }) {
        if (!isBlank) Box(
            Modifier.layout { measurable, constraints ->
                val placeable = measurable.measure(Constraints.fixed(constraints.maxWidth, end.height(this, constraints.maxHeight)))
                layout(constraints.maxWidth, 0) { placeable.place(0, 0) }
            }.cardBackground(if (window.isNarrow) RectangleShape else RoundedCornerShape(topStart = corner, topEnd = corner)),
        )
        CompositionLocalProvider(LocalPageCardEnd provides end) { Column(Modifier.fillMaxSize(), content = content) }
    }
}

/** Below the last thing in a card. */
internal val CARD_END = 16.dp

/** Where the card of a page ends, which is below the end of its list when that is in sight. */
@Stable
internal class PageCardEnd(private val below: Dp) {
    var card: LayoutCoordinates? = null
    private var list by mutableStateOf<LayoutCoordinates?>(null, neverEqualPolicy())
    private var grid by mutableStateOf<LazyGridState?>(null)

    private var gap = 0.dp

    private var height = 0
    private var heldHeight = 0
    /** How far the end has come from [heldHeight] to where the list ends. */
    private var progress by mutableFloatStateOf(1f)

    /** @param gap that the last row of cards leaves below itself, although none follows */
    fun follow(state: LazyGridState, at: LayoutCoordinates, gap: Dp) {
        grid = state
        this.gap = gap
        list = at
    }

    fun leave() {
        list = null
    }

    /** Leaves the end where it is, until [glide] or [release]. */
    fun hold() {
        heldHeight = height
        progress = 0f
    }

    suspend fun glide(durationMs: Int) = animate(0f, 1f, animationSpec = tween(durationMs)) { value, _ -> progress = value }

    fun release() {
        progress = 1f
    }

    fun height(density: Density, max: Int): Int {
        height = lerp(heldHeight.coerceAtMost(max), listEnd(density).coerceAtMost(max), progress)
        return height
    }

    private fun listEnd(density: Density): Int {
        val info = grid?.layoutInfo ?: return Int.MAX_VALUE
        val last = info.visibleItemsInfo.lastOrNull()?.takeIf { it.index == info.totalItemsCount - 1 } ?: return Int.MAX_VALUE
        val top = list?.takeIf { it.isAttached }?.let { list -> card?.takeIf { it.isAttached }?.localPositionOf(list)?.y } ?: return Int.MAX_VALUE
        // Cards beside each other can differ in height.
        val bottom = info.visibleItemsInfo.maxOf { it.offset.y + it.size.height }.coerceAtLeast(last.offset.y)
        return (top + bottom - info.viewportStartOffset).toInt() + with(density) { (below - gap).roundToPx() }
    }
}

internal val LocalPageCardEnd = staticCompositionLocalOf<PageCardEnd?> { null }

/**
 * The scrollbar of a page. On TVs, pages scroll along with the focus of the remote, and the bar would only lie in the
 * margin that TVs may cut off.
 */
@Composable
internal fun Modifier.pageScrollbar(state: LazyGridState): Modifier = if (LocalShellLayout.current.isTv) this else ftScrollbar(state)

@Composable
internal fun Modifier.pageScrollbar(state: LazyListState): Modifier = if (LocalShellLayout.current.isTv) this else ftScrollbar(state)

/** Between the window's bars and the first card. */
@Composable
internal fun pageTopGap(): Dp = if (LocalShellLayout.current.isTablet) 36.dp else 18.dp

/** Between the window's bars and the cards, which get no wider than most of the window, see `.routerView` in App.css. */
@Composable
internal fun Modifier.pageGaps(top: Dp = 0.dp): Modifier = pageGaps(Otx.window.width * 0.92f, top)

private fun Modifier.pageGaps(maxWidth: Dp, top: Dp) = layout { measurable, constraints ->
    val width = minOf(constraints.maxWidth - 2 * 10.dp.roundToPx(), maxWidth.roundToPx())
    val start = top.roundToPx()
    val card = measurable.measure(Constraints.fixed(width.coerceAtLeast(0), (constraints.maxHeight - start).coerceAtLeast(0)))
    layout(constraints.maxWidth, constraints.maxHeight) { card.place((constraints.maxWidth - width) / 2, start) }
}
