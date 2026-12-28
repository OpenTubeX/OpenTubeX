package org.opentubex.app.shell.keys

import androidx.compose.runtime.Composable
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.AndroidUiDispatcher
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.toSize
import kotlin.math.abs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.opentubex.app.items.hasModifier
import org.opentubex.app.shell.LocalShellLayout

/** Whether the card of a page's list opens a video. */
private val Tile = SemanticsPropertyKey<Boolean>("Tile")
/** A card of a page's list that is still on its way from the core. */
private val LoadingTile = SemanticsPropertyKey<Unit>("LoadingTile")
/** What moves such a card with the keys. */
private val TileHandle = SemanticsPropertyKey<Unit>("TileHandle")
/** Lies over the start of the page. */
private val CoversStart = SemanticsPropertyKey<Unit>("CoversStart")
private const val TOLERANCE = 2f
/** Longer would take the focus from where the user has gone meanwhile. */
private const val LOAD_LIMIT_MS = 1_000L

private val scope = CoroutineScope(SupervisorJob() + AndroidUiDispatcher.Main)
private var search: Job? = null

internal fun Modifier.tile(isVideo: Boolean): Modifier = semantics { this[Tile] = isVideo }

internal fun Modifier.tileHandle(): Modifier = semantics { this[TileHandle] = Unit }

internal fun Modifier.loadingTile(): Modifier = semantics { this[LoadingTile] = Unit }

internal fun Modifier.coversPageStart(): Modifier = semantics { this[CoversStart] = Unit }

/**
 * Focuses the first video that is fully in view, from where the arrow keys move on, or else the closest one.
 * Pages without videos use their other cards. See focusFirstVisibleVideo in src/renderer/helpers/tileNavigation.js.
 */
internal fun focusFirstVideo() {
    search?.cancel()
    search = scope.launch {
        // Right after a jump, the page is still on its way, and what it jumps to can take a moment to load.
        KeyScroller.finish()
        // A card that the jump left far behind has lost the focus by now.
        val before = ShownControls.focused()?.id
        withTimeoutOrNull(LOAD_LIMIT_MS) {
            while (ShownControls.focused()?.id == before && !focusFirstShownVideo()) withFrameNanos {}
        }
    }
}

/** @return false while the one to focus still loads */
private fun focusFirstShownVideo(): Boolean {
    val view = ShownControls.view ?: return true
    val nodes = ShownControls.merged()
    val page = ShownControls.mainScroller()?.boundsInRoot?.top ?: 0f
    val top = maxOf(page, nodes.filter { CoversStart in it.config }.maxOfOrNull { it.boundsInRoot.bottom } ?: 0f) - TOLERANCE
    val bottom = (nodes.filter { CoversPage in it.config && !it.boundsInRoot.isEmpty }.minOfOrNull { it.boundsInRoot.top } ?: view.height.toFloat()) + TOLERANCE
    fun SemanticsNode.isInView() = this.top >= top && this.top + size.height <= bottom
    val cards = nodes.tiles { it.isLoading || SemanticsActions.RequestFocus in it.config }
    // Without those that load, the closest video would be one above them, which scrolls back to it.
    val tiles = cards.filter { if (it.isLoading) it.isInView() else it.config[Tile] }.ifEmpty { cards }
    val target = tiles.find { it.isInView() } ?: tiles.find { it.top + it.size.height > top } ?: tiles.lastOrNull() ?: return true
    if (target.isLoading) return false
    // Letters with a modifier leave the window in touch mode, in which cards take no focus.
    if (view.isInTouchMode) view.requestFocusFromTouch()
    target.requestFocus()
    return true
}

/**
 * Lets the arrow keys go from card to card, past the headings and buttons between the rows of a page. Left and right
 * follow the order of the cards, from one row to the next. On a TV and for a gamepad, every direction leads to what lies there.
 * See findAdjacentTileIndex in src/renderer/helpers/tileNavigation.js.
 */
@Composable
internal fun Modifier.tileKeys(): Modifier {
    if (LocalShellLayout.current.isTv) return this
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    return onKeyEvent { event ->
        if (event.type != KeyEventType.KeyDown || event.hasModifier || event.nativeKeyEvent.isFromGamepad) return@onKeyEvent false
        val step = when (event.key) {
            Key.DirectionLeft -> if (isRtl) 1 else -1
            Key.DirectionRight -> if (isRtl) -1 else 1
            Key.DirectionUp, Key.DirectionDown -> 0
            else -> return@onKeyEvent false
        }
        val tiles = ShownControls.merged().tiles()
        val index = tiles.indexOfFirst { it.config.getOrNull(SemanticsProperties.Focused) == true }
        if (index < 0) return@onKeyEvent false
        val target = if (step == 0) tiles.inNextRow(tiles[index].place, isDown = event.key == Key.DirectionDown) else tiles.getOrNull(index + step)
        target?.requestFocus() == true
    }
}

/** Whether the arrow keys can go from a card to the next one, or to the one before. */
internal fun SemanticsNode.hasTileBeside(isForward: Boolean): Boolean {
    val tiles = ShownControls.merged().tiles()
    return tiles.indexOfFirst { it.id == id }.let { it >= 0 && it != if (isForward) tiles.lastIndex else 0 }
}

/**
 * Goes on to the first or last card of the row that a card with the focus is in, or from handle to handle. A row that a
 * list has only just laid out can lack the others, and the card with the focus is that one already then.
 */
internal fun focusEndOfRow(isLast: Boolean) {
    val controls = ShownControls.merged()
    val from = controls.find { it.config.getOrNull(SemanticsProperties.Focused) == true } ?: return
    val alike = if (from.isTile) controls.tiles() else if (TileHandle in from.config) controls.shownInOrder { TileHandle in it.config } else return
    val row = alike.filter { abs(it.top - from.top) <= TOLERANCE }
    (if (isLast) row.last() else row.first()).requestFocus()
}

private fun List<SemanticsNode>.inNextRow(from: Rect, isDown: Boolean): SemanticsNode? {
    val beyond = filter { if (isDown) it.top >= from.bottom - TOLERANCE else it.place.bottom <= from.top + TOLERANCE }
    val row = (if (isDown) beyond.minOfOrNull { it.top } else beyond.maxOfOrNull { it.top }) ?: return null
    return beyond.filter { abs(it.top - row) <= TOLERANCE }.minByOrNull { abs(it.place.center.x - from.center.x) }
}

/** The cards in reading order. */
private fun List<SemanticsNode>.tiles(accepts: (SemanticsNode) -> Boolean = { SemanticsActions.RequestFocus in it.config }): List<SemanticsNode> =
    shownInOrder { (it.isTile || it.isLoading) && accepts(it) }

/** Without those of a shelf's other pages. */
private fun List<SemanticsNode>.shownInOrder(accepts: (SemanticsNode) -> Boolean): List<SemanticsNode> {
    val width = ShownControls.view?.width ?: 0
    return filter { accepts(it) && it.place.right > 0 && it.place.left < width }
        .sortedWith(compareBy(SemanticsNode::top, { if (it.layoutInfo.layoutDirection == LayoutDirection.Rtl) -it.place.right else it.place.left }))
}

private fun SemanticsNode.requestFocus() = config.getOrNull(SemanticsActions.RequestFocus)?.action?.invoke() == true

/** A link to a page, unlike the buttons around it. */
internal val SemanticsNode.isTile get() = Tile in config

private val SemanticsNode.isLoading get() = LoadingTile in config

private val SemanticsNode.place get() = Rect(positionInRoot, size.toSize())

private val SemanticsNode.top get() = positionInRoot.y
