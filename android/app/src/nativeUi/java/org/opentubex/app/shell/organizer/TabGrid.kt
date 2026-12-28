package org.opentubex.app.shell.organizer

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.combinedClickable
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import org.opentubex.app.core.t
import org.opentubex.app.design.Otx
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.follow
import org.opentubex.app.shell.ShellActions
import org.opentubex.app.shell.SyncDevice
import org.opentubex.app.shell.TabDetails
import org.opentubex.app.shell.overlays.OverlayLayer
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabSession
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.tabs.shownTitle
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.ShellType
import org.opentubex.app.shell.ui.lightHaptic
import org.opentubex.app.shell.ui.roundness
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyGridState

/** The open tabs that the search [found]. Holding a card opens its menu, and moving on from there drags it to another place. */
@Composable
internal fun TabGrid(session: TabSession, found: List<Tab>, details: Map<String, TabDetails>, devices: List<SyncDevice>?, padding: PaddingValues) {
    val grid = rememberLazyGridState()
    val query = Organizer.query
    // Cards change places while one is dragged, and the tabs follow at its end.
    // Not anew for a title that loads, which would put the card back.
    var order by remember(session.tabs.map { it.id to it.isPinned }) { mutableStateOf<List<String>?>(null) }
    val shown = order?.mapNotNull(session::tab) ?: found
    val reorder = rememberReorderableLazyGridState(grid) { from, to ->
        val current = (order?.mapNotNull(session::tab) ?: session.tabs).toMutableList()
        val source = current.indexOfFirst { it.id == from.key }
        val target = current.indexOfFirst { it.id == to.key }
        // Pinned tabs stay before the others.
        if (source == -1 || target == -1 || current[source].isPinned != current[target].isPinned) return@rememberReorderableLazyGridState
        current.add(target, current.removeAt(source))
        order = current.map(Tab::id)
    }
    // The handles keep the callbacks that they began with, from before the tabs changed.
    val release by rememberUpdatedState { id: String ->
        val index = order?.indexOf(id)
        val moves = index != null && TabStore.move(id, index)
        if (!moves) order = null
        moves
    }
    LaunchedEffect(Unit) {
        // The shown tab's card is in view when the organizer opens, as the page shrinks into it.
        val index = session.tabs.indexOfFirst { it.id == session.activeTabId }
        val info = snapshotFlow { grid.layoutInfo }.first { it.totalItemsCount > 0 }
        if (info.visibleItemsInfo.none { it.index == index && it.offset.y + it.size.height <= info.viewportEndOffset }) grid.scrollToItem(index)
    }
    LaunchedEffect(query) { if (query.isNotEmpty()) grid.scrollToItem(0) }
    if (shown.isEmpty()) {
        Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.TopCenter) {
            Text(t("Tab Organizer.No Open Results"), style = ShellType.body, color = Otx.colors.textSecondary)
        }
        return
    }
    // Holding opens the menu at once. A finger that moves on wants to drag the card instead.
    var heldMenu by remember { mutableStateOf<OverlayLayer?>(null) }
    LazyVerticalGrid(
        GridCells.Adaptive(144.dp),
        Modifier.fillMaxSize().closesWhenMoved({ heldMenu }) { heldMenu = null },
        state = grid,
        contentPadding = padding,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        items(shown, key = Tab::id, contentType = { "tab" }) { tab ->
            ReorderableItem(reorder, key = tab.id, animateItemModifier = Modifier.animateItem(placementSpec = ShellMotion.settle(160))) { isDragging ->
                val view = LocalView.current
                GridCard(
                    tab, details[tab.id], devices,
                    isActive = tab.id == session.activeTabId && !Organizer.isSelecting,
                    isDragging = isDragging,
                    onHold = { heldMenu = it },
                    handle = if (query.isNotEmpty() || Organizer.isSelecting) null else { onStart ->
                        Modifier.longPressDraggableHandle(
                            onDragStarted = {
                                view.lightHaptic()
                                onStart()
                            },
                            onDragStopped = { if (release(tab.id)) view.lightHaptic() },
                        )
                    },
                )
            }
        }
    }
}

