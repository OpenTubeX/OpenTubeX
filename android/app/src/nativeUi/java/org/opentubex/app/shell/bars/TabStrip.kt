package org.opentubex.app.shell.bars

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filterNotNull
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.design.FtCheckboxMark
import org.opentubex.app.design.ListFocus
import org.opentubex.app.design.Otx
import org.opentubex.app.design.TooltipArea
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.rememberListFocus
import org.opentubex.app.design.startsTabKeys
import org.opentubex.app.design.tabKeys
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.ShellActions
import org.opentubex.app.shell.SyncDevice
import org.opentubex.app.shell.TabDetails
import org.opentubex.app.shell.keys.comesFromRemote
import org.opentubex.app.shell.organizer.MoreActions
import org.opentubex.app.shell.organizer.Organizer
import org.opentubex.app.shell.organizer.TabMarks
import org.opentubex.app.shell.organizer.closeTabs
import org.opentubex.app.shell.organizer.closesWhenMoved
import org.opentubex.app.shell.organizer.description
import org.opentubex.app.shell.organizer.selectionActions
import org.opentubex.app.shell.organizer.tabMenu
import org.opentubex.app.shell.overlays.OverlayLayer
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabSession
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.tabs.pageIcon
import org.opentubex.app.shell.tabs.shownTitle
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellIconButton
import org.opentubex.app.shell.ui.ShellType
import org.opentubex.app.shell.ui.lightHaptic
import org.opentubex.app.shell.ui.roundness
import org.opentubex.app.watch.AnchoredPopup
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

internal val TAB_STRIP_HEIGHT = 48.dp

