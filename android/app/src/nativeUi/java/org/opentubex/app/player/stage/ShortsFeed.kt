package org.opentubex.app.player.stage

import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.AndroidUiDispatcher
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.design.InterfaceMotion
import org.opentubex.app.design.OtxMotion
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.menu.Screenshots
import org.opentubex.app.player.model.NeighborShort
import org.opentubex.app.player.model.PlayerModel

/**
 * Moves through a feed of Shorts. A swipe brings in the Short before or after
 * the current one, which shows the frame it stopped at, or its thumbnail, until
 * its video plays.
 */
@Stable
class ShortsFeed internal constructor(private val model: PlayerModel) {
    /** With the clock of the display. The Short that a swipe opens replaces the page that started it. */
    private val scope = CoroutineScope(SupervisorJob() + AndroidUiDispatcher.Main + Dispatchers.Main.immediate)
    internal val shorts get() = model.offers.shorts
    val hasPrevious: Boolean get() = shorts?.previous != null
    val hasNext: Boolean get() = shorts?.next != null

    /** How far the finger moved the Short, in pixels. */
    internal var offset by mutableFloatStateOf(0f)
        private set
    internal var height by mutableFloatStateOf(1f)
    /** The Short that is on its way in, and covers the player until the page has it. */
    internal var incoming: NeighborShort? by mutableStateOf(null)
        private set
    /** One swipe moves one Short. */
    internal var isLocked by mutableStateOf(false)
        private set
    private var moving: Job? = null

    internal fun drag(delta: Float) {
        if (isLocked) return
        moving?.cancel()
        val next = offset + delta
        // At the ends of the feed the Short only gives way a little.
        offset = if (if (next < 0) hasNext else hasPrevious) next.coerceIn(-height, height) else offset + delta * 0.25f
    }

    internal fun release(threshold: Float) {
        if (abs(offset) < threshold || !go(if (offset < 0) 1 else -1)) moving = scope.launch(InterfaceMotion) { settle(0f) }
    }

    /** Opens the next Short, or with -1 the previous one. Returns false when there is none, or one is on its way. */
    fun go(step: Int): Boolean {
        val target = (if (step > 0) shorts?.next else shorts?.previous) ?: return false
        if (isLocked) return false
        isLocked = true
        moving?.cancel()
        moving = scope.launch(InterfaceMotion) {
            launch { Frames.keep(model) }
            settle(-step * height)
            incoming = target
            model.handle.action("navigateShort", buildJsonObject { put("offset", step) })
            // It comes back when the page does not follow.
            delay(ANSWER_MS)
            incoming = null
            settle(0f)
            isLocked = false
        }
        return true
    }

    private suspend fun settle(target: Float) = animate(offset, target, animationSpec = tween(SETTLE_MS, easing = OtxMotion.sheetEasing)) { value, _ -> offset = value }

    /** The page shows another Short. Its picture stays until it has loaded. */
    internal suspend fun onOpened() {
        moving?.cancel()
        offset = 0f
        try {
            delay(LOCK_MS)
        } finally {
            // Also when fullscreen closes meanwhile, as nothing else would end it.
            isLocked = false
        }
    }

    internal fun onLoaded() {
        incoming = null
    }

    /** The pictures that the last Shorts stopped at, as many as the WebView interface keeps players for. */
    internal object Frames {
        private const val MAX = 4
        private const val MAX_SIDE = 960
        private val order = ArrayDeque<String>()
        private val frames = mutableStateMapOf<String, ImageBitmap>()

        operator fun get(videoId: String): ImageBitmap? = frames[videoId]

        suspend fun keep(model: PlayerModel) {
            val videoId = model.page.videoId
            val state = model.controller.state.value
            val size = state.video ?: return
            if (!model.isCurrent || !state.hasFirstFrame || state.videoId != videoId) return
            val scale = minOf(1f, MAX_SIDE.toFloat() / maxOf(size.width, size.height))
            val picture = Screenshots.capture(PlayerState.VideoSize((size.width * scale).toInt(), (size.height * scale).toInt())) ?: return
            order -= videoId
            order += videoId
            frames[videoId] = picture.asImageBitmap()
            while (order.size > MAX) frames -= order.removeFirst()
        }

