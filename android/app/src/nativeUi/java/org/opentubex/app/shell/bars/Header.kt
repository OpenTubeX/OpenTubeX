package org.opentubex.app.shell.bars

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.opentubex.app.BuildConfig
import org.opentubex.app.core.Core
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.Otx
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.tabular
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.SettingsTarget
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.ShellStatus
import org.opentubex.app.shell.UnreadCount
import org.opentubex.app.shell.barBackground
import org.opentubex.app.shell.organizer.Organizer
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.panels.TutorialTarget
import org.opentubex.app.shell.panels.openNotificationCenter
import org.opentubex.app.shell.panels.openQuickSettings
import org.opentubex.app.shell.panels.tutorialTarget
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.search.SearchBar
import org.opentubex.app.shell.search.SearchState
import org.opentubex.app.shell.search.rememberSearchField
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.tabs.historyMenu
import org.opentubex.app.shell.tabs.shownTitle
import org.opentubex.app.shell.ui.LocalPressColors
import org.opentubex.app.shell.ui.PressColors
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ProfilePicture
import org.opentubex.app.shell.ui.ShellDesign
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellIconButton
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.ShellType
import org.opentubex.app.shell.ui.roundness

internal val HEADER_HEIGHT = 60.dp
private val BUTTON = 48.dp
/** What one shortcut takes: its target and the gap before it. */
private val SHORTCUT = 52.dp
private val SEARCH_WIDTH = 440.dp
/** What the visible part of a tablet's button takes with the gap before it. Touches count around it too. */
private val TABLET_BUTTON = 43.dp

private val LocalButtonSize = compositionLocalOf { BUTTON }

/** Shortcuts that the header shows, or hands to the quick settings when there is no room for them. */
internal class HeaderShortcuts(status: ShellStatus) {
    val showsSync = status.manualSync != null && Settings.get("moveSyncToAppHeader", false)
    val showsDownloads = BuildConfig.BUNDLES_YT_DLP && Settings.get("enableDownloads", true) && Settings.get("moveDownloadsToAppHeader", false)
    val showsSettings = Settings.get("moveSettingsToAppHeader", true)
    val count = listOf(showsSync, showsDownloads, showsSettings).count { it }
}

/**
 * The header above the pages.
 *
 * @param drag handles swipes to the neighboring tabs and pulls that open the organizer
 */
@Composable
internal fun Header(tab: Tab, status: ShellStatus, modifier: Modifier = Modifier, drag: Modifier = Modifier) {
    val layout = LocalShellLayout.current
    val sides = WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)
    val insets = sides.asPaddingValues()
    val width = layout.width - insets.calculateLeftPadding(LayoutDirection.Ltr) - insets.calculateRightPadding(LayoutDirection.Ltr)
    val side = tabletSide(status)
    // Tablets fall back to the phone's header when its sides leave no room for the field.
    val isCompact = !layout.isTablet || width <= 680.dp || width < 240.dp + side * 2
    val press = PressColors(Otx.colors.token("header-button-pressed-color", Otx.colors.active), Otx.colors.token("header-button-pressed-text-color", Otx.colors.onActive))
    Box(modifier.fillMaxWidth().height(HEADER_HEIGHT).barBackground(Otx.colors.card).windowInsetsPadding(sides).then(drag), contentAlignment = Alignment.CenterStart) {
        if (isCompact && SearchState.isOpen) SearchBar(tab, Modifier.padding(horizontal = 16.dp), onClose = SearchState::close)
        else CompositionLocalProvider(LocalPressColors provides press) {
            if (isCompact) PhoneHeader(tab, status, width) else TabletHeader(tab, status, width, side)
        }
    }
}