/** The open tabs of wide windows, above the header. */
@Composable
internal fun TabStrip(session: TabSession, canSendTabs: Boolean, modifier: Modifier = Modifier) {
    val list = rememberLazyListState()
    val focus = rememberListFocus(list)
    val details = rememberSlice("shell.tabDetails", emptyList<TabDetails>())
    val byId = remember(details) { details.associateBy(TabDetails::id) }
    val devices = rememberSlice("shell.devices", emptyList<SyncDevice>())
    // Not anew for a title that loads, which would put a dragged tab back.
    var order by remember(session.tabs.map { it.id to it.isPinned }) { mutableStateOf<List<String>?>(null) }
    val tabs = order?.mapNotNull(session::tab) ?: session.tabs
    val reorder = rememberReorderableLazyListState(list) { from, to ->
        val current = (order?.mapNotNull(session::tab) ?: session.tabs).toMutableList()
        val source = current.indexOfFirst { it.id == from.key }
        val target = current.indexOfFirst { it.id == to.key }
        if (source == -1 || target == -1 || current[source].isPinned != current[target].isPinned) return@rememberReorderableLazyListState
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
    LaunchedEffect(session.activeTabId) {
        val index = session.tabs.indexOfFirst { it.id == session.activeTabId }
        val isInView = list.layoutInfo.visibleItemsInfo.any { it.index == index && it.offset >= 0 && it.offset + it.size <= list.layoutInfo.viewportEndOffset }
        if (index >= 0 && !isInView) list.animateScrollToItem(index)
        // Its title can come later and widen it past the end.
        snapshotFlow { list.layoutInfo.visibleItemsInfo.find { it.key == session.activeTabId }?.size }.filterNotNull().distinctUntilChanged().drop(1).collect {
            val item = list.layoutInfo.visibleItemsInfo.find { it.key == session.activeTabId } ?: return@collect
            val hidden = item.offset + item.size - list.layoutInfo.viewportEndOffset
            if (hidden > 0) list.animateScrollBy(hidden.toFloat())
        }
    }
    // Holding opens the menu at once. A finger that moves on wants to drag the tab instead.
    var heldMenu by remember { mutableStateOf<OverlayLayer?>(null) }
    Row(
        modifier.fillMaxWidth().height(TAB_STRIP_HEIGHT).background(Otx.colors.token("tab-bar-color", Otx.colors.navigation)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LazyRow(
            Modifier.weight(1f).fillMaxHeight().selectableGroup()
                .then(if (Organizer.isSelecting) Modifier.selectionKeys(focus, tabs.size) else Modifier.tabKeys(tabs.map(Tab::id), session.activeTabId) { TabStore.activate(it) })
                .closesWhenMoved({ heldMenu }) { heldMenu = null },
            state = list,
            contentPadding = PaddingValues(4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            itemsIndexed(tabs, key = { _, tab -> tab.id }) { index, tab ->
                ReorderableItem(reorder, key = tab.id, focus.entry(index)) { isDragging ->
                    val view = LocalView.current
                    fun openMenu() = ShellOverlays.openTabMenu(
                        tab.shownTitle(),
                        tabMenu(tab, byId[tab.id], devices.takeIf { canSendTabs }, onSelect = { Organizer.select(tab.id) }, onHistory = null),
                    )
                    StripTab(
                        tab, byId[tab.id],
                        activeId = session.activeTabId,
                        isSelected = Organizer.isSelecting && tab.id in Organizer.selection,
                        isHeld = isDragging,
                        openMenu = { openMenu() },
                        modifier = if (Organizer.isSelecting) Modifier else Modifier.longPressDraggableHandle(
                            onDragStarted = {
                                view.lightHaptic()
                                heldMenu = openMenu()
                            },
                            onDragStopped = { release(tab.id) },
                        ),
                    )
                }
            }
        }
        if (Organizer.isSelecting) SelectionButtons(session, byId) else NewTabButtons(session)
    }
}

/** While tabs are selected, the arrow keys, Home and End move the focus among them without activating any. */
@Composable
private fun Modifier.selectionKeys(tabs: ListFocus, count: Int): Modifier {
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val context = LocalContext.current
    return onKeyEvent { event ->
        if (event.type != KeyEventType.KeyDown || event.isAltPressed) return@onKeyEvent false
        val target = when (event.key) {
            Key.MoveHome -> 0
            Key.MoveEnd -> count - 1
            Key.DirectionLeft, Key.DirectionRight -> if (event.nativeKeyEvent.comesFromRemote(context)) return@onKeyEvent false else (tabs.focused + if ((event.key == Key.DirectionLeft) != isRtl) -1 else 1).mod(count)
            else -> return@onKeyEvent false
        }
        tabs.moveTo(target)
        true
    }
}

@Composable
private fun NewTabButtons(session: TabSession) {
    Row(Modifier.padding(start = 4.dp, end = 4.dp), Arrangement.spacedBy(4.dp)) {
        EndButton("plus", t("New Tab"), { TabStore.create() })
        EndButton("user-secret", t("New Incognito Tab"), { TabStore.create(incognito = true) })
        if (session.closedTabs.isNotEmpty()) EndButton(
            "clock-rotate-left", t("KeyboardShortcutPrompt.Reopen Closed Tab"), { TabStore.reopenClosed() },
            longClickLabel = t("Tab Organizer.Recently Closed"), onLongClick = { openClosedTabs(session.closedTabs) },
        )
    }
}

@Composable
private fun EndButton(icon: String, label: String, onClick: () -> Unit, longClickLabel: String? = null, onLongClick: (() -> Unit)? = null) =
    ShellIconButton(icon, label, onClick, size = 40.dp, iconSize = 19.2.dp, tint = Otx.colors.textSecondary, longClickLabel = longClickLabel, onLongClick = onLongClick)

private fun openClosedTabs(tabs: List<Tab>) = ShellOverlays.menu(
    t("Tab Organizer.Recently Closed"),
    tabs.asReversed().map { tab -> MenuEntry(tab.shownTitle(), pageIcon(tab.entry.route) ?: "display") { TabStore.reopenClosed(tab.id) } } +
        MenuEntry(t("Tab Organizer.Clear"), "trash", destructive = true) { TabStore.clearClosed() },
)

@Composable
private fun SelectionButtons(session: TabSession, details: Map<String, TabDetails>) {
    val selected = session.tabs.filter { it.id in Organizer.selection }
    val unselected = session.tabs.filter { it.id !in Organizer.selection }
    var showsMore by remember { mutableStateOf(false) }
    Row(Modifier.background(Otx.colors.card).padding(horizontal = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Box {
            SelectionButton("ellipsis", t("More")) { showsMore = !showsMore }
            if (showsMore) AnchoredPopup(0.dp, alignsEnd = false, takesFocus = true, { showsMore = false }) {
                val (main, more) = selectionActions(selected, details, onDone = Organizer::endSelection)
                val all = MenuEntry(t("Tab Organizer.Select All"), "check-double") { unselected.forEach { Organizer.select(it.id) } }
                MoreActions(
                    listOfNotNull(all.takeIf { unselected.isNotEmpty() }) + if (selected.isEmpty()) emptyList() else main.map { MenuEntry(it.label, it.icon, onSelect = it.run) } + more,
                    gap = 4.dp,
                ) { showsMore = false }
            }
        }
        SelectionButton("rectangle-xmark", if (selected.size == 1) t("Close Tab") else tCount("Context Menu.Close Multiple Tabs", selected.size.toLong()), selected.isNotEmpty()) { closeTabs(selected, Organizer::endSelection) }
        SelectionButton("xmark", t("Cancel"), onClick = Organizer::endSelection)
    }
}

@Composable
private fun SelectionButton(icon: String, label: String, enabled: Boolean = true, onClick: () -> Unit) {
    PressSurface(onClick, enabled = enabled, radius = 8.dp, pressedRadius = 4.dp) {
        Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Box(Modifier.size(16.dp), Alignment.Center) { ShellIcon(icon, Modifier.requiredSize(19.2.dp), size = 19.2.dp) }
            Text(label, style = Otx.type.plain, maxLines = 1)
        }
    }
}

@Composable
private fun StripTab(
    tab: Tab,
    details: TabDetails?,
    activeId: String,
    isSelected: Boolean,
    isHeld: Boolean,
    openMenu: () -> Unit,
    modifier: Modifier,
) {
    val fixedWidth by rememberSetting("fixedTabWidth", 0)
    val showsIcons by rememberSetting("showTabIcons", true)
    val colors = Otx.colors
    val shape = RoundedCornerShape(20.dp * roundness())
    val label = tab.description()
    val isActive = tab.id == activeId
    val interactions = remember { MutableInteractionSource() }
    Row(
        Modifier
            .fillMaxHeight()
            .then(if (fixedWidth > 0) Modifier.width(fixedWidth.dp) else Modifier.widthIn(100.dp, 200.dp))
            .clip(shape)
            .background(if (isSelected) colors.primary.copy(alpha = 0.22f).compositeOver(colors.card) else if (isActive || isHeld) colors.card else colors.token("inactive-tab-color", Color.Transparent))
            .then(if (isActive || isSelected) Modifier.border(lineWidth(if (isSelected) 2.dp else 1.dp), if (isSelected) colors.primary else colors.border, shape) else Modifier)
            // Before the handle, which takes the release after a hold.
            .focusRing(interactions, 20.dp * roundness())
            .clickable(interactions, indication = null, role = Role.Tab) {
                if (Organizer.isSelecting) Organizer.toggle(tab.id) else TabStore.activate(tab.id)
            }
            .then(modifier)
            // Wherever the focus is among the tabs, their keys go on from the active one.
            .startsTabKeys(activeId)
            .semantics(mergeDescendants = true) {
                contentDescription = label
                selected = isActive || isSelected
                customActions = listOf(CustomAccessibilityAction(t("Context Menu.Context Menu")) { openMenu(); true })
            }
            .padding(start = 15.dp, end = 1.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TooltipArea(tab.shownTitle(), Modifier.weight(1f, fill = false).fillMaxHeight()) {
            val isDimmed = tab.isUnloaded && !isActive
            Row(Modifier.alpha(if (isDimmed) 0.72f else 1f), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                TabMarks(tab, details, showsIcons, isInStrip = true)
                Text(tab.shownTitle(), Modifier.weight(1f, fill = false), if (isDimmed) colors.textSecondary else Color.Unspecified, style = ShellType.style(14, 18), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (Organizer.isSelecting) Box(Modifier.width(38.dp), Alignment.Center) { FtCheckboxMark(ToggleableState(isSelected), interactions) }
        else ShellIconButton("xmark", t("Tab Organizer.Close Tab", "title" to tab.shownTitle()), { ShellActions.closeTab(tab) }, size = 38.dp, iconSize = 16.8.dp, tint = colors.textTertiary, tooltip = t("Close Tab"))
    }
}
