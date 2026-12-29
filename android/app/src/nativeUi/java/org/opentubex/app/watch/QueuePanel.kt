package org.opentubex.app.watch

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.rememberHaptics
import org.opentubex.app.items.Effects
import org.opentubex.app.items.act
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.WatchQueue
import org.opentubex.app.shell.rememberSlice
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

@Serializable
private data class QueueKey(val key: String)

@Serializable
private data class QueueMove(val key: String, val order: List<String>)

/** The videos that play next, whatever plays now. A tap plays one at once and takes it off the queue. */
@Composable
internal fun QueuePanel(ui: WatchUi, place: PanelPlace, onClose: (() -> Unit)?, modifier: Modifier = Modifier) {
    val queue = rememberSlice<PageInput, WatchQueue?>("queue.page", PageInput("queue"), null)
    val list = rememberItemList(queue?.list)
    val nothing = JsonObject(emptyMap())
    Column(modifier) {
        PanelHeader(
            t("Video.Queue"), "queue", place, onClose, detail = queue?.count,
            actions = if (queue == null) emptyList() else buildList {
                if (queue.canSave) add(PanelAction("playlist-add", t("Video.Save Queue to Playlist")) { Effects.call("queue.save", nothing, ui.navigator) })
                add(PanelAction("trash", t("Video.Clear Queue"), isNamed = true) { act("queue.clear", nothing) })
            },
        )
        if (list == null) return@Column
        val scroll = rememberLazyListState()
        val haptics = rememberHaptics()
        val showsMenus by rememberSetting("showQueueMenuButtons", true)
        FollowRows(list, scroll)
        val order = rememberDraggedOrder(list)
        val dragging = rememberReorderableLazyListState(scroll) { from, to ->
            order.move(from.key, to.key)
            haptics.tap()
        }
        LazyColumn(panelBody(place).ftScrollbar(scroll), scroll, contentPadding = PaddingValues(if (place == PanelPlace.Sheet) 8.dp else 16.dp, if (place == PanelPlace.Sheet) 24.dp else 8.dp, if (place == PanelPlace.Sheet) 8.dp else 16.dp, if (place == PanelPlace.Card) 16.dp else 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            items(list.count, key = { order.keyAt(it) }) { index ->
                val key = order.keyAt(index)
                ReorderableItem(dragging, key) { isDragged ->
                    PanelVideoRow(
                        ui, list, order.itemAt(index), isFirst = index == 0 || isDragged, isLast = index == list.count - 1 || isDragged,
                        Modifier.then(if (isDragged) Modifier.shadow(8.dp, Otx.shapes.largeIncreased).background(Otx.colors.card, Otx.shapes.largeIncreased) else Modifier), showsMenu = showsMenus, thumbnailWidth = panelThumbnailWidth(isShortDock(place)),
                        onOpen = { Effects.call("queue.play", QueueKey(it.key), ui.navigator); true },
                        handle = {
                            val title = order.itemAt(index)?.title.orEmpty()
                            MoveHandle(
                                t("Video.Reorder Queue Item", "title" to title), title, index, list.count, toEnds = false, { act("queue.move", QueueMove(key, order.put(key, it))) }, Modifier.size(48.dp),
                                drag = Modifier.draggableHandle(onDragStarted = { order.start(key) }, onDragStopped = { order.end()?.let { act("queue.move", QueueMove(key, it)) } }),
                            ) { FtIcon("bars", null, Modifier.size(iconSizeFor(14.sp)), Otx.colors.textSecondary) }
                        },
                    )
                }
            }
        }
    }
}
