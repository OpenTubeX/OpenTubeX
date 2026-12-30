package org.opentubex.app.watch

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.put
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtLoadingMore
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.rememberHaptics
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.items.ItemList
import org.opentubex.app.items.cards.CompactLook
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.model.ListInfo
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.overlays.ShellOverlays
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

@Serializable
private data class PlaylistState(
    val title: String = "",
    val channelId: String? = null,
    val channelName: String? = null,
    val route: String? = null,
    val loading: Boolean = false,
    val loadingMore: Boolean = false,
    val hasMore: Boolean = false,
    val failed: Boolean = false,
    val total: Int = 0,
    val currentIndex: Int = -1,
    /** Of the video that plays, which moves with it while the core does not have the new order yet. */
    val currentKey: String? = null,
    /** The place of the video in the whole playlist, from 1. */
    val position: Int = 0,
    val unavailableCount: Int = 0,
    val loop: Boolean = false,
    val shuffle: Boolean = false,
    val reverse: Boolean = false,
    val canReorder: Boolean = false,
    val removeWatchedPrompt: String? = null,
    val list: ListInfo? = null,
)

@Serializable
private data class LoadedIndex(val index: Int? = null)

/** The playlist that plays, with the video that plays in view. */
@Composable
internal fun PlaylistPanel(ui: WatchUi, place: PanelPlace, onClose: (() -> Unit)?, modifier: Modifier = Modifier) {
    val state = rememberWatchSlice<PlaylistState>(ui, "watchPlaylist.state")
    val scope = rememberCoroutineScope()
    val scroll = rememberLazyListState()
    var isCollapsed by rememberSaveable { mutableStateOf(false) }
    if (state == null || state.loading) return Column(modifier) {
        PanelHeader(state?.title?.ifEmpty { null } ?: t("Playlist.Playlist"), "list", place, onClose)
        Box(Modifier.fillMaxWidth().padding(24.dp), Alignment.Center) { FtLoader() }
    }
    val tint = if (place == PanelPlace.Sheet) Color.Unspecified else Otx.colors.textTertiary
    val modes = listOfNotNull(
        PanelAction("retweet", t("Video.Loop Playlist"), isActive = state.loop, activeLook = ActiveLook.Tint, tint = tint) { ui.run("watchPlaylist.toggleLoop") },
        PanelAction("shuffle", t("Video.Shuffle Playlist"), isActive = state.shuffle, activeLook = ActiveLook.Tint, tint = tint) { ui.run("watchPlaylist.toggleShuffle") },
        PanelAction("right-left", t("Video.Reverse Playlist"), isActive = state.reverse, activeLook = ActiveLook.Tint, tint = tint) { ui.run("watchPlaylist.toggleReverse") },
        state.removeWatchedPrompt?.let { question -> PanelAction("eye-slash", t("User Playlists.Remove Watched Videos"), tint = tint) { askToRemoveWatched(ui, question) } },
    )
    val link = state.route?.let { pageLink(it, state.title) }
    Column(if (isCollapsed && place == PanelPlace.Card) Modifier.fillMaxWidth() else modifier) {
        if (place == PanelPlace.Card) {
            PanelHeader(state.title, "list", place, onClose = null, link = link, actions = listOf(
                PanelAction(if (isCollapsed) "angle-down" else "angle-up", t(if (isCollapsed) "Video.Expand Playlist" else "Video.Collapse Playlist")) { isCollapsed = !isCollapsed },
            ))
        } else {
            PanelHeader(state.title, "list", place, onClose, actions = if (place == PanelPlace.Sheet) modes else emptyList(), link = link, closeLabel = t("Playlist.Close Playlist"), wraps = true)
        }
        val isNarrow = Otx.window.width <= 600.dp || Otx.window.height <= 600.dp
        val isShortDock = isShortDock(place)
        val channel = state.channelName?.takeUnless { it.isEmpty() || isCollapsed || isShortDock }
        // Sheets have no room to spare, and their rows are numbered.
        val position = if (state.position > 0 && place != PanelPlace.Sheet && !isNarrow) "${state.position} / ${state.total}" else null
        if (channel != null || position != null) Row(Modifier.fillMaxWidth().padding(16.dp, if (place == PanelPlace.Sheet) 11.dp else 6.dp, 16.dp, if (place == PanelPlace.Sheet) 0.dp else 6.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            if (channel != null) {
                Text(
                    channel, Modifier.weight(1f, fill = false).then(state.channelId?.let { Modifier.clip(Otx.shapes.small).clickableLink(pageLink("/channel/$it", channel)) } ?: Modifier),
                    maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plain.copy(fontSize = 15.sp).userText(),
                )
            }
            if (position != null) Text(position, color = Otx.colors.textTertiary, maxLines = 1, style = Otx.type.supporting.tabular())
        }
        if (isCollapsed && place == PanelPlace.Card) return@Column
        if (place != PanelPlace.Sheet) {
            if (!isNarrow || place == PanelPlace.Card) ProgressBar(state) { position ->
                scope.launch { ui.ask<LoadedIndex>("watchPlaylist.loadUntil") { put("position", position) }?.index?.let { scroll.center(it, animated = false) } }
            }
            Row(Modifier.padding(horizontal = if (isShortDock) 8.dp else 10.dp, vertical = if (isShortDock) 4.dp else 0.dp)) {
                for (mode in modes) HeaderButton(mode, Otx.window.touchTarget, iconSizeFor(20.sp))
            }
        }
        val list = rememberItemList(state.list) ?: return@Column
        Videos(ui, state, list, scroll, isShortDock, top = if (place == PanelPlace.Sheet && channel == null) 11.dp else 0.dp, Modifier.weight(1f))
        if (state.unavailableCount > 0) Text(
            tCount("Video.Playlist.Unavailable videos are hidden", state.unavailableCount.toLong()), Modifier.padding(16.dp), style = Otx.type.plain,
        )
        // The card of a sheet ends before its edge.
        if (place == PanelPlace.Sheet) Spacer(Modifier.height(8.dp))
    }
}

private fun askToRemoveWatched(ui: WatchUi, question: String) = ShellOverlays.prompt(
    t("User Playlists.Remove Watched Videos"), question,
    listOf(PromptButton(t("Yes, Delete"), "trash", destructive = true) { ui.run("watchPlaylist.removeWatched") }, PromptButton(t("Cancel"), "xmark")),
)

/** How far the playlist is. A tap shows that part of it. */
@Composable
private fun ProgressBar(state: PlaylistState, onPick: (Int) -> Unit) {
    val total by rememberUpdatedState(state.total)
    Box(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).height(12.dp).clip(Otx.shapes.full).background(Otx.colors.text.copy(alpha = 0.12f))
            .pointerInput(Unit) { detectTapGestures { tap -> if (total > 0) onPick((tap.x / size.width * total).toInt().coerceIn(0, total - 1) + 1) } },
    ) {
        if (state.total > 0) Box(Modifier.fillMaxWidth((state.position.toFloat() / state.total).coerceIn(0f, 1f)).fillMaxHeight().background(Otx.colors.primary))
    }
}

