package org.opentubex.app.items

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.LazyGridItemScope
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.input.key.key
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.rememberHaptics
import org.opentubex.app.model.ListItem
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.ReorderableLazyGridState
import sh.calvin.reorderable.rememberReorderableLazyGridState

/**
 * Lets the entries of a list be put into another order, by dragging their
 * handles, with the arrow keys while a handle has the focus, or with the
 * actions of a screen reader. The list shows the new order at once.
 *
 * @param onMoved gets the entry, its new place, and the keys of all loaded entries in their new order
 */
class ItemReorder(val onMoved: (key: String, index: Int, order: List<String>) -> Unit)

@Composable
internal fun rememberDragging(grid: LazyGridState, padding: PaddingValues, entries: () -> List<ItemGridScope.Entry>): ReorderableLazyGridState {
    val haptics = rememberHaptics()
    // The bars above the page cover its end, where a drag has to scroll too.
    return rememberReorderableLazyGridState(grid, PaddingValues(bottom = padding.calculateBottomPadding())) { from, to ->
        val list = entries().firstNotNullOfOrNull { entry -> (entry as? ItemGridScope.Cards)?.list?.takeIf { entry.reorder != null && it.owns(from.key) && it.owns(to.key) } }
            ?: return@rememberReorderableLazyGridState
        val start = list.indexOf(list.entryKey(from.key))
        val end = list.indexOf(list.entryKey(to.key))
        if (start < 0 || end < 0) return@rememberReorderableLazyGridState
        list.move(start, end)
        haptics.tap()
    }
}

/** The grid names its cells after their list and entry. */
private fun ItemList.owns(key: Any) = key is String && key.startsWith("$id:")
private fun ItemList.entryKey(key: Any) = (key as String).removePrefix("$id:")

/** Scrolls only when the cell at [index] is not in view as a whole. */
private suspend fun LazyGridState.scrollToShow(index: Int) {
    val cell = layoutInfo.visibleItemsInfo.find { it.index == index }
    if (cell == null || cell.offset.y < 0 || cell.offset.y + cell.size.height > layoutInfo.viewportEndOffset - layoutInfo.afterContentPadding) scrollToItem(index)
}

/** A card with a handle: above it in a grid, and before it in rows. */
@Composable
internal fun LazyGridItemScope.Movable(
    grid: LazyGridState,
    dragging: ReorderableLazyGridState,
    list: ItemList,
    item: ListItem,
    index: Int,
    count: Int,
    reorder: ItemReorder,
    layout: ItemLayout,
    entrance: Modifier,
    content: @Composable () -> Unit,
) = ReorderableItem(dragging, "${list.id}:${item.key}", animateItemModifier = entrance) { isDragging ->
    val haptics = rememberHaptics()
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val moved by rememberUpdatedState(reorder.onMoved)
    val started = remember(list) { IntArray(1) }
    fun finish() {
        val place = list.indexOf(item.key)
        if (place >= 0 && place != started[0]) {
            moved(item.key, place, list.items.map(ListItem::key))
            @Suppress("DEPRECATION")
            view.announceForAccessibility(t("Video.Queue Item Moved", "title" to item.title, "position" to place + 1, "total" to list.count))
        }
        list.endMove()
    }
    fun moveTo(wanted: Int) {
        val place = list.indexOf(item.key)
        if (place < 0 || wanted !in 0 until list.count) return
        val step = if (wanted > place) 1 else -1
        var target = place
        // As far as the list is here.
        while (target != wanted && list[target + step] != null) target += step
        if (target == place) return
        val cell = grid.layoutInfo.visibleItemsInfo.find { it.key == "${list.id}:${item.key}" }?.index
        started[0] = place
        list.startMove()
        list.move(place, target)
        finish()
        if (cell != null) scope.launch { grid.scrollToShow(cell + target - place) }
    }
    val handle = @Composable { size: Modifier ->
        Box(
            size
                .draggableHandle(
                    onDragStarted = {
                        started[0] = list.indexOf(item.key)
                        list.startMove()
                        haptics.tap()
                    },
                    onDragStopped = { finish() },
                )
                .moveKeys("${t("User Playlists.Reorder Hint")}: ${item.title}", index, list.count, 12.dp * Otx.shapes.roundness, toEnds = true, onMove = ::moveTo),
            Alignment.Center,
        ) { FtIcon("bars", null, Modifier.size(20.dp), Otx.colors.textTertiary) }
    }
    val lift by animateDpAsState(if (isDragging) 8.dp else 0.dp, label = "lift")
    val shape = Otx.shapes.large
    val lifted = if (lift > 0.dp) Modifier.shadow(lift, shape).background(Otx.colors.card, shape) else Modifier
    // In a grid, the handles lie between the rows of cards.
    val rowSteps = if (layout.view == ItemView.List) 1 else 2
    Cell(index, layout, Modifier.wrapsRows(index, count, layout.columns, rowSteps)) {
        if (layout.view == ItemView.List) {
            Row(lifted.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                handle(Modifier.width(44.dp).height(56.dp))
                Box(Modifier.weight(1f)) { content() }
            }
        } else {
            Column(lifted.fillMaxWidth().padding(top = 2.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                handle(Modifier.fillMaxWidth().height(44.dp))
                content()
            }
        }
    }
}
