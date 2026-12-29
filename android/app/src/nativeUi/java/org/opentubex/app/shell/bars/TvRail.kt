package org.opentubex.app.shell.bars

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.Otx
import org.opentubex.app.design.lineWidth
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.shell.NavigationState
import org.opentubex.app.shell.PinKind
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.ShellStatus
import org.opentubex.app.shell.UnreadCount
import org.opentubex.app.shell.pages.PageFocus
import org.opentubex.app.shell.panels.openNotificationCenter
import org.opentubex.app.shell.panels.openQuickSettings
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.search.SearchState
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.ui.ProfilePicture
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.ShellType

internal val TV_RAIL_WIDTH = 72.dp
private val TV_RAIL_EXPANSION = 176.dp

/** The rail of the TV layout, which takes the place of the header, tabs and bars. It widens while it has the focus or a mouse over it. */
@Composable
internal fun TvRail(tab: Tab, navigation: NavigationState, status: ShellStatus, margin: PaddingValues, modifier: Modifier = Modifier) {
    var hasFocus by remember { mutableStateOf(false) }
    val interactions = remember { MutableInteractionSource() }
    val isHovered by interactions.collectIsHoveredAsState()
    val isWide = hasFocus || isHovered
    val hidesSearch by rememberSetting("hideSearchBar", false)
    val disablesChannels by rememberSetting("disableChannelLinks", false)
    val width by animateDpAsState(margin.calculateStartPadding(LocalLayoutDirection.current) + TV_RAIL_WIDTH + if (isWide) TV_RAIL_EXPANSION else 0.dp, ShellMotion.defaultEffects(), label = "rail")
    val fill by animateColorAsState(if (isWide) Otx.colors.navigation else Otx.colors.navigation.copy(alpha = 0f), ShellMotion.defaultEffects(), label = "rail")
    val section = tvSection(tab.route)
    val searchFocus = remember { FocusRequester() }
    ReturnFromSearch(searchFocus)
    val actions = rememberItemActions()
    Column(
        modifier
            .width(width)
            .fillMaxHeight()
            .shadow(if (isWide) 24.dp else 0.dp)
            .background(fill)
            .hoverable(interactions)
            .padding(start = margin.calculateStartPadding(LocalLayoutDirection.current), top = margin.calculateTopPadding(), bottom = margin.calculateBottomPadding())
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Start + WindowInsetsSides.Vertical))
            .padding(horizontal = 12.dp, vertical = 8.dp)
            .onFocusChanged { hasFocus = it.hasFocus }
            // Android gives the focus to the first control when what had it leaves, but the page is to go on.
            .focusProperties { onEnter = { if (requestedFocusDirection == FocusDirection.Down && !PageFocus.request() && !PageFocus.isLost) cancelFocusChange() } }
            .focusGroup()
            .focusRestorer()
            .focusGroup(),
        Arrangement.spacedBy(16.dp),
    ) {
        LazyColumn(Modifier.weight(1f)) {
            if (!hidesSearch) item(key = "search") {
                TvItem(t("Search Bar.Search"), isWide, section == "search", { SearchState.open() }, Modifier.focusRequester(searchFocus)) { ShellIcon("magnifying-glass", tint = it) }
            }
            items(navigation.items, key = { it.id }) { item ->
                val label = t(item.labelKey)
                TvItem(label, isWide, section == item.id, { TabStore.open("/${item.id}") }, onMenu = { actions.openLinkMenu(LinkTarget("/${item.id}", label)) }) { ShellIcon(item.icon, tint = it) }
            }
            val kinds = PinKind.entries.filter { it != PinKind.Channels || !disablesChannels }
            if (kinds.any { navigation.pins(it).isNotEmpty() }) item(key = "divider") { Box(Modifier.padding(vertical = 6.dp).fillMaxWidth().height(lineWidth()).background(Otx.colors.pressed)) }
            for (kind in kinds) items(navigation.pins(kind), key = { "${kind.id}:${it.id}" }) { pin ->
                TvItem(pin.name, isWide, isShown(tab.route, pin, kind), { TabStore.open(pin.route) }, onMenu = { actions.openLinkMenu(pageLink(pin.route, pin.name, pin.image)) }) { PinPicture(pin, kind, 24.dp, tint = it) }
            }
        }
        Column {
            TvItem(t("Settings.Settings"), isWide, SettingsWindow.isOpen, { SettingsWindow.open() }, Modifier.opensSettings(null)) { ShellIcon("gear", tint = it) }
            if (showsBell()) TvBell(isWide)
            TvItem(status.profile.name, isWide, isCurrent = false, { openQuickSettings(tab, showsProfiles = false, overflows = true) }, inset = 4.dp, gap = 8.dp) { ProfilePicture(status.profile, 40.dp) }
        }
    }
}

/** The search field gives the focus back to its item, unless its results open. */
@Composable
private fun ReturnFromSearch(item: FocusRequester) {
    val isOpen = SearchState.isOpen
    var wasOpen by remember { mutableStateOf(false) }
    LaunchedEffect(isOpen) {
        if (wasOpen && !isOpen && !SearchState.isSubmitted) runCatching { item.requestFocus() }
        wasOpen = isOpen
    }
}

@Composable
private fun TvBell(isWide: Boolean) {
    val counts = rememberSlice("shell.unread", UnreadCount())
    val label = if (counts.unread > 0) t("Notification Center.Notifications With Unread", "count" to counts.unread) else t("Notification Center.Notifications")
    TvItem(t("Notification Center.Notifications"), isWide, isCurrent = false, { openNotificationCenter() }, description = label) {
        Box {
            BellIcon(counts, it)
            if (counts.unread > 0) Badge(if (counts.unread > 99) "99+" else "${counts.unread}", Modifier.align(Alignment.TopEnd).offset(x = 8.dp, y = (-6).dp))
        }
    }
}

/** The destination that a page belongs to. */
private fun tvSection(route: Route): String {
    val first = route.path.trimStart('/').substringBefore('/')
    return when (first) {
        "" -> TabStore.landingPage.trimStart('/')
        "playlist" -> if (route.query["playlistType"] == "user") "userplaylists" else ""
        "channel" -> "subscribedchannels"
        else -> first
    }
}

@Composable
private fun TvItem(
    label: String,
    showsLabel: Boolean,
    isCurrent: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onMenu: (() -> Unit)? = null,
    description: String = label,
    inset: Dp = 12.dp,
    gap: Dp = 16.dp,
    icon: @Composable (tint: Color) -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val colors = Otx.colors
    val hovered by interaction.collectIsHoveredAsState()
    val labelAlpha by animateFloatAsState(if (showsLabel) 1f else 0f, ShellMotion.fastEffects(), label = "label")
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 42.dp)
            .clip(Otx.shapes.full)
            .background(if (focused) colors.primary else if (hovered) colors.pressed else Color.Transparent)
            .semantics(mergeDescendants = true) {
                // Before that of the click, which it replaces.
                role = Role.Tab
                contentDescription = description
                selected = isCurrent
            }
            .clickableLink(interaction, onMenu, onClick = onClick)
            .padding(horizontal = inset),
        horizontalArrangement = Arrangement.spacedBy(gap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        icon(if (focused) colors.onPrimary else if (isCurrent) colors.primary else colors.textSecondary)
        if (showsLabel || labelAlpha > 0f) {
            Text(
                label,
                Modifier.alpha(labelAlpha).clearAndSetSemantics {},
                color = if (focused) colors.onPrimary else if (isCurrent) colors.text else colors.textSecondary,
                style = ShellType.style(17, 22),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