/** Watches the finger on the grid, which stays in place while a card follows it. */
internal fun Modifier.closesWhenMoved(menu: () -> OverlayLayer?, onDone: () -> Unit) = pointerInput(Unit) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        var last = down.position
        var heldAt: Offset? = null
        while (true) {
            val change = awaitPointerEvent(PointerEventPass.Initial).changes.find { it.id == down.id } ?: break
            val open = menu()
            if (open != null) {
                val origin = heldAt ?: last.also { heldAt = it }
                if ((change.position - origin).getDistance() > 8.dp.toPx()) {
                    open.close()
                    onDone()
                }
            }
            last = change.position
            if (!change.pressed) break
        }
        onDone()
    }
}

private const val CLOSE_SHARE = 0.35f

@Composable
private fun GridCard(
    tab: Tab,
    details: TabDetails?,
    devices: List<SyncDevice>?,
    isActive: Boolean,
    isDragging: Boolean,
    onHold: (OverlayLayer) -> Unit,
    handle: (@Composable (onStart: () -> Unit) -> Modifier)?,
) {
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val view = LocalView.current
    val swipe = remember { Animatable(0f) }
    var width by remember { mutableFloatStateOf(1f) }
    val isSelected = Organizer.isSelecting && tab.id in Organizer.selection
    fun openMenu() = ShellOverlays.openTabMenu(
        tab.shownTitle(),
        tabMenu(tab, details, devices, onSelect = { Organizer.select(tab.id) }, onHistory = if (isActive) ({ Organizer.view = OrganizerView.History }) else null),
    )
    fun close() {
        ShellActions.closeTab(tab)
        // The last tab stays until the user confirms to leave the app. The others go from where they are.
        if (TabStore.session?.tab(tab.id) != null) scope.launch { swipe.snapTo(0f) }
    }
    val label = tab.description()
    val interactions = remember { MutableInteractionSource() }
    Box(
        Modifier
            .onSizeChanged { width = it.width.toFloat() }
            .swipedBy { swipe.value }
            // The handle comes last, so that it takes the moves and the release after a hold.
            .draggable(
                rememberDraggableState { delta -> scope.follow(swipe, swipe.value + delta) },
                Orientation.Horizontal,
                enabled = !tab.isPinned && !Organizer.isSelecting,
                onDragStopped = { velocity ->
                    val closes = with(density) {
                        abs(swipe.value) >= minOf(width * CLOSE_SHARE, 120.dp.toPx()) || (abs(swipe.value) >= 32.dp.toPx() && abs(velocity) >= 550.dp.toPx())
                    }
                    if (closes) {
                        swipe.animateTo(if (swipe.value > 0) width else -width, ShellMotion.settle(160))
                        close()
                    } else swipe.animateTo(0f, ShellMotion.settle(160))
                },
            )
            .focusRing(interactions, 12.dp * roundness())
            // Without a handle, as search results keep their places, a hold only opens the menu.
            .combinedClickable(
                interactions, indication = null, role = Role.Tab, hapticFeedbackEnabled = false,
                onLongClick = if (handle != null || Organizer.isSelecting) null else ({ view.lightHaptic(); openMenu() }),
            ) {
                if (Organizer.isSelecting) Organizer.toggle(tab.id)
                else {
                    TabStore.activate(tab.id)
                    Organizer.close()
                }
            }
            .then(handle?.invoke { onHold(openMenu()) } ?: Modifier)
            .semantics(mergeDescendants = true) {
                contentDescription = label
                selected = isActive || isSelected
                customActions = listOf(CustomAccessibilityAction(t("Context Menu.Context Menu")) { openMenu(); true })
            },
    ) {
        OrganizerCard(
            tab, details,
            isActive = isActive,
            isSelected = isSelected.takeIf { Organizer.isSelecting },
            isHeld = isDragging,
            onClose = if (Organizer.isSelecting) null else ::close,
            picture = if (tab.id != TabStore.session?.activeTabId) Modifier else Modifier.onGloballyPositioned { Organizer.cardBounds = it.boundsInRoot() },
        )
    }
}