@Composable
private fun Videos(ui: WatchUi, state: PlaylistState, list: ItemList, scroll: LazyListState, isShort: Boolean, top: Dp, modifier: Modifier) = Box(modifier.fillMaxWidth()) {
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    val follow = rememberPlaybackFollow(scroll, state.currentIndex)
    FollowRows(list, scroll)
    val order = rememberDraggedOrder(list)
    val showsMenus by rememberSetting("showWatchPlaylistMenuButtons", true)
    val dragging = rememberReorderableLazyListState(scroll) { from, to ->
        order.move(from.key, to.key)
        haptics.tap()
    }
    LazyColumn(Modifier.fillMaxSize().ftScrollbar(scroll) { if (it) follow.leave() }, scroll, contentPadding = (if (isShort) 8.dp else 16.dp).let { PaddingValues(it, top, it, maxOf(16.dp, follow.syncSpace)) }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        items(list.count, key = { order.keyAt(it) }) { index ->
            val key = order.keyAt(index)
            val item = order.itemAt(index)
            val isCurrent = key == state.currentKey
            ReorderableItem(dragging, key, enabled = state.canReorder) { isDragged ->
                PanelVideoRow(
                    ui, list, item?.copy(position = index + 1), isFirst = index == 0 || isDragged, isLast = index == list.count - 1 || isDragged,
                    Modifier.then(if (isDragged) Modifier.shadow(8.dp, Otx.shapes.largeIncreased).background(Otx.colors.card, Otx.shapes.largeIncreased) else Modifier), isCurrent = isCurrent, thumbnailWidth = panelThumbnailWidth(isShort), look = if (isShort) CompactLook.Panel else CompactLook.Playlist,
                    // Videos of the user's own playlists have more to do than others.
                    showsMenu = showsMenus && item?.playlistItemId != null,
                    handle = {
                        if (!state.canReorder) return@PanelVideoRow RowMark(isCurrent, canMove = false)
                        val title = item?.title.orEmpty()
                        fun drop(place: Int) {
                            val id = item?.playlistItemId ?: return
                            ui.run("watchPlaylist.drop") { put("playlistItemId", id); put("index", place) }
                        }
                        MoveHandle(
                            t("Video.Reorder Queue Item", "title" to title), title, index, list.count, toEnds = true,
                            { place ->
                                order.put(key, place)
                                drop(place)
                                follow.leave()
                                scope.launch { scroll.center(place, animated = false) }
                            },
                            drag = Modifier.draggableHandle(onDragStarted = { order.start(key) }, onDragStopped = { order.end()?.let { drop(it.indexOf(key)) } }),
                        ) { RowMark(isCurrent, canMove = true) }
                    },
                )
            }
        }
        if (state.hasMore || state.loadingMore) item("more") {
            LaunchedEffect(list.count) { if (!state.failed) ui.run("watchPlaylist.more") }
            if (state.failed) Box(Modifier.fillMaxWidth().padding(8.dp), Alignment.Center) { FtButton(t("User Playlists.SinglePlaylistView.Retry"), { ui.run("watchPlaylist.more") }, icon = "arrows-rotate") }
            else FtLoadingMore()
        }
    }
    val isInView by remember(scroll, state.currentIndex) { derivedStateOf { state.currentIndex < 0 || scroll.layoutInfo.visibleItemsInfo.any { it.index == state.currentIndex } } }
    SyncButton(follow, isShown = !follow.isFollowing && !isInView, t("Playlist.Jump to Current Video"), "location-crosshairs")
}

/** Stands before the video that plays, and before the others where the user can move them. */
@Composable
private fun RowMark(isCurrent: Boolean, canMove: Boolean) = Box(Modifier.size(30.dp, 48.dp), Alignment.Center) {
    if (isCurrent || canMove) FtIcon(if (isCurrent) "play" else "bars", null, Modifier.size(iconSizeFor(14.sp)), Otx.colors.textTertiary)
}