@Composable
private fun PhoneHeader(tab: Tab, status: ShellStatus, width: Dp) {
    val padding = if (width < 350.dp) 8.dp else 12.dp
    val gap = if (width < 350.dp) 0.dp else 4.dp
    val historyButtons by rememberSetting("phoneHistoryButtons", "none")
    val hidesSearch by rememberSetting("hideSearchBar", false)
    val hidesLogo by rememberSetting("hideHeaderLogo", false)
    val alwaysPinsSearch by rememberSetting("alwaysShowMobileSearchBar", false)
    val pinsSearch = !hidesSearch && (alwaysPinsSearch || tab.route.path.startsWith("/search/"))
    val shortcuts = HeaderShortcuts(status)
    val showsBell = showsBell()
    val showsIndicator = showsSyncIndicator(status, shortcuts) && width >= 480.dp
    val arrows = when (historyButtons) {
        "both" -> 2
        "forward" -> 1
        else -> 0
    }

    val fixedActions = 1 + (if (showsBell) 1 else 0) + (if (TabStore.tabsEnabled) 1 else 0) + if (showsIndicator) 1 else 0
    val fixedWidth = padding * 2 + (BUTTON + gap) * fixedActions + (BUTTON + gap) * arrows
    val shortcutSpace = width - fixedWidth - (if (hidesLogo || pinsSearch) 0.dp else BUTTON + gap) - if (hidesSearch) 0.dp else SHORTCUT
    val overflows = shortcutSpace < SHORTCUT * shortcuts.count
    val shown = if (overflows) 0 else shortcuts.count
    val slot = width - fixedWidth - (BUTTON + gap) * (shown + if (hidesSearch || pinsSearch) 0 else 1)

    Row(Modifier.fillMaxWidth().padding(horizontal = padding), horizontalArrangement = Arrangement.spacedBy(gap), verticalAlignment = Alignment.CenterVertically) {
        if (arrows == 2) HistoryArrow(tab, forward = false)
        if (arrows >= 1) HistoryArrow(tab, forward = true)
        if (pinsSearch) PinnedSearch(tab, isIconOnly = slot < 112.dp, Modifier.weight(1f).widerBy(if (fixedActions + shown > 1) gap else gap - 12.dp).tutorialTarget(TutorialTarget.Search))
        else Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            if (!hidesLogo && slot >= 48.dp) Logo(showsName = slot >= 138.dp)
        }
        if (!hidesSearch && !pinsSearch) ShellIconButton("magnifying-glass", t("Search Bar.Open Search Container"), { SearchState.open() }, Modifier.tutorialTarget(TutorialTarget.Search))
        HeaderActions(tab, status, shortcuts, showsBell, showsIndicator, overflows)
    }
}

/** The room that the wider side of the tablet's header needs, without the app's name. */
@Composable
private fun tabletSide(status: ShellStatus): Dp {
    val hidesLogo by rememberSetting("hideHeaderLogo", false)
    val shortcuts = HeaderShortcuts(status)
    val actions = 1 + shortcuts.count + (if (showsBell()) 1 else 0) + if (showsSyncIndicator(status, shortcuts)) 1 else 0
    val navigation = 3 + if (hidesLogo) 0 else 1
    return maxOf(TABLET_BUTTON * actions, TABLET_BUTTON * navigation + if (hidesLogo) 0.dp else 5.dp) + 15.dp
}

@Composable
private fun TabletHeader(tab: Tab, status: ShellStatus, width: Dp, side: Dp) {
    val hidesSearch by rememberSetting("hideSearchBar", false)
    val hidesLogo by rememberSetting("hideHeaderLogo", false)
    val shortcuts = HeaderShortcuts(status)
    val showsBell = showsBell()
    val showsIndicator = showsSyncIndicator(status, shortcuts)
    val showsName = width >= SEARCH_WIDTH + (side + 105.dp) * 2
    val field = minOf(SEARCH_WIDTH, width - (side + if (showsName) 105.dp else 0.dp) * 2)
    CompositionLocalProvider(LocalButtonSize provides 40.dp) { Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.CenterVertically) {
            val isExpanded = NavigationRailState.isExpanded
            ShellIconButton("bars", if (isExpanded) t("Compact side navigation") else t("Expand side navigation"), NavigationRailState::toggle, size = 40.dp)
            HistoryArrow(tab, forward = false)
            HistoryArrow(tab, forward = true)
            if (!hidesLogo) Logo(showsName)
        }
        if (!hidesSearch) CompositionLocalProvider(LocalPressColors provides null) { SearchBar(tab, Modifier.width(field).tutorialTarget(TutorialTarget.Search), onClose = null) }
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(3.dp, Alignment.End), verticalAlignment = Alignment.CenterVertically) {
            HeaderActions(tab, status, shortcuts, showsBell, showsIndicator, overflows = false)
        }
    } }
}

@Composable
private fun HeaderActions(tab: Tab, status: ShellStatus, shortcuts: HeaderShortcuts, showsBell: Boolean, showsIndicator: Boolean, overflows: Boolean) {
    val layout = LocalShellLayout.current
    val view = SettingsWindow.target?.view
    if (showsIndicator) {
        val label = "${t("Settings.Sync Settings.Sync Settings")}: ${status.syncLabel}"
        SpinningButton(label, spins = true) { SettingsWindow.open(SettingsTarget(section = "sync")) }
    }
    if (!overflows) {
        if (shortcuts.showsSync) SyncButton(status)
        if (showsBell) Bell()
        if (shortcuts.showsDownloads) {
            val isOpen = SettingsWindow.isOpen && view == "downloads"
            ShellIconButton(
                "download", t("Settings.Download Settings.Download Settings"),
                { if (isOpen) SettingsWindow.close() else SettingsWindow.open(SettingsTarget("downloads")) },
                Modifier.opensSettings("downloads"), size = LocalButtonSize.current, active = isOpen,
            )
        }
        if (shortcuts.showsSettings) {
            val isOpen = SettingsWindow.isOpen && view != "downloads" && view != "about"
            ShellIconButton("gear", t("Settings.Settings"), { if (isOpen) SettingsWindow.close() else SettingsWindow.open() }, Modifier.opensSettings(null), size = LocalButtonSize.current, active = isOpen)
        }
    } else if (showsBell) Bell()
    if (TabStore.tabsEnabled && !layout.isTablet) TabCountButton()
    ProfileButton(tab, status, overflows)
}

