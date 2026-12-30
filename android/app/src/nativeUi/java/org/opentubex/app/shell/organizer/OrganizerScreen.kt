package org.opentubex.app.shell.organizer

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.design.BarLevel
import org.opentubex.app.design.BehindSystemBars
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.Otx
import org.opentubex.app.design.TabKeys
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.keyFocusArea
import org.opentubex.app.design.leavesWithArrowKeys
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.startsTabKeys
import org.opentubex.app.design.tabKeys
import org.opentubex.app.design.userText
import org.opentubex.app.shell.DeviceSession
import org.opentubex.app.shell.SyncDevice
import org.opentubex.app.shell.TabDetails
import org.opentubex.app.shell.bars.TabCount
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabSession
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.tabs.historyMenu
import org.opentubex.app.shell.tabs.pageIcon
import org.opentubex.app.shell.tabs.shownTitle
import org.opentubex.app.shell.ui.NestedViews
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellIconButton
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.ShellType
import org.opentubex.app.shell.ui.rememberBackPreview

/** Room below the last cards for the buttons that float over them. */
private val FLOATING_BAR_SPACE = 80.dp
private val HEADER_ICON = 26.4.dp

/** All tabs as cards, over the whole window of a phone. */
@Composable
internal fun OrganizerScreen(session: TabSession, canSendTabs: Boolean, modifier: Modifier = Modifier) {
    val details = rememberSlice("shell.tabDetails", emptyList<TabDetails>())
    val byId = remember(details) { details.associateBy(TabDetails::id) }
    val sessions = rememberSlice("shell.otherDevices", emptyList<DeviceSession>())
    val devices = rememberSlice("shell.devices", emptyList<SyncDevice>())
    if (sessions.isEmpty() && Organizer.view == OrganizerView.Devices) Organizer.view = OrganizerView.Open
    if (session.closedTabs.isEmpty() && Organizer.view == OrganizerView.Closed) Organizer.view = OrganizerView.Open

    // Only the step that leaves the organizer has the whole window follow.
    val back = rememberBackPreview(Organizer.isOpen && !Organizer.isSelecting && !Organizer.isSearching, Organizer::close)
    BackHandler(Organizer.isOpen && (Organizer.isSelecting || Organizer.isSearching), Organizer::goBack)
    val background = Otx.colors.background
    val title = t("Tab Organizer.Title")
    var isMenuOpen by remember { mutableStateOf(false) }
    if (!Organizer.isOpen) isMenuOpen = false
    if (Organizer.isOpen) BehindSystemBars(BarLevel.Organizer, top = Otx.colors.card.compositeOver(background), bottom = background)
    Box(
        modifier
            .fillMaxSize()
            .graphicsLayer {
                alpha = 1f - back()
                scaleX = 1f - 0.06f * back()
                scaleY = scaleX
            }
            // The background arrives before the page has shrunk far.
            .drawBehind { drawRect(background, alpha = (Organizer.progress.value / 0.18f).coerceIn(0f, 1f)) }
            .graphicsLayer { alpha = (Organizer.progress.value / 0.6f).coerceIn(0f, 1f) }
            .pointerInput(Unit) {}
            .onFocusChanged { Organizer.hasFocus = it.hasFocus }
            .semantics { paneTitle = title },
    ) {
        OrganizerContent(session, sessions, byId, devices.takeIf { canSendTabs }) { isMenuOpen = true }
        OrganizerMenu(session, isMenuOpen) { isMenuOpen = false }
    }
}

