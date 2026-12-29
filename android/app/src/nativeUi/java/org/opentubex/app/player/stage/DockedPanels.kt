package org.opentubex.app.player.stage

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.layout.layout
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import kotlin.math.abs
import kotlin.math.roundToInt
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FullscreenDockTheme
import org.opentubex.app.design.Otx
import org.opentubex.app.design.elevation
import org.opentubex.app.design.lineWidth
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.controls.NavigationKeys.takesNavigationKeys
import org.opentubex.app.shell.LocalShellLayout

private val HEADER = 52.dp
private val MIN_DOCK = 96.dp
private val GAP = 12.dp
internal val HEADER_FILL = Color(20, 20, 20, 133)
internal val HEADER_LINE = Color.White.copy(alpha = 0.1f)

/**
 * The fullscreen player with the panels of its page: beside it, one below the
 * other, or as a sheet under the video in portrait. The video takes the rest.
 */
@Composable
internal fun DockedLayout(handle: WatchHandle, isTv: Boolean, player: @Composable (hasDocks: Boolean) -> Unit) = BoxWithConstraints(Modifier.fillMaxSize()) {
    val docks = PlayerStage.docks
    val open = docks.open.filter { PlayerPanels[it] != null && isAvailable(it, handle) }
    val hasDocks = open.isNotEmpty()
    val duration = if (Otx.reducedMotion) 0 else 250
    if (PlayerStage.isPortrait && !isTv) {
        val full = maxHeight
        val sheet = full * 0.7f
        var dragged by remember { mutableFloatStateOf(0f) }
        val closesAt = with(LocalDensity.current) { 80.dp.toPx() }
        val height by animateDpAsState(if (hasDocks) full - sheet else full, tween(duration), label = "video")
        Box(Modifier.fillMaxWidth().height(height)) { player(hasDocks) }
        AnimatedVisibility(hasDocks, Modifier.align(Alignment.BottomCenter), enter = slideInVertically(tween(duration)) { it }, exit = slideOutVertically(tween(duration)) { it }) {
            var shown by remember { mutableStateOf(open.lastOrNull()) }
            if (open.isNotEmpty()) shown = open.last()
            val id = shown ?: return@AnimatedVisibility
            val header = remember(id) { DockHeader(isSheet = true) }
            FullscreenDockTheme {
                Column(
                    Modifier.fillMaxWidth().height(sheet).takesNavigationKeys(forPage = true).offset { IntOffset(0, dragged.roundToInt().coerceAtLeast(0)) }.clip(Otx.shapes.sheet).background(Otx.colors.card),
                ) {
                    PanelHeader(
                        handle, id, header, isSheet = true,
                        Modifier.draggable(
                            rememberDraggableState { dragged += it }, Orientation.Vertical,
                            onDragStopped = { velocity ->
                                if (dragged > closesAt || velocity > CLOSING_VELOCITY) docks.open.clear()
                                dragged = 0f
                            },
                        ),
                    ) { docks.open.remove(id) }
                    Box(Modifier.fillMaxSize().navigationBarsPadding()) { key(id) { PanelContent(handle, id, header) { docks.open.remove(id) } } }
                }
            }
        }
        return@BoxWithConstraints
    }

    val margin = LocalShellLayout.current.tvMargin
    val saved by rememberSetting("fullscreenDockWidth", 0)
    var picked by remember { mutableStateOf<Float?>(null) }
    val full = maxWidth
    val usual = (full * 0.4f).coerceIn(260.dp, 440.dp)
    val width = (picked?.dp ?: if (saved > 0) saved.dp else usual).coerceIn(260.dp, maxOf(260.dp, full * 0.7f))
    val density = LocalDensity.current
    val shownWidth by animateDpAsState(if (hasDocks) width else 0.dp, tween(if (picked != null) 0 else duration), label = "dock")
    Row(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxHeight()) { player(hasDocks) }
        Box(Modifier.width(shownWidth).fillMaxHeight().clipToBounds().takesNavigationKeys(forPage = true).onFocusChanged { handle.model.controls.tv.isOnPanel = it.hasFocus }) {
            androidx.compose.animation.AnimatedVisibility(hasDocks, enter = slideInHorizontally(tween(duration)) { it }, exit = slideOutHorizontally(tween(duration)) { it }) {
                Row(Modifier.wrapContentWidth(Alignment.Start, unbounded = true).width(width).fillMaxHeight().windowInsetsPadding(WindowInsets.displayCutout.union(WindowInsets.statusBars).only(WindowInsetsSides.End + WindowInsetsSides.Vertical))) {
                    val label = t("Video.Player.Resize dock width")
                    Box(
                        Modifier.width(12.dp).fillMaxHeight().semantics { contentDescription = label }.draggable(
                            rememberDraggableState { change -> picked = (width.value - with(density) { change.toDp().value }).coerceIn(260f, maxOf(260f, full.value * 0.7f)) }, Orientation.Horizontal,
                            onDragStopped = {
                                picked?.let { Settings.update("fullscreenDockWidth", it.roundToInt()) }
                                picked = null
                            },
                        ),
                    )
                    FullscreenDockTheme { Panels(handle, open, Modifier.weight(1f).padding(end = 12.dp + margin.calculateEndPadding(LocalLayoutDirection.current), top = 12.dp + margin.calculateTopPadding(), bottom = 12.dp + margin.calculateBottomPadding())) }
                }
            }
        }
    }
}