/** The settings window grows out of this button for one of its views. */
@Composable
internal fun Modifier.opensSettings(view: String?): Modifier {
    DisposableEffect(view) { onDispose { SettingsWindow.buttons.remove(view) } }
    return onGloballyPositioned { SettingsWindow.buttons[view] = it.boundsInRoot() }
}

@Composable
internal fun showsBell(): Boolean {
    val mode by rememberSetting("notificationMode", "both")
    return mode == "both" || mode == "inApp"
}

@Composable
private fun showsSyncIndicator(status: ShellStatus, shortcuts: HeaderShortcuts): Boolean {
    val hidden by rememberSetting("hideHeaderSyncIndicator", false)
    // The Sync now button turns while it syncs instead.
    return status.syncing && !hidden && !shortcuts.showsSync
}

@Composable
private fun Logo(showsName: Boolean) {
    val page = TabStore.landingPage
    val title = shownTitleOf(page)
    val actions = rememberItemActions()
    PressSurface(
        onClick = { TabStore.open(page) },
        onLongClick = { actions.openLinkMenu(LinkTarget(page, title)) },
        longClickLabel = t("Video.More Options"),
        label = t("Go to page", "page" to title),
        radius = 20.dp,
        pressedContentColor = LocalContentColor.current,
        modifier = Modifier.defaultMinSize(minWidth = 33.dp, minHeight = LocalButtonSize.current),
    ) { Box(Modifier.padding(horizontal = if (LocalButtonSize.current == BUTTON) 4.dp else 10.dp)) { ShellDesign.logo(showsName) } }
}

private fun shownTitleOf(route: String) = org.opentubex.app.shell.tabs.createTab(route).shownTitle()

/** Goes back or forward, and lists the tab's pages when held. */
@Composable
internal fun HistoryArrow(tab: Tab, forward: Boolean) {
    val label = if (forward) t("Forward") else t("Back")
    ShellIconButton(
        icon = if (forward) "arrow-right" else "arrow-left",
        label = label,
        size = LocalButtonSize.current,
        enabled = if (forward) tab.canGoForward else tab.canGoBack,
        onClick = { TabStore.go(tab.id, if (forward) 1 else -1) },
        longClickLabel = t("Tab Organizer.Tab History"),
        onLongClick = {
            ShellOverlays.menu(t("Tab Organizer.Tab History"), tab.historyMenu().map { option ->
                MenuEntry(
                    option.entry.shownTitle(),
                    icon = org.opentubex.app.shell.tabs.pageIcon(option.entry.route),
                    checked = (option.offset == 0).takeIf { it },
                    onSelect = { TabStore.go(tab.id, option.offset) },
                )
            })
        },
    )
}

/** Takes [extra] of the gap after it, as the buttons there bring room around their icons. */
private fun Modifier.widerBy(extra: Dp) = layout { measurable, constraints ->
    val width = constraints.maxWidth
    val placeable = measurable.measure(constraints.copy(minWidth = width + extra.roundToPx(), maxWidth = width + extra.roundToPx()))
    layout(width, placeable.height) { placeable.placeRelative(0, 0) }
}

