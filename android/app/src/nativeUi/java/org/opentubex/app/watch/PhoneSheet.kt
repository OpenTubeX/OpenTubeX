package org.opentubex.app.watch

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.dismiss
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.opentubex.app.design.BarLevel
import org.opentubex.app.design.BehindSystemBars
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.Otx
import org.opentubex.app.design.OtxMotion
import org.opentubex.app.design.elevation
import org.opentubex.app.design.keyFocusArea
import org.opentubex.app.design.ownCardGlow
import org.opentubex.app.design.usesKeys
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.PageSheetSlot
import org.opentubex.app.shell.keys.FocusReturn

private const val HIDDEN = 0f
private const val RESTING = 1f
private const val EXPANDED = 2f

/** Where a sheet is: hidden, resting below the player, or expanded over it, and anywhere between. */
@Stable
internal class PhoneSheetState(private val scope: CoroutineScope) {
    var position by mutableFloatStateOf(HIDDEN)
    var windowHeight by mutableFloatStateOf(0f)
    /** The lower edge of the player, at which the sheet rests. */
    var restingTop by mutableFloatStateOf(0f)
    var expandedTop by mutableFloatStateOf(0f)
    private var start = RESTING
    private var motion: Job? = null
    /** Whether it goes away, so that the next panel has to open it again. */
    val isClosing get() = start == HIDDEN

    /** Whether the sheet has two places to rest. In low windows it always covers the player. */
    val canExpand get() = restingTop - expandedTop > 1f

    fun top(at: Float = position): Float =
        if (at <= RESTING) lerp(windowHeight, restingTop, at) else lerp(restingTop, expandedTop, at - RESTING)

    fun drag(delta: Float): Float {
        motion?.cancel()
        val from = top()
        val to = (from + delta).coerceIn(if (canExpand) expandedTop else restingTop, windowHeight)
        position = if (to >= restingTop) RESTING * (windowHeight - to) / (windowHeight - restingTop).coerceAtLeast(1f)
        else RESTING + (restingTop - to) / (restingTop - expandedTop)
        return to - from
    }

    /** Gives way a little to the gesture of Back. */
    fun preview(progress: Float) {
        motion?.cancel()
        position = lerp(start, HIDDEN, progress * 0.15f)
    }

    /** Returns to where it rests, or goes on leaving if something closed it. */
    fun rest() = settle(start)

    /** Settles where the finger let go. The distances are those of FtMobileSheet.vue. */
    fun release(velocity: Float, density: Density, onClose: () -> Unit) = with(density) {
        val moved = top() - top(start)
        val flicks = velocity > 600.dp.toPx() && moved > 20.dp.toPx()
        when {
            flicks || (start == RESTING && moved > 80.dp.toPx()) -> onClose()
            start == EXPANDED && moved > 80.dp.toPx() -> settle(RESTING)
            start == RESTING && moved < -60.dp.toPx() && canExpand -> settle(EXPANDED)
            else -> rest()
        }
    }

    fun settle(target: Float) {
        start = target
        moveTo(target, OtxMotion.defaultEffects())
    }

    suspend fun open() {
        start = RESTING
        moveTo(RESTING, tween(350, easing = OtxMotion.sheetEasing)).join()
    }

    suspend fun hide() {
        start = HIDDEN
        moveTo(HIDDEN, tween(250, easing = OtxMotion.sheetEasing)).join()
    }

    private fun moveTo(target: Float, spec: AnimationSpec<Float>): Job {
        motion?.cancel()
        return scope.launch { animate(position, target, animationSpec = spec) { value, _ -> position = value } }.also { motion = it }
    }
}

/**
 * The sheet that shows the panels of a video on phones. The page above stays
 * usable, so that the video can be paused or sought while reading.
 *
 * @param panel what it shows, null closes it
 * @param places where the panels were left
 * @param playerBottom the lower edge of the player in the window
 * @param minTopShare how much of the window between the system's bars stays free above it, as over a Short that fills the page
 */
