package org.opentubex.app.shell.bars

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.snap
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.lerp
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.HoverTooltip
import org.opentubex.app.design.Otx
import org.opentubex.app.design.lineWidth
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.shell.ChannelCountInput
import org.opentubex.app.shell.NavigationPin
import org.opentubex.app.shell.NavigationState
import org.opentubex.app.shell.PinKind
import org.opentubex.app.shell.RailChannels
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.barBackground
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.ShellType
import org.opentubex.app.shell.ui.lightHaptic
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

private const val CHANNELS_PER_PAGE = 50

/** Whether the rail shows labels beside its icons. Over a video it opens for the moment, which the setting does not keep. */
internal object NavigationRailState {
    /** Set while the rail lies over a watch page instead of beside it. */
    var isDrawer: Boolean by mutableStateOf(false)
    var isDrawerOpen: Boolean by mutableStateOf(false)
    private var expanded: Boolean? by mutableStateOf(null)

    val isExpanded: Boolean get() = if (isDrawer) isDrawerOpen else expanded ?: Settings.get("expandSideBar", false)

    fun toggle() {
        if (isDrawer) isDrawerOpen = !isDrawerOpen
        else {
            val next = !isExpanded
            expanded = next
            Settings.update("expandSideBar", next)
        }
    }

    fun collapse() {
        if (isExpanded) toggle()
    }
}

/** Watch pages keep their width: the rail leaves them and opens over them. */
@Composable
internal fun railCoversPage(route: Route): Boolean {
    val hides by rememberSetting("hideSideBarOnWatchPages", true)
    return hides && (route.path.startsWith("/watch/") || route.path == "/external-media")
}

/**
 * The main destinations beside the pages of wide windows, with the pins and subscribed channels below them.
 *
 * @param narrowing how far a Back gesture has collapsed it, from 0 to 1
 */
@Composable
internal fun NavigationRail(tab: Tab, navigation: NavigationState, modifier: Modifier = Modifier, narrowing: () -> Float = { 0f }) {
    val hidesLabels by rememberSetting("hideLabelsSideBar", false)
    val fontSize by rememberSetting("fontSize", 100)
    val disablesChannels by rememberSetting("disableChannelLinks", false)
    val isExpanded = NavigationRailState.isExpanded
    val collapsed = if (hidesLabels) 50.dp else 104.dp * maxOf(1f, fontSize / 100f)
    val narrowed = if (isExpanded) narrowing() else 0f
    val width by animateDpAsState(if (isExpanded) lerp(200.dp, collapsed, narrowed) else collapsed, if (narrowed > 0f) snap() else ShellMotion.settle(200), label = "rail")
    var channelCount by remember { mutableIntStateOf(CHANNELS_PER_PAGE) }
    val channels = rememberSlice("shell.channels", ChannelCountInput(channelCount), RailChannels())
    val list = rememberLazyListState()
    val loaded = channels.channels.size
    LaunchedEffect(list, loaded, channels.total) {
        if (loaded >= channels.total) return@LaunchedEffect
        snapshotFlow { list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }.collect { last ->
            if (last >= list.layoutInfo.totalItemsCount - 5 && channelCount <= loaded) channelCount += CHANNELS_PER_PAGE
        }
    }
    val order = rememberPinOrder(navigation)
    val reorder = rememberReorderableLazyListState(list) { from, to -> order.drag(from.key, to.key) }
    val gap = 4.dp * Otx.density
    val closeDrawer = { if (NavigationRailState.isDrawer) NavigationRailState.isDrawerOpen = false }
    val open = { route: String ->
        TabStore.open(route)
        closeDrawer()
    }
    val actions = rememberItemActions(onPick = closeDrawer)
    LazyColumn(
        // Its color goes on below the system's bars, and its items scroll there.
        modifier.then(if (NavigationRailState.isDrawer) Modifier.background(Otx.colors.navigation) else Modifier.barBackground(Otx.colors.navigation)).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Start)).width(width).fillMaxHeight(),
        state = list,
        contentPadding = PaddingValues(top = 10.dp, bottom = 8.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(if (isExpanded) gap else 0.dp),
    ) {
        items(navigation.items, key = { "page:${it.id}" }, contentType = { "page" }) { item ->
            RailItem(
                label = t(item.labelKey),
                active = isShown(tab.route, "/${item.id}"),
                isExpanded = isExpanded,
                showsLabel = !hidesLabels,
                onClick = { open("/${item.id}") },
                onLongClick = holdOf(item, actions),
                longClickLabel = holdLabelOf(item),
                icon = item.icon,
            )
        }
        for (kind in PinKind.entries) {
            val pins = order.pins(kind)
            if (pins.isEmpty()) continue
            item(key = "divider:${kind.id}", contentType = "divider") { RailDivider(if (isExpanded) gap else 0.dp) }
            items(pins, key = { order.keyOf(kind, it) }, contentType = { "pin" }) { pin ->
                ReorderableItem(reorder, key = order.keyOf(kind, pin)) {
                    val view = LocalView.current
                    var isHeld by remember { mutableStateOf(false) }
                    Box(
                        Modifier.longPressDraggableHandle(
                            onDragStarted = {
                                isHeld = true
                                view.lightHaptic()
                            },
                            onDragStopped = {
                                isHeld = false
                                order.drop(kind, pin)
                            },
                        ).movesPin(order, kind, pin),
                    ) { RailPin(pin, kind, isShown(tab.route, pin, kind), isExpanded, showsLabels = !hidesLabels, enabled = kind != PinKind.Channels || !disablesChannels) { if (!isHeld) open(pin.route) } }
                }
            }
        }
        if (channels.channels.isNotEmpty()) item(key = "divider:subscriptions", contentType = "divider") { RailDivider(if (isExpanded) gap else 0.dp) }
        items(channels.channels, key = { "subscription:${it.id}" }, contentType = { "pin" }) { channel ->
            RailPin(
                channel, PinKind.Channels, isShown(tab.route, channel.route), isExpanded, showsLabels = !hidesLabels, enabled = !disablesChannels,
                onMenu = { actions.openLinkMenu(pageLink(channel.route, channel.name, channel.image)) },
            ) { open(channel.route) }
        }
    }
}