/** In pixels per second. */
private const val CLOSING_VELOCITY = 1200

/** What a panel shows can go away with the next video, while the panel stays chosen. */
private fun isAvailable(id: String, handle: WatchHandle): Boolean {
    val panels = handle.model.offers.panels
    return when (id) {
        "transcript" -> panels.transcript
        "sponsorBlock" -> panels.sponsorBlock
        "liveChat" -> panels.chat
        "comments" -> panels.comments
        "playlist" -> panels.playlist
        "queue" -> panels.queue > 0
        "chapters" -> handle.model.chapters.isNotEmpty()
        else -> true
    }
}

/** The open panels below each other, whose dividers move. Dragging a header moves its panel, and a double tap collapses it. */
@Composable
private fun Panels(handle: WatchHandle, open: List<String>, modifier: Modifier) = BoxWithConstraints(modifier.fillMaxHeight()) {
    val docks = PlayerStage.docks
    val space = maxHeight - GAP * (open.size - 1)
    // Those that no longer fit show as their headers only, the first ones first.
    val fitting = maxOf(1, ((space - HEADER * open.size) / (MIN_DOCK - HEADER / 2)).toInt()).coerceAtMost(open.size)
    val expanded = open.filterNot(docks.collapsed::contains).ifEmpty { open.takeLast(1) }.takeLast(fitting)
    val density = LocalDensity.current
    val available = space - HEADER * (open.size - expanded.size)
    fun heights() = panelHeights(expanded.associateWith { docks.weights[it] ?: 1f }, available)
    val shown = heights()
    fun height(id: String) = shown[id] ?: HEADER
    var isResizing by remember { mutableStateOf(false) }
    var dragged by remember { mutableStateOf<String?>(null) }
    var moved by remember { mutableFloatStateOf(0f) }
    Column(Modifier.fillMaxSize()) {
        open.forEachIndexed { index, id ->
            key(id) {
                if (index > 0) {
                    val above = open[index - 1]
                    val label = t("Video.Player.Resize dock")
                    Box(
                        Modifier.fillMaxWidth().height(GAP).semantics { contentDescription = label }.draggable(
                            rememberDraggableState { change ->
                                if (above !in expanded || id !in expanded) return@rememberDraggableState
                                // Several moves can come before the panels are measured again.
                                val now = heights()
                                val first = now[above] ?: return@rememberDraggableState
                                val second = now[id] ?: return@rememberDraggableState
                                if (first + second < MIN_DOCK * 2) return@rememberDraggableState
                                val next = (first + with(density) { change.toDp() }).coerceIn(MIN_DOCK, first + second - MIN_DOCK)
                                for ((panel, height) in now + mapOf(above to next, id to first + second - next)) docks.weights[panel] = height / available * now.size
                            },
                            Orientation.Vertical, onDragStarted = { isResizing = true }, onDragStopped = { isResizing = false },
                        ),
                    )
                }
                val height by animateDpAsState(height(id), if (isResizing) snap() else tween(if (Otx.reducedMotion) 0 else 250), label = "panel")
                val isDragged = dragged == id
                val header = remember { DockHeader(isSheet = false) }
                Column(
                    Modifier.zIndex(if (isDragged) 1f else 0f).fillMaxWidth().graphicsLayer { if (isDragged) translationY = moved }.height(height)
                        .elevation(Elevation.Dock, Otx.shapes.medium)
                        .clip(Otx.shapes.medium).background(Otx.colors.token("fullscreen-dock-bg", Otx.colors.card)).border(lineWidth(1.dp), Otx.colors.pressed, Otx.shapes.medium),
                ) {
                    PanelHeader(
                        handle, id, header, isSheet = false,
                        Modifier.pointerInput(id) { detectTapGestures(onDoubleTap = { docks.toggleCollapsed(id) }) }.draggable(
                            rememberDraggableState { change ->
                                moved += change
                                val isDown = moved > 0
                                val other = open.getOrNull(open.indexOf(id) + if (isDown) 1 else -1) ?: return@rememberDraggableState
                                val way = with(density) { (height(other) + GAP).toPx() }
                                if (abs(moved) <= way / 2) return@rememberDraggableState
                                moved -= if (isDown) way else -way
                                docks.move(id, isAfter = isDown, other)
                            },
                            Orientation.Vertical, enabled = open.size > 1,
                            onDragStarted = { moved = 0f; dragged = id },
                            onDragStopped = { dragged = null },
                        ),
                    ) { docks.open.remove(id) }
                    // A collapsed one keeps its content for the header, which comes from there, but gives it no place.
                    Box(if (id in expanded) Modifier.fillMaxSize() else Modifier.layout { _, _ -> layout(0, 0) {} }) { PanelContent(handle, id, header) { docks.open.remove(id) } }
                }
            }
        }
    }
}

