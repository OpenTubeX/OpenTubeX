package org.opentubex.app.watch

import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * Keeps the entry that plays in the middle of a list. Scrolling by hand stops
 * that until the user asks for it again.
 */
@Stable
internal class PlaybackFollow(val list: LazyListState) {
    var isFollowing by mutableStateOf(true)
    var index by mutableIntStateOf(-1)
    /** Not while the list shows something else, such as what a search found. */
    internal var isEnabled by mutableStateOf(true)
    /** Follows the font size. */
    internal var syncButtonHeight by mutableStateOf(SYNC_BUTTON_MIN_HEIGHT)
    /** For the end of the list, so that its last entry can scroll up past the [SyncButton]. */
    val syncSpace: Dp get() = if (isFollowing || !isEnabled) 0.dp else syncButtonHeight + SYNC_BUTTON_INSET * 2
    private var hasAligned = false

    /** Shows the entry that plays from now on, wherever it moves to. */
    suspend fun run() = snapshotFlow { Triple(isFollowing && isEnabled, index, list.layoutInfo.viewportSize.height > 0) }.collectLatest { (follows, index, isLaidOut) ->
        if (!follows || index < 0 || !isLaidOut) return@collectLatest
        // The first time, and across more than a screen, it jumps.
        list.center(index, animated = hasAligned && list.isNear(index))
        hasAligned = true
    }

    /** The user moves the list, with a finger on it or on its scrollbar, which can also be in a pause between two entries. */
    fun leave() {
        if (isEnabled && (list.canScrollBackward || list.canScrollForward)) isFollowing = false
    }
}

/** @param index of the entry that plays, -1 while none does */
@Composable
internal fun rememberPlaybackFollow(list: LazyListState, index: Int, isEnabled: Boolean = true): PlaybackFollow {
    val follow = remember(list) { PlaybackFollow(list) }
    SideEffect {
        follow.index = index
        follow.isEnabled = isEnabled
    }
    LaunchedEffect(follow) { follow.run() }
    LaunchedEffect(follow) {
        list.interactionSource.interactions.collect { if (it is DragInteraction.Start) follow.leave() }
    }
    return follow
}

/**
 * Keeps a chat at its newest messages. Scrolling leaves them until the user lets
 * go at the end, also if newer ones have arrived below it meanwhile, see
 * useLiveChatList.js.
 */
@Stable
internal class ChatFollow(val list: LazyListState) {
    var isFollowing by mutableStateOf(true)
        private set
    /** At the end, there is nothing to go back to. */
    val offersReturn: Boolean get() = !isFollowing && list.canScrollForward

    private var isBarHeld by mutableStateOf(false)
    /** This class never scrolls the list itself, but only asks for its place in the next layout. */
    private val isHeld: Boolean get() = isBarHeld || list.isScrollInProgress
    /** The newest message when the held list was last at its end, and where that message ended. Old ones can go meanwhile. */
    private var heldEnd: Pair<Any, Int>? = null

    fun holdBar(isHeld: Boolean) {
        isBarHeld = isHeld
    }

    fun returnToEnd() {
        isFollowing = true
        showEnd(list.layoutInfo.totalItemsCount)
    }

    /** For new messages, before they are laid out, so that the list never shows them out of place. */
    fun showEnd(messages: Int) {
        // Further than a message can be high, as the last one would otherwise only show its beginning.
        if (messages > 0) list.requestScrollToItem(messages - 1, END_OFFSET)
    }

    suspend fun run() = coroutineScope {
        // Messages also grow while they show, such as with their translation.
        launch { snapshotFlow { isFollowing && !isHeld && list.canScrollForward }.collect { if (it) showEnd(list.layoutInfo.totalItemsCount) } }
        snapshotFlow { isHeld to list.canScrollForward }.collect { (isHeld, canScrollForward) ->
            if (isHeld) {
                if (canScrollForward || list.canScrollBackward) isFollowing = false
                if (!canScrollForward) heldEnd = newest()
            } else {
                if (!canScrollForward || isAtHeldEnd()) isFollowing = true
                heldEnd = null
            }
        }
    }

    private fun newest() = list.layoutInfo.visibleItemsInfo.lastOrNull()?.let { it.key to it.offset + it.size }

    /** Whether the list still shows the end that was held, and not older messages. */
    private fun isAtHeldEnd(): Boolean {
        val (key, end) = heldEnd ?: return false
        return list.layoutInfo.visibleItemsInfo.any { it.key == key && it.offset + it.size <= end + 1 }
    }

    private companion object {
        const val END_OFFSET = 1_000_000
    }
}

@Composable
internal fun rememberChatFollow(list: LazyListState, messages: Int, newest: String?): ChatFollow {
    val follow = remember(list) { ChatFollow(list) }
    LaunchedEffect(follow) { follow.run() }
    if (follow.isFollowing) remember(newest) { follow.showEnd(messages) }
    return follow
}

private fun LazyListState.isNear(index: Int): Boolean {
    val visible = layoutInfo.visibleItemsInfo
    if (visible.isEmpty()) return false
    return abs(index - visible[visible.size / 2].index) <= visible.size * 3 / 2
}

/** Scrolls an entry into the middle of the list. */
internal suspend fun LazyListState.center(index: Int, animated: Boolean) {
    if (index >= layoutInfo.totalItemsCount) snapshotFlow { layoutInfo.totalItemsCount }.first { it > index }
    val size = layoutInfo.visibleItemsInfo.find { it.index == index }?.size ?: layoutInfo.visibleItemsInfo.maxOfOrNull { it.size } ?: 0
    // Not between the paddings, as the last layout can still have the room for the sync button, which goes when the list follows again.
    val offset = -((layoutInfo.viewportSize.height - size) / 2 - layoutInfo.beforeContentPadding).coerceAtLeast(0)
    try {
        if (animated) animateScrollToItem(index, offset) else scrollToItem(index, offset)
    } catch (interrupted: CancellationException) {
        // The user's finger took over, which must not end what follows the video.
        if (!isScrollInProgress) throw interrupted
    }
}