@Composable
private fun OrganizerContent(session: TabSession, sessions: List<DeviceSession>, byId: Map<String, TabDetails>, devices: List<SyncDevice>?, onMenu: () -> Unit) {
    val isNested = Organizer.view == OrganizerView.History || Organizer.view == OrganizerView.Closed
    Column(Modifier.fillMaxSize().keyFocusArea(Organizer.view, traps = true)) {
        val found = rememberFoundTabs(session.tabs, Organizer.query)
        OrganizerHeader(session, found, hasDevices = sessions.isNotEmpty(), onMenu)
        if (Organizer.view == OrganizerView.Open) SearchField()
        val inset = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
        val padding = PaddingValues(start = 12.dp, top = 12.dp, end = 12.dp, bottom = if (Organizer.isSelecting) 16.dp + inset + FLOATING_BAR_SPACE else 12.dp + inset)
        Box(Modifier.weight(1f).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))) {
            NestedViews(
                if (isNested) Organizer.view else OrganizerView.Open,
                OrganizerView.Open.takeIf { isNested },
                depth = { if (it == OrganizerView.Open) 0 else 1 },
                Organizer::goBack,
                Modifier.fillMaxSize(),
            ) { view ->
                val listPadding = PaddingValues(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 12.dp + inset)
                Box(Modifier.fillMaxSize()) {
                    when (view) {
                        OrganizerView.History -> TabHistory(session.active, listPadding)
                        OrganizerView.Closed -> ClosedTabs(session.closedTabs, byId, listPadding)
                        else -> if (Organizer.view == OrganizerView.Devices) DeviceTabs(sessions, inset) else {
                            TabGrid(session, found, byId, devices, padding)
                            if (Organizer.isSelecting) OrganizerBar(session, byId, Modifier.align(Alignment.BottomCenter).padding(horizontal = 12.dp).padding(bottom = 16.dp + inset))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun OrganizerHeader(session: TabSession, found: List<Tab>, hasDevices: Boolean, onMenu: () -> Unit) {
    val shadow = Otx.colors.token("primary-shadow-color", Otx.colors.divider)
    val view = Organizer.view
    val isNested = view == OrganizerView.History || view == OrganizerView.Closed
    val showsViews = hasDevices && !Organizer.isSelecting && !isNested
    val (title, subtitle) = when {
        Organizer.isSelecting -> t("Profile.{number} selected", "number" to session.tabs.count { it.id in Organizer.selection }) to tCount("Tab Organizer.Open Tab Count", session.tabs.size.toLong())
        view == OrganizerView.History -> t("Tab Organizer.Tab History") to session.active.shownTitle()
        view == OrganizerView.Closed -> t("Tab Organizer.Recently Closed") to null
        else -> t("Tab Organizer.Title") to tCount("Tab Organizer.Open Tab Count", session.tabs.size.toLong())
    }
    Row(
        Modifier
            .fillMaxWidth()
            .background(Otx.colors.card)
            .drawBehind {
                // The search below belongs to the header.
                if (view != OrganizerView.Open) drawLine(shadow, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
            }
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))
            .heightIn(min = 80.dp)
            .padding(start = if (Organizer.isSelecting || showsViews) 8.dp else 16.dp, top = 8.dp, end = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (Organizer.isSelecting) ShellIconButton("xmark", t("Cancel"), Organizer::endSelection, iconSize = HEADER_ICON)
        else if (isNested) ShellIconButton("arrow-left", t("Back"), Organizer::goBack, iconSize = HEADER_ICON)
        // The views stand in the middle, between sides of the same width.
        if (showsViews) {
            Spacer(Modifier.weight(1f))
            ViewTabs(session.tabs.size)
        } else Column(Modifier.weight(1f)) {
            Text(title, Modifier.semantics { heading() }, style = ShellType.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (subtitle != null) Text(subtitle, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = ShellType.supporting, color = Otx.colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (Organizer.isSelecting) {
            ShellIconButton("check-double", t("Tab Organizer.Select All"), { found.forEach { Organizer.select(it.id) } }, enabled = found.any { it.id !in Organizer.selection }, iconSize = HEADER_ICON)
        } else if (!isNested) {
            Row(if (showsViews) Modifier.weight(1f) else Modifier, Arrangement.spacedBy(4.dp, Alignment.End)) {
                NewTabButton()
                ShellIconButton("ellipsis-vertical", t("More"), onMenu, iconSize = HEADER_ICON)
            }
        }
    }
}

@Composable
private fun NewTabButton() = ControlFillScope {
    val color = Otx.colors.primary
    PressSurface(
        onClick = {
            TabStore.create()
            Organizer.close()
        },
        label = t("New Tab"),
        radius = 16.dp,
        color = color,
        pressedColor = color.copy(alpha = 0.85f),
        contentColor = Otx.colors.onPrimary,
        modifier = Modifier.size(48.dp),
    ) { ShellIcon("plus", size = HEADER_ICON) }
}

/** Switches between the tabs of this device and those of the others. */
@Composable
private fun ViewTabs(count: Int) = Row(
    Modifier.clip(Otx.shapes.full).background(Otx.colors.text.copy(alpha = 0.08f)).padding(4.dp).selectableGroup()
        .tabKeys(listOf(OrganizerView.Open, OrganizerView.Devices), Organizer.view, TabKeys.ChooseBeside) { Organizer.view = it },
    Arrangement.spacedBy(4.dp),
) {
    ViewTab(OrganizerView.Open, tCount("Tab Organizer.Open Tab Count", count.toLong())) { TabCount(count) }
    ViewTab(OrganizerView.Devices, t("Settings.Sync Settings.Tabs From Other Devices")) { ShellIcon("devices", size = 19.2.dp) }
}

@Composable
private fun ViewTab(view: OrganizerView, label: String, content: @Composable () -> Unit) {
    val isShown = Organizer.view == view
    val colors = Otx.colors
    val fade by animateFloatAsState(if (isShown) 1f else 0f, ShellMotion.defaultEffects())
    PressSurface(
        onClick = { Organizer.view = view },
        label = label,
        role = Role.Tab,
        radius = 24.dp,
        color = colors.token("tab-tint", colors.primary).copy(alpha = 0.2f * fade),
        contentColor = if (isShown) colors.token("tab-selected-label", colors.text) else colors.textSecondary,
        modifier = Modifier.size(56.dp, 48.dp).startsTabKeys(view).semantics { selected = isShown },
    ) { content() }
}

@Composable
private fun SearchField() {
    val keyboard = LocalSoftwareKeyboardController.current
    val shadow = Otx.colors.token("primary-shadow-color", Otx.colors.divider)
    var isFocused by remember { mutableStateOf(false) }
    Row(
        Modifier
            .fillMaxWidth()
            .background(Otx.colors.card)
            .drawBehind { drawLine(shadow, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx()) }
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))
            .padding(start = 12.dp, end = 12.dp, bottom = 12.dp)
            .height(48.dp)
            .clip(Otx.shapes.full)
            .background(Otx.colors.text.copy(alpha = 0.08f))
            .then(if (isFocused) Modifier.border(lineWidth(2.dp), Otx.colors.primary, Otx.shapes.full) else Modifier)
            .padding(start = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val label = t("Tab Organizer.Search Label")
        BasicTextField(
            Organizer.query,
            { Organizer.query = it },
            Modifier.weight(1f).fillMaxHeight().onFocusChanged { isFocused = it.isFocused }.leavesWithArrowKeys().semantics { contentDescription = label },
            singleLine = true,
            textStyle = ShellType.body.copy(color = Otx.colors.text),
            cursorBrush = SolidColor(Otx.colors.primary),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
            // The whole field takes taps.
            decorationBox = { field ->
                Box(Modifier.fillMaxSize(), Alignment.CenterStart) {
                    if (Organizer.query.isEmpty()) Text(label, Modifier.clearAndSetSemantics {}, style = ShellType.body, color = Otx.colors.token("input-placeholder", Otx.colors.textTertiary))
                    field()
                }
            },
        )
        if (Organizer.query.isNotEmpty()) ShellIconButton("xmark", t("Search Bar.Clear Input"), { Organizer.query = "" }, iconSize = 18.dp)
    }
}

@Composable
private fun TabHistory(tab: Tab, padding: PaddingValues) {
    LazyColumn(Modifier.fillMaxSize(), contentPadding = padding, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        items(tab.historyMenu(), key = { it.entry.key }) { option ->
            val isCurrent = option.offset == 0
            PageRow(
                option.entry.shownTitle(), pageIcon(option.entry.route) ?: "display",
                onClick = {
                    TabStore.go(tab.id, option.offset)
                    Organizer.close()
                },
                isCurrent = isCurrent,
            ) {
                if (isCurrent) Text(t("Tab Organizer.Current Page"), style = Otx.type.caption, color = Otx.colors.textSecondary)
                else PageRowIcon(if (option.offset < 0) "arrow-left" else "arrow-right")
            }
        }
    }
}

/** A page of the tab's history or of a closed tab. */
@Composable
private fun PageRow(title: String, icon: String, onClick: () -> Unit, modifier: Modifier = Modifier, isCurrent: Boolean = false, trailing: @Composable () -> Unit) = PressSurface(
    onClick, modifier.fillMaxWidth().heightIn(min = 48.dp), radius = 8.dp, color = if (isCurrent) Otx.colors.pressed else Color.Transparent, contentAlignment = Alignment.CenterStart,
) {
    Row(Modifier.padding(12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        PageRowIcon(icon)
        Text(title, Modifier.weight(1f), style = Otx.type.plainSmall.userText())
        trailing()
    }
}

@Composable
private fun PageRowIcon(name: String) = Box(Modifier.size(20.dp), Alignment.Center) { ShellIcon(name, size = 16.8.dp) }

/** A button that is only its icon and label. */
@Composable
internal fun TextAction(label: String, icon: String, color: Color, onClick: () -> Unit) =
    PressSurface(onClick, Modifier.heightIn(min = 48.dp), radius = 8.dp, contentColor = color) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Box(Modifier.size(24.dp), Alignment.Center) { ShellIcon(icon, size = 19.2.dp) }
            Text(label, style = Otx.type.plain)
        }
    }

/** The recently closed tabs, newest first. */
@Composable
private fun ClosedTabs(closed: List<Tab>, details: Map<String, TabDetails>, padding: PaddingValues) {
    val list = rememberLazyListState()
    LazyColumn(Modifier.fillMaxSize().ftScrollbar(list), list, contentPadding = padding, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        item(key = "clear") {
            Box(Modifier.fillMaxWidth(), Alignment.CenterEnd) { TextAction(t("Tab Organizer.Clear"), "trash", Otx.colors.errorText) { TabStore.clearClosed() } }
        }
        items(closed.asReversed(), key = Tab::id) { tab ->
            PageRow(
                tab.shownTitle(), pageIcon(tab.entry.route) ?: details[tab.id]?.icon ?: "display",
                onClick = {
                    TabStore.reopenClosed(tab.id)
                    Organizer.close()
                },
                Modifier.animateItem(placementSpec = ShellMotion.settle(160)),
            ) { PageRowIcon("clock-rotate-left") }
        }
    }
}