@Composable
internal fun BoxScope.PhoneSheet(
    panel: WatchPanel?,
    places: SaveableStateHolder,
    title: (WatchPanel) -> String,
    playerBottom: () -> Float,
    onClose: () -> Unit,
    minTopShare: Float = 0f,
    /** What the panels are about. While it stays the same, they open again where they were left. */
    subject: String? = null,
    content: @Composable (WatchPanel) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val state = remember { PhoneSheetState(scope) }
    var shown by remember { mutableStateOf(panel) }
    var opener by remember { mutableStateOf<FocusReturn?>(null) }
    LaunchedEffect(panel) {
        if (panel != null) {
            val isOpen = shown != null && state.position > 0f
            if (!isOpen) opener = FocusReturn.now()
            shown = panel
            if (!isOpen || state.isClosing || state.position < RESTING) state.open()
        } else if (shown != null) {
            state.hide()
            shown = null
            opener?.giveBack()
        }
    }
    val current = shown ?: return
    val close by rememberUpdatedState(onClose)
    val density = LocalDensity.current
    val isLow = Otx.window.height <= 600.dp
    val statusBar = with(density) { WindowInsets.safeDrawing.only(WindowInsetsSides.Top).asPaddingValues().calculateTopPadding().toPx() }
    val navigationBar = with(density) { WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding().toPx() }

    PageSheetSlot.Announce(panel != null)
    PredictiveBackHandler(enabled = panel != null) { events ->
        try {
            events.collect { event -> state.preview(event.progress) }
            close()
        } catch (cancelled: CancellationException) {
            state.rest()
            throw cancelled
        }
    }

    val colors = Otx.colors
    val shape = Otx.shapes.sheet
    if (panel != null && navigationBar > 0f) BehindSystemBars(BarLevel.PageSheet, bottom = colors.card)
    val pull = remember(state, density) { SheetPull(state, density) { close() } }
    val drag = Modifier.draggable(
        rememberDraggableState { state.drag(it) }, Orientation.Vertical, enabled = panel != null,
        onDragStopped = { velocity -> state.release(velocity, density) { close() } },
    )
    Box(
        Modifier
            .fillMaxSize()
            .layout { measurable, constraints ->
                state.windowHeight = constraints.maxHeight.toFloat()
                state.expandedTop = statusBar + (constraints.maxHeight - statusBar - navigationBar) * minTopShare
                state.restingTop = (if (isLow || minTopShare > 0f) state.expandedTop else playerBottom()).coerceAtMost(constraints.maxHeight * 0.8f).coerceAtLeast(state.expandedTop)
                val top = state.top()
                // While it comes and goes it keeps its size, so that its content is laid out only once.
                val height = (constraints.maxHeight - minOf(top, state.restingTop)).roundToInt().coerceAtLeast(0)
                val placeable = measurable.measure(Constraints.fixed(constraints.maxWidth, height))
                layout(constraints.maxWidth, constraints.maxHeight) { placeable.place(0, top.roundToInt()) }
            }
            .elevation(Elevation.Sheet, shape)
            .clip(shape)
            .background(colors.card)
            // A remote would lose its way behind the sheet, while a keyboard still reaches the page above it.
            .keyFocusArea(current, traps = LocalShellLayout.current.isTv)
            // Taps between its parts must not reach the page.
            .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { if (!it.isConsumed && it.pressed != it.previousPressed) it.consume() } } }
            .semantics {
                paneTitle = title(current)
                dismiss { close(); true }
            },
    ) {
        var headerHeight by remember { mutableIntStateOf(0) }
        // Some have cards of their own, and the playlists have none.
        if (current != WatchPanel.Description && current != WatchPanel.Metadata && current != WatchPanel.Save) PanelCard(if (current == WatchPanel.Playlist) 8.dp else 0.dp) { headerHeight }
        val margin = LocalShellLayout.current.tvMargin
        val direction = LocalLayoutDirection.current
        Column(
            Modifier.fillMaxWidth().padding(start = margin.calculateStartPadding(direction), end = margin.calculateEndPadding(direction), bottom = margin.calculateBottomPadding())
                .windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime).union(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))),
        ) {
            CompositionLocalProvider(LocalPanelDrag provides drag.onSizeChanged { headerHeight = it.height }) {
                // Keys scroll to what they reach, which must not drag it down.
                Box(Modifier.weight(1f).then(if (usesKeys()) Modifier else Modifier.nestedScroll(pull))) { places.SaveableStateProvider("$subject/${current.id}") { content(current) } }
            }
        }
    }
}

/** Below the header of a sheet, its panel is a card of its own. It keeps its size when the keyboard covers a part. */
@Composable
private fun BoxScope.PanelCard(margin: Dp, headerHeight: () -> Int) = Box(
    Modifier.matchParentSize().windowInsetsPadding(WindowInsets.navigationBars).layout { measurable, constraints ->
        val top = headerHeight()
        val card = measurable.measure(Constraints.fixed(constraints.maxWidth, (constraints.maxHeight - top).coerceAtLeast(0)))
        layout(constraints.maxWidth, constraints.maxHeight) { card.place(0, top) }
    }.padding(margin).ownCardGlow(Otx.shapes.medium),
)

/** Pulling down a list that is at its top moves the sheet. Scrolling back to the top does not, or it would close the sheet by accident. */
private class SheetPull(private val state: PhoneSheetState, private val density: Density, private val onClose: () -> Unit) : NestedScrollConnection {
    private var isPulling = false
    private var hasScrolled = false

    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset =
        if (isPulling && available.y < 0f) Offset(0f, state.drag(available.y)) else Offset.Zero

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        if (source != NestedScrollSource.UserInput) return Offset.Zero
        if (!isPulling && consumed.y != 0f) hasScrolled = true
        if (available.y <= 0f || hasScrolled) return Offset.Zero
        isPulling = true
        return Offset(0f, state.drag(available.y))
    }

    override suspend fun onPreFling(available: Velocity): Velocity {
        hasScrolled = false
        if (!isPulling) return Velocity.Zero
        isPulling = false
        state.release(available.y, density, onClose)
        return available
    }
}
