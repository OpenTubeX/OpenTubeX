package org.opentubex.app.items

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.floor
import kotlinx.coroutines.launch
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.Otx
import org.opentubex.app.model.ListItem
import org.opentubex.app.shell.LocalShellLayout

private val TV_TILE = 208.dp
private val ARROW = 44.dp

/**
 * A row of a list's entries. It shows as many as fit, and turns to the others
 * by its arrows or a swipe. On TVs it scrolls with the focus instead.
 *
 * @param label names the row for its arrows
 * @param itemWidth the least width of an entry
 * @param limit the most entries it shows of a long list
 */
@Composable
fun ItemShelf(
    list: ItemList,
    label: String,
    modifier: Modifier = Modifier,
    itemWidth: Dp = 260.dp,
    gap: Dp = 12.dp,
    limit: Int = Int.MAX_VALUE,
    item: @Composable (ListItem) -> Unit,
) {
    val count = minOf(list.count, limit)
    if (count == 0) return
    if (LocalShellLayout.current.isTv) {
        val row = rememberLazyListState()
        LaunchedEffect(row, list) {
            snapshotFlow { row.layoutInfo.visibleItemsInfo }.collect { if (it.isNotEmpty()) list.shows(it.first().index, it.last().index) }
        }
        LazyRow(modifier.fillMaxWidth(), row, contentPadding = PaddingValues(vertical = 16.dp), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            items(count, { "${list.id}:${list.key(it)}" }) { index -> Box(Modifier.width(TV_TILE)) { list[index]?.let { item(it) } } }
        }
        return
    }
    BoxWithConstraints(modifier.fillMaxWidth()) {
        fun capacity(width: Dp) = maxOf(1, floor((width + gap) / (itemWidth + gap)).toInt())
        val all = capacity(maxWidth)
        if (count <= all) {
            LaunchedEffect(list, count) { list.shows(0, count - 1) }
            return@BoxWithConstraints ShelfPage(list, 0 until count, count, gap, item)
        }
        val perPage = capacity(maxWidth - (ARROW + 8.dp) * 2)
        val pages = (count + perPage - 1) / perPage
        val pager = rememberPagerState { pages }
        val scope = rememberCoroutineScope()
        val reducedMotion = Otx.reducedMotion
        // Its entries load like those of a page that scrolls.
        LaunchedEffect(pager, list, perPage, count) {
            snapshotFlow { pager.currentPage }.collect { list.shows(it * perPage, minOf((it + 1) * perPage, count) - 1) }
        }
        fun turn(by: Int) = scope.launch {
            val page = (pager.targetPage + by).coerceIn(0, pages - 1)
            if (reducedMotion) pager.scrollToPage(page) else pager.animateScrollToPage(page)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            FtIconButton("angle-left", t("Home Page.Previous shelf page", "section" to label), { turn(-1) }, Modifier.size(ARROW), size = ARROW, enabled = pager.currentPage > 0)
            HorizontalPager(pager, Modifier.weight(1f), pageSpacing = gap, verticalAlignment = Alignment.Top) { page ->
                ShelfPage(list, page * perPage until minOf((page + 1) * perPage, count), perPage, gap, item)
            }
            FtIconButton("angle-right", t("Home Page.Next shelf page", "section" to label), { turn(1) }, Modifier.size(ARROW), size = ARROW, enabled = pager.currentPage < pages - 1)
        }
    }
}

private fun ItemList.shows(first: Int, last: Int) {
    firstVisible = first
    lastVisible = last
}

@Composable
private fun ShelfPage(list: ItemList, shown: IntRange, columns: Int, gap: Dp, item: @Composable (ListItem) -> Unit) = Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
    for (index in shown) Box(Modifier.weight(1f)) { list[index]?.let { item(it) } }
    // The last page keeps the width of its entries.
    repeat(columns - shown.count()) { Box(Modifier.weight(1f)) }
}