/** Shares the height by the weights of the panels. None gets lower than it can be dragged, also after there is less room than there was then. */
internal fun panelHeights(weights: Map<String, Float>, available: Dp): Map<String, Dp> {
    val least = minOf(MIN_DOCK, available / weights.size)
    val lowest = HashSet<String>()
    while (true) {
        val others = weights - lowest
        val room = available - least * lowest.size
        val total = others.values.sum()
        val heights = others.mapValues { room * (it.value / total) }
        if (!lowest.addAll(heights.filterValues { it < least }.keys)) return weights.mapValues { heights[it.key] ?: least }
    }
}

@Composable
private fun PanelContent(handle: WatchHandle, id: String, header: DockHeader, onClose: () -> Unit) =
    CompositionLocalProvider(LocalDockHeader provides header) { PlayerPanels[id]?.content?.invoke(handle, onClose) }

@Composable
private fun PanelHeader(handle: WatchHandle, id: String, header: DockHeader, isSheet: Boolean, modifier: Modifier, onClose: () -> Unit) {
    val panel = PlayerPanels[id] ?: return
    // Beside the video, a darker strip sets it apart from the glass below.
    val strip = if (isSheet) Modifier else Modifier.background(HEADER_FILL).drawBehind { drawRect(HEADER_LINE, Offset(0f, size.height - 1.dp.toPx()), Size(size.width, 1.dp.toPx())) }
    Box(modifier.fillMaxWidth().height(if (isSheet) 64.dp else HEADER).then(strip)) {
        if (isSheet) Box(Modifier.align(Alignment.TopCenter).padding(top = 5.dp).size(32.dp, 4.dp).clip(RoundedCornerShape(2.dp)).background(Otx.colors.textSecondary.copy(alpha = 0.5f)))
        // A panel that loads has no header yet.
        header.content?.let { return@Box Box(Modifier.fillMaxSize().padding(top = if (isSheet) 6.dp else 0.dp), Alignment.Center) { it() } }
        Row(Modifier.fillMaxSize().padding(start = 16.dp, end = 8.dp, top = if (isSheet) 6.dp else 0.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(panel.title(handle), Modifier.weight(1f).semantics { heading() }, Otx.colors.text, style = Otx.type.panelTitle.copy(fontSize = 18.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
            panel.actions(handle)
            FtIconButton("xmark", t("Close"), onClose, size = if (isSheet) 48.dp else 36.dp, iconSize = if (isSheet) 24.dp else 20.dp)
        }
    }
}