        fun clear() {
            order.clear()
            frames.clear()
        }
    }

    private companion object {
        const val SETTLE_MS = 220
        const val LOCK_MS = 300L
        const val ANSWER_MS = 3_000L
    }
}

/**
 * A swipe or the wheel over this opens the Short after the current one, or the one before it.
 *
 * @param isSwipeable false beside an open panel, where only the wheel still does it
 */
@Composable
internal fun Modifier.shortsSwipe(feed: ShortsFeed, isSwipeable: Boolean): Modifier {
    val threshold = with(LocalDensity.current) { 50.dp.toPx() }
    val scope = rememberCoroutineScope()
    return draggable(rememberDraggableState(feed::drag), Orientation.Vertical, isSwipeable && !feed.isLocked, onDragStopped = { feed.release(threshold) })
        .pointerInput(feed) {
            awaitPointerEventScope {
                while (true) {
                    val event = awaitPointerEvent()
                    val change = event.changes.firstOrNull { !it.isConsumed } ?: continue
                    if (event.type != PointerEventType.Scroll || abs(change.scrollDelta.y) < WHEEL_STEP) continue
                    change.consume()
                    scope.launch { feed.go(if (change.scrollDelta.y > 0) 1 else -1) }
                }
            }
        }
}

/**
 * The current Short, with its neighbors while a [shortsSwipe] moves it.
 *
 * @param isFullscreen whether this fills the window, over the one of the page
 */
@Composable
internal fun ShortsFeedView(model: PlayerModel, isFullscreen: Boolean, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val feed = model.shortsFeed
    val page = model.offers
    var height by remember { mutableFloatStateOf(1f) }
    // The page is still there behind the window, where a swipe goes further.
    val isInFront = isFullscreen == (model.isCurrent && PlayerStage.place == PlayerStage.Place.Fullscreen)
    LaunchedEffect(isInFront, height) { if (isInFront) feed.height = height }
    LaunchedEffect(page.videoId) { feed.onOpened() }
    LaunchedEffect(page.videoId, page.loading) { if (!page.loading && feed.incoming?.videoId == page.videoId) feed.onLoaded() }
    Box(modifier.clipToBounds().background(Color.Black).onSizeChanged { height = it.height.toFloat().coerceAtLeast(1f) }) {
        Box(Modifier.fillMaxSize().offset { IntOffset(0, feed.offset.roundToInt()) }, content = content)
        val neighbors = listOfNotNull(feed.shorts?.previous?.let { it to -1 }, feed.shorts?.next?.let { it to 1 })
        // The page has moved on to it, but its player has nothing to show yet.
        val opened = feed.incoming?.takeIf { short -> neighbors.none { it.first.videoId == short.videoId } }
        // Always there, so that their pictures have loaded by the time a finger brings them in. One that has come in is the same picture still.
        for ((short, side) in neighbors + listOfNotNull(opened?.let { it to 0 })) key(short.videoId) {
            ShortPicture(short, Modifier.offset { IntOffset(0, if (side == 0) 0 else (feed.offset + side * height).roundToInt()) })
        }
    }
}

@Composable
private fun ShortPicture(short: NeighborShort, modifier: Modifier = Modifier) = Box(modifier.fillMaxSize().background(Color.Black)) {
    val frame = ShortsFeed.Frames[short.videoId]
    if (frame != null) Image(frame, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    else if (short.thumbnail != null) ItemImage(short.thumbnail, Modifier.fillMaxSize())
}

/** Keeps the wheel over this from [shortsSwipe], also once nothing in here scrolls any further. */
internal fun Modifier.keepsWheel(): Modifier = pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) awaitPointerEvent().takeIf { it.type == PointerEventType.Scroll }?.changes?.forEach(PointerInputChange::consume)
    }
}

private const val WHEEL_STEP = 0.5f
