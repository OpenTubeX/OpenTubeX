package org.opentubex.app.shell.bars

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.lineWidth
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.NavigationPin
import org.opentubex.app.shell.NavigationState
import org.opentubex.app.shell.PinKind
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellPicture
import org.opentubex.app.shell.ui.ShellRow
import org.opentubex.app.shell.ui.ShellType
import org.opentubex.app.shell.ui.labeled
import org.opentubex.app.shell.ui.lightHaptic
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

/** The destinations after the first [skipped], and what the user pinned. */
internal fun openMoreSheet(tabId: String, skipped: Int) {
    ShellOverlays.sheet { close ->
        val navigation = rememberSlice("shell.navigation", NavigationState())
        // The pages behind the sheet and the rail of wider windows make it pointless.
        val route = TabStore.session?.tab(tabId)?.route
        val hasBar = LocalShellLayout.current.hasBottomBar
        LaunchedEffect(hasBar) { if (!hasBar) close() }
        MoreList(navigation, skipped, route, close)
    }
}

@Composable
private fun ColumnScope.MoreList(navigation: NavigationState, skipped: Int, route: Route?, close: () -> Unit) {
    val list = rememberLazyListState()
    val order = rememberPinOrder(navigation)
    val reorder = rememberReorderableLazyListState(list) { from, to -> order.drag(from.key, to.key) }
    val disablesChannels by rememberSetting("disableChannelLinks", false)
    val actions = rememberItemActions(onPick = close)
    LazyColumn(Modifier.weight(1f, fill = false).fillMaxWidth().ftScrollbar(list).padding(horizontal = 16.dp), state = list) {
        items(navigation.items.drop(skipped), key = { "page:${it.id}" }, contentType = { "row" }) { item ->
            val isActive = route != null && isShown(route, "/${item.id}")
            ShellRow(
                t(item.labelKey),
                onClick = {
                    close()
                    TabStore.open("/${item.id}")
                },
                modifier = Modifier.fillMaxWidth().destination(isActive),
                leading = { Box(Modifier.size(24.dp), Alignment.Center) { ShellIcon(item.icon, Modifier.requiredSize(28.8.dp), size = 28.8.dp, tint = Otx.colors.textSecondary) } },
                active = isActive,
                minHeight = 56.dp,
                gap = 24.dp,
                radius = 28.dp,
                padding = 8.dp,
                activeTint = Otx.colors.primary,
                onLongClick = if (item.id == "subscriptions") ({
                    close()
                    refreshSubscriptions()
                }) else holdOf(item, actions),
                longClickLabel = holdLabelOf(item),
            )
        }
        if (navigation.hasPins && navigation.items.size > skipped) item(key = "divider", contentType = "divider") {
            Box(Modifier.padding(8.dp).fillMaxWidth().height(lineWidth()).background(Otx.colors.text.copy(alpha = 0.16f)))
        }
        for (kind in PinKind.entries) {
            val pins = order.pins(kind)
            items(pins, key = { order.keyOf(kind, it) }, contentType = { "pin" }) { pin ->
                ReorderableItem(reorder, key = order.keyOf(kind, pin)) { isDragging ->
                    val view = LocalView.current
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        PinRow(
                            pin, kind, order,
                            active = route != null && isShown(route, pin, kind),
                            isHeld = isDragging,
                            enabled = kind != PinKind.Channels || !disablesChannels,
                            onOpen = {
                                close()
                                TabStore.open(pin.route)
                            },
                            onMenu = { actions.openLinkMenu(pageLink(pin.route, pin.name, pin.image)) },
                            Modifier.weight(1f),
                        )
                        // Beside the row, so that holding it does not open the menu.
                        if (pins.size > 1) Box(
                            Modifier.size(48.dp).labeled(t("User Playlists.Reorder Hint")).draggableHandle(
                                onDragStarted = { view.lightHaptic() },
                                onDragStopped = { order.drop(kind, pin) },
                            ),
                            contentAlignment = Alignment.Center,
                        ) { ShellIcon("grip", size = 24.dp, tint = Otx.colors.textSecondary) }
                    }
                }
            }
        }
    }
}

@Composable
private fun PinRow(pin: NavigationPin, kind: PinKind, order: PinOrder, active: Boolean, isHeld: Boolean, enabled: Boolean, onOpen: () -> Unit, onMenu: () -> Unit, modifier: Modifier) = ShellRow(
    pin.name,
    onClick = onOpen,
    onLongClick = onMenu,
    longClickLabel = t("Video.More Options"),
    enabled = enabled,
    active = active || isHeld,
    minHeight = 56.dp,
    gap = 24.dp,
    radius = 28.dp,
    padding = 8.dp,
    activeTint = Otx.colors.primary,
    modifier = modifier.movesPin(order, kind, pin).destination(active),
    leading = { Box(Modifier.size(24.dp), Alignment.Center) { PinPicture(pin, kind, 32.dp, modifier = Modifier.requiredSize(32.dp)) } },
)

/** Tells screen readers which row leads to the shown page. */
private fun Modifier.destination(isActive: Boolean) = semantics {
    // Before that of the click, which it replaces.
    role = Role.Tab
    selected = isActive
}

/** Moves a pin without dragging it: with Alt and the arrow keys, and by name for TalkBack. */
@Composable
internal fun Modifier.movesPin(order: PinOrder, kind: PinKind, pin: NavigationPin): Modifier {
    val index = order.pins(kind).indexOfFirst { it.id == pin.id }
    val moves = buildList {
        if (index > 0) add(CustomAccessibilityAction(t("User Playlists.Move Up")) { order.move(kind, pin, -1) })
        if (index < order.pins(kind).lastIndex) add(CustomAccessibilityAction(t("User Playlists.Move Down")) { order.move(kind, pin, 1) })
    }
    return onPreviewKeyEvent { event ->
        val offset = if (event.key == Key.DirectionUp) -1 else if (event.key == Key.DirectionDown) 1 else 0
        event.isAltPressed && offset != 0 && (event.type != KeyEventType.KeyDown || order.move(kind, pin, offset))
    }.semantics { customActions = moves }
}

@Composable
internal fun PinPicture(pin: NavigationPin, kind: PinKind, size: Dp, tint: androidx.compose.ui.graphics.Color = Otx.colors.textSecondary, modifier: Modifier = Modifier) {
    if (pin.emoji != null) Box(modifier.size(size), contentAlignment = Alignment.Center) { Text(pin.emoji, style = ShellType.title) }
    else ShellPicture(pin.image, pin.icon ?: "list", size, modifier, shape = if (kind == PinKind.Channels) CircleShape else Otx.shapes.small, tint = tint, iconSize = size)
}