/** @param gap what the list already puts around it */
@Composable
private fun RailDivider(gap: Dp) {
    Box(Modifier.padding(horizontal = 12.dp, vertical = (12.dp - gap).coerceAtLeast(0.dp)).fillMaxWidth().height(lineWidth()).background(Otx.colors.divider))
}

@Composable
private fun RailItem(
    label: String,
    active: Boolean,
    isExpanded: Boolean,
    showsLabel: Boolean,
    onClick: () -> Unit,
    onLongClick: () -> Unit,
    longClickLabel: String,
    icon: String,
) {
    val interaction = remember { MutableInteractionSource() }
    val colors = Otx.colors
    PressSurface(
        onClick = onClick,
        onLongClick = onLongClick,
        longClickLabel = longClickLabel,
        role = Role.Tab,
        radius = 24.dp,
        pressedColor = Color.Transparent,
        contentColor = if (active) colors.primary else colors.text,
        interaction = interaction,
        contentAlignment = if (isExpanded) Alignment.CenterStart else Alignment.Center,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = if (isExpanded) 8.dp else 4.dp)
            .semantics(mergeDescendants = true) {
                selected = active
                contentDescription = label
            },
    ) {
        HoverTooltip(label, interaction)
        if (isExpanded) {
            Row(
                Modifier.fillMaxWidth().navigationIndicator(active, interaction, 24.dp).heightIn(min = 32.dp + 16.dp * Otx.density).padding(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(24.dp), Alignment.Center) { ShellIcon(icon, Modifier.requiredSize(28.8.dp), size = 28.8.dp) }
                Text(label, color = colors.text, style = ShellType.style(14, 20, if (active) FontWeight.Bold else FontWeight.Medium), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        } else {
            Column(Modifier.padding(vertical = (if (showsLabel) 6.dp else 4.dp) * Otx.density), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                IndicatorIcon(icon, active, interaction, if (showsLabel) 64.dp else 42.dp, if (showsLabel) 32.dp else 42.dp)
                if (showsLabel) {
                    Text(label, color = colors.text, style = ShellType.style(12, 16, if (active) FontWeight.Bold else FontWeight.Medium), textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

/** @param onMenu null for one that holding it moves */
@Composable
private fun RailPin(pin: NavigationPin, kind: PinKind, active: Boolean, isExpanded: Boolean, showsLabels: Boolean, enabled: Boolean, onMenu: (() -> Unit)? = null, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    PressSurface(
        onClick = onClick,
        onLongClick = onMenu,
        longClickLabel = onMenu?.let { t("Video.More Options") },
        enabled = enabled,
        label = pin.name.takeIf { !isExpanded },
        role = Role.Tab,
        pressedColor = Color.Transparent,
        interaction = interaction,
        contentAlignment = if (isExpanded) Alignment.CenterStart else Alignment.Center,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = if (isExpanded) 8.dp else 4.dp).semantics { selected = active },
    ) {
        HoverTooltip(pin.name, interaction)
        if (!isExpanded) Box(Modifier.size(if (showsLabels) 64.dp else 42.dp, PIN_SIZE + 8.dp).navigationIndicator(active, interaction, PIN_SIZE / 2 + 4.dp), contentAlignment = Alignment.Center) { PinPicture(pin, kind, PIN_SIZE) }
        else Row(
            Modifier.fillMaxWidth().navigationIndicator(active, interaction, 24.dp).heightIn(min = 48.dp).padding(horizontal = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PinPicture(pin, kind, PIN_SIZE)
            Text(pin.name, style = ShellType.style(12, 18), maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

private val PIN_SIZE: Dp = 35.dp