@Composable
private fun PinnedSearch(tab: Tab, isIconOnly: Boolean, modifier: Modifier) {
    val field = rememberSearchField(tab.id)
    val text = SearchState.text(tab.id).text.trim()
    PressSurface(
        onClick = { SearchState.open() },
        label = t("Search Bar.Open Search Container"),
        color = Otx.colors.searchBar,
        contentAlignment = if (isIconOnly) Alignment.Center else Alignment.CenterStart,
        modifier = modifier.height(BUTTON).border(1.dp, Otx.colors.token("input-border-color", Otx.colors.border), RoundedCornerShape(24.dp * roundness())),
    ) {
        if (isIconOnly) ShellIcon("magnifying-glass")
        else Row(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            ShellIcon("magnifying-glass")
            Text(
                text.ifEmpty { field.placeholder },
                style = ShellType.style(14, 20),
                color = if (text.isEmpty()) Otx.colors.textTertiary else Otx.colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
internal fun SyncButton(status: ShellStatus, size: Dp = LocalButtonSize.current, iconSize: Dp = 24.dp) {
    val sync = status.manualSync ?: return
    SpinningButton(if (status.syncing) status.syncLabel else sync.label, spins = status.syncing, size, iconSize) { Core.launch("shell.syncNow", NoInput()) }
}

/** Turns while a sync runs, once every two seconds. */
@Composable
private fun SpinningButton(label: String, spins: Boolean, size: Dp = LocalButtonSize.current, iconSize: Dp = 24.dp, onClick: () -> Unit) {
    PressSurface(onClick, Modifier.size(size), label = label) {
        if (!spins || Otx.reducedMotion) ShellIcon("arrows-rotate", size = iconSize)
        else {
            val rotation by rememberInfiniteTransition(label = "sync").animateFloat(0f, 360f, infiniteRepeatable(tween(2000, easing = LinearEasing), RepeatMode.Restart), label = "sync")
            ShellIcon("arrows-rotate", Modifier.graphicsLayer { rotationZ = rotation }, size = iconSize)
        }
    }
}

@Composable
private fun Bell() {
    val counts = rememberSlice("shell.unread", UnreadCount())
    val label = if (counts.unread > 0) t("Notification Center.Notifications With Unread", "count" to counts.unread) else t("Notification Center.Notifications")
    var bounds by remember { mutableStateOf(Rect.Zero) }
    PressSurface({ openNotificationCenter(bounds) }, Modifier.size(LocalButtonSize.current).onGloballyPositioned { bounds = it.boundsInRoot() }, label = label) {
        BellIcon(counts, LocalContentColor.current)
        if (counts.unread > 0) Badge(if (counts.unread > 99) "99+" else "${counts.unread}", Modifier.align(Alignment.TopEnd).offset(x = (-4).dp, y = 5.dp))
    }
}

@Composable
internal fun Badge(text: String, modifier: Modifier = Modifier) = ControlFillScope {
    Box(
        modifier.defaultMinSize(19.dp, 19.dp).background(Otx.colors.card, CircleShape).padding(2.dp).background(Otx.colors.primary, CircleShape).padding(horizontal = 3.dp),
        contentAlignment = Alignment.Center,
    ) { Text(text, color = Otx.colors.onPrimary, style = ShellType.style(10, 12, FontWeight.Bold)) }
}

/** Opens the organizer. */
@Composable
private fun TabCountButton() {
    val count = TabStore.session?.tabs?.size ?: return
    val label = "${t("Tab Organizer.Title")}: ${tCount("Tab Organizer.Open Tab Count", count.toLong())}"
    PressSurface(Organizer::open, Modifier.size(BUTTON), label = label) { TabCount(count) }
}

/** The number of open tabs in a square, like the tab buttons of mobile browsers. */
@Composable
internal fun TabCount(count: Int) {
    Box(Modifier.height(22.dp).widthIn(min = 22.dp).border(lineWidth(2.dp), LocalContentColor.current, RoundedCornerShape(6.dp)).padding(horizontal = 3.dp), contentAlignment = Alignment.Center) {
        Text("$count", style = ShellType.style(12, 14, FontWeight.Bold).tabular(), maxLines = 1, softWrap = false)
    }
}

@Composable
private fun ProfileButton(tab: Tab, status: ShellStatus, overflows: Boolean) {
    val profilesFirst by rememberSetting("openProfileListFirst", false)
    val isMusic = PlayerSlot.isMusicMode(tab.id)
    val menu = if (profilesFirst) t("Profile.Profile Select") else t("Settings.Quick Settings.Quick Settings")
    val ring by animateColorAsState(Otx.colors.card, ShellMotion.defaultEffects(), label = "ring")
    PressSurface(
        onClick = { openQuickSettings(tab, showsProfiles = profilesFirst, overflows) },
        onLongClick = { openQuickSettings(tab, showsProfiles = !profilesFirst, overflows) },
        longClickLabel = if (profilesFirst) t("Settings.Quick Settings.Quick Settings") else t("Profile.Profile Select"),
        label = if (isMusic) "$menu — ${t("Video.Player.Music Mode")}" else menu,
        modifier = Modifier.size(LocalButtonSize.current).tutorialTarget(TutorialTarget.Profile),
    ) {
        ProfilePicture(status.profile, LocalButtonSize.current, iconSize = 24.dp)
        if (isMusic) Box(
            Modifier.align(Alignment.BottomEnd).size(18.dp).background(Otx.colors.primary, CircleShape).border(lineWidth(2.dp), ring, CircleShape),
            contentAlignment = Alignment.Center,
        ) { ShellIcon("headphones", size = 12.dp, tint = Otx.colors.onPrimary) }
    }
}
