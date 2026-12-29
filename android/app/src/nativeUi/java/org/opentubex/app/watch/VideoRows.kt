package org.opentubex.app.watch

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.key
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ShimmerHost
import org.opentubex.app.design.SkeletonLine
import org.opentubex.app.design.shimmer
import org.opentubex.app.items.ItemList
import org.opentubex.app.items.cards.CompactLook
import org.opentubex.app.items.cards.CompactRow
import org.opentubex.app.items.moveKeys
import org.opentubex.app.model.ItemTarget
import org.opentubex.app.model.ListItem
import org.opentubex.app.shell.LocalShellLayout

/** Loads the parts of [list] that [state] shows, which start [before] entries down the column with [perRow] of them in each. */
@Composable
internal fun FollowRows(list: ItemList, state: LazyListState, before: Int = 0, perRow: Int = 1) = LaunchedEffect(list, state, before, perRow) {
    snapshotFlow { state.layoutInfo.visibleItemsInfo.let { (it.firstOrNull()?.index ?: 0) to (it.lastOrNull()?.index ?: -1) } to list.count }.collect { (visible, count) ->
        val first = (visible.first - before) * perRow
        val last = (visible.second - before + 1) * perRow - 1
        if (last >= 0 && first < count) {
            list.firstVisible = first.coerceAtLeast(0)
            list.lastVisible = last.coerceAtMost(count - 1)
        }
        list.endIsNear = last >= count - 4
    }
}

/** A list whose order the user is changing. What was dropped stays where it is until the core has the new order. */
internal class DraggedOrder(private val list: ItemList) {
    private var order by mutableStateOf<List<String>?>(null)
    var dragged by mutableStateOf<String?>(null)
        private set

    private val loaded get() = List(list.count) { list[it]?.key ?: "loading:$it" }

    fun keyAt(index: Int): String = order?.getOrNull(index) ?: list[index]?.key ?: "loading:$index"

    fun itemAt(index: Int): ListItem? {
        val key = order?.getOrNull(index) ?: return list[index]
        return list.items.find { it.key == key }
    }

    fun start(key: String) {
        dragged = key
        order = loaded
    }

    fun move(from: Any, to: Any) {
        val current = order ?: loaded
        val start = current.indexOf(from)
        val end = current.indexOf(to)
        if (start < 0 || end < 0) return
        order = current.toMutableList().apply { add(end, removeAt(start)) }
    }

    /** Puts a row somewhere else without a drag, and returns the new order. */
    fun put(key: String, index: Int): List<String> {
        start(key)
        move(key, keyAt(index))
        return checkNotNull(order).also { dragged = null }
    }

    /** Hands over the new order, null when nothing moved. */
    fun end(): List<String>? {
        dragged = null
        return order?.takeIf { it != loaded }.also { if (it == null) order = null }
    }

    /** The core's order counts again, as it has changed or taken the new one. */
    fun settle() {
        if (dragged == null) order = null
    }
}

/** The order while dragging, which ends with the next change of the list. */
@Composable
internal fun rememberDraggedOrder(list: ItemList): DraggedOrder {
    val order = remember(list) { DraggedOrder(list) }
    LaunchedEffect(order) { snapshotFlow { list.items.map(ListItem::key) }.collect { order.settle() } }
    return order
}

/** A video in a panel, in the look of rows that belong together. */
@Composable
internal fun PanelVideoRow(
    ui: WatchUi,
    list: ItemList,
    item: ListItem?,
    isFirst: Boolean,
    isLast: Boolean,
    modifier: Modifier = Modifier,
    isCurrent: Boolean = false,
    thumbnailWidth: Dp = 133.dp,
    look: CompactLook = CompactLook.Panel,
    showsMenu: Boolean = false,
    onOpen: ((ListItem) -> Boolean)? = null,
    /** Stands beside the card, so that holding it does not open the card's menu. */
    handle: @Composable () -> Unit,
) = Row(modifier.segment(isFirst, isLast, isCurrent, clips = !LocalShellLayout.current.isTv).heightIn(min = if (thumbnailWidth < 100.dp) 78.dp else 95.dp), verticalAlignment = Alignment.CenterVertically) {
    if (item == null) return@Row VideoRowSkeleton(
        // As high as a row with a title of two lines, so that the list keeps its place once they are loaded.
        thumbnailWidth, Modifier.padding(6.dp).heightIn(min = if (look == CompactLook.Playlist) 98.dp else 0.dp),
    )
    handle()
    CompactRow(
        item, ui.items, Modifier.weight(1f).padding(vertical = if (look == CompactLook.Panel && thumbnailWidth > 100.dp) 4.dp else 0.dp), list = list.id, thumbnailWidth = thumbnailWidth, corner = SEGMENT_CORNER, look = look, onOpen = onOpen,
        trailing = if (!showsMenu) null else ({ FtIconButton("ellipsis-vertical", t("Video.More Options"), { ui.items.openMenu(ItemTarget(list.id, item.key)) }, iconSize = 20.dp) }),
    )
}

/**
 * Stands before a row that the user can move: by dragging [drag], with the arrow
 * keys, and with the actions of a screen reader, which hears where the row went.
 *
 * @param onMove gets the row's new place
 */
@Composable
internal fun MoveHandle(label: String, title: String, index: Int, count: Int, toEnds: Boolean, onMove: (Int) -> Unit, modifier: Modifier = Modifier, drag: Modifier, content: @Composable () -> Unit) {
    val view = LocalView.current
    fun moveTo(place: Int) {
        if (place == index) return
        val message = when {
            place < 0 -> t("Video.Queue Item Cannot Move Up", "title" to title, "total" to count)
            place >= count -> t("Video.Queue Item Cannot Move Down", "title" to title, "total" to count)
            else -> t("Video.Queue Item Moved", "title" to title, "position" to place + 1, "total" to count)
        }
        if (place in 0 until count) onMove(place)
        @Suppress("DEPRECATION")
        view.announceForAccessibility(message)
    }
    Box(modifier.then(drag).moveKeys(label, index, count, 12.dp * Otx.shapes.roundness, toEnds, ::moveTo), Alignment.Center) { content() }
}

@Composable
internal fun VideoRowSkeleton(thumbnailWidth: Dp, modifier: Modifier = Modifier) = ShimmerHost {
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(thumbnailWidth).aspectRatio(16f / 9).shimmer(Otx.shapes.medium))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            SkeletonLine(share = 0.9f)
            Spacer(Modifier.height(10.dp))
            SkeletonLine(share = 0.6f)
        }
    }
}
