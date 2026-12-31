package org.opentubex.app.browse

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.design.Otx
import org.opentubex.app.design.cardBackground
import org.opentubex.app.items.CARD_END
import org.opentubex.app.items.ItemGridScope
import org.opentubex.app.items.ItemScroll
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.pageGaps
import org.opentubex.app.items.pageTopGap
import org.opentubex.app.shell.LocalShellLayout

/** Marks the item between two cards. The first [end] of it still belongs to the one above, the last [start] to the one below. */
private data class SectionGap(val end: Dp, val start: Dp)

/** Whether the sections of a page are cards of their own, as wide windows have room beside them. */
@Composable
internal fun showsSectionCards(): Boolean = !Otx.window.isNarrow && !LocalShellLayout.current.isTv

/**
 * Ends a card, and starts the next one after some [space].
 *
 * @param start the room above the content of the next card, for thumbnails, which have little of their own
 */
internal fun ItemGridScope.sectionGap(id: String, end: Dp = CARD_END, space: Dp = 20.dp, start: Dp = 0.dp) =
    item("section-gap:$id", SectionGap(end, start)) { Spacer(Modifier.height(end + space + start)) }

/**
 * A page with a card for its header and one for what it lists, where windows have room beside them, and with a single
 * one elsewhere. The content separates them with a [sectionGap].
 *
 * @param isBlank leaves out the cards, for a page that shows nothing
 * @param content gets the space above the first card, which scrolls away with it
 */
@Composable
internal fun HeaderCards(scroll: ItemScroll, isBlank: Boolean = false, content: @Composable (top: Dp) -> Unit) =
    if (showsSectionCards()) SectionCards(scroll, isBlank) { content(pageTopGap()) } else PageCard(isBlank = isBlank) { content(0.dp) }

/** A list whose sections are cards, see [sectionGap]. One list, so that only what is on screen exists. */
@Composable
private fun SectionCards(scroll: ItemScroll, isBlank: Boolean, content: @Composable () -> Unit) = Box(Modifier.pageGaps().clipToBounds()) {
    val grid = scroll.grid
    val density = LocalDensity.current
    val count by remember(grid, density) { derivedStateOf { cardsOf(grid, density, 0f).size } }
    val shape = RoundedCornerShape(12.dp * Otx.shapes.roundness)
    if (!isBlank) repeat(count) { index ->
        Box(
            Modifier.layout { measurable, constraints ->
                val card = cardsOf(grid, density, 24.dp.toPx()).getOrNull(index)
                val height = card?.let { it.endInclusive - it.start }?.toInt()?.coerceAtLeast(0) ?: 0
                val placeable = measurable.measure(Constraints.fixed(constraints.maxWidth, height))
                layout(constraints.maxWidth, 0) { if (card != null) placeable.place(0, card.start.toInt()) }
            }.cardBackground(shape),
        )
    }
    content()
}

/** Where the cards on screen begin and end. Those that go on out of view reach past its edges by [beyond]. */
private fun cardsOf(grid: LazyGridState, density: Density, beyond: Float): List<ClosedFloatingPointRange<Float>> {
    val info = grid.layoutInfo
    val top = -info.viewportStartOffset
    val cards = ArrayList<ClosedFloatingPointRange<Float>>()
    var start: Float? = null
    var room = 0f
    var last = 0f
    for (item in info.visibleItemsInfo) {
        val offset = (item.offset.y + top).toFloat()
        val gap = item.contentType as? SectionGap
        if (gap != null) {
            // The gap can be the first thing on screen, below a card of which only the end shows.
            cards += (start ?: -beyond)..(offset + with(density) { gap.end.toPx() })
            start = null
            room = with(density) { gap.start.toPx() }
        } else {
            if (start == null) start = if (item.index == 0 || cards.isNotEmpty()) offset - room else -beyond
            // Cards beside each other can differ in height.
            last = maxOf(last, offset + item.size.height)
        }
    }
    start?.let { cards += it..if (info.visibleItemsInfo.last().index == info.totalItemsCount - 1) last + with(density) { CARD_END.toPx() } else last + beyond }
    return cards
}
