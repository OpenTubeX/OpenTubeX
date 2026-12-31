package org.opentubex.app.shell.panels

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.abs
import kotlinx.coroutines.launch
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.FtClampedText
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.Otx
import org.opentubex.app.design.TooltipArea
import org.opentubex.app.design.follow
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.userText
import org.opentubex.app.items.ActiveTabNavigator
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.cardKeys
import org.opentubex.app.shell.IdInput
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.NotificationEntry
import org.opentubex.app.shell.organizer.swipedBy
import org.opentubex.app.shell.overlays.PanelPlace
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellIconButton
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.ShellThumbnail

/**
 * The news of the last days: uploads, streams, replies, downloads and the app's own.
 * @param button that it hangs from in wide windows
 */
internal fun openNotificationCenter(button: Rect? = null) {
    Core.launch("shell.collectNotifications", NoInput())
    ShellOverlays.openPanel(
        PanelPlace.Dropdown, 380.dp, anchor = button,
        title = { t("Notification Center.Notifications") },
        actions = {
            val entries = rememberSlice("shell.notifications", emptyList<NotificationEntry>())
            val isPhone = LocalShellLayout.current.isPhone
            val size = if (isPhone) 48.dp else 36.dp
            val iconSize = if (isPhone) 16.dp else 21.6.dp
            val tint = if (isPhone) Otx.colors.text else Otx.colors.textSecondary
            Row(horizontalArrangement = Arrangement.spacedBy(if (isPhone) 8.dp else 4.dp)) {
                if (entries.any { !it.read }) ShellIconButton("check-double", t("Notification Center.Mark All as Read"), { Core.launch("shell.markNotificationRead", NoInput()) }, size = size, iconSize = iconSize, tint = tint)
                if (entries.isNotEmpty()) ShellIconButton("trash", t("Notification Center.Clear All"), { Core.launch("shell.clearNotifications", NoInput()) }, size = size, iconSize = iconSize, tint = tint)
            }
        },
    ) { close -> NotificationList(close) }
}

@Composable
private fun NotificationList(close: () -> Unit) {
    val entries = rememberSlice<List<NotificationEntry>?>("shell.notifications", null) ?: return
    if (entries.isEmpty()) {
        FtStatusMessage(t("Notification Center.Empty"), if (LocalShellLayout.current.isPhone) Modifier else Modifier.padding(10.dp), icon = "bell-outline", description = t("Notification Center.Empty Hint"), inMenu = !LocalShellLayout.current.isPhone)
        return
    }
    val list = rememberLazyListState()
    // A list at its start shows what comes in, instead of staying at the entry that was first.
    DisposableEffect(entries.first().id) {
        if (!list.canScrollBackward) list.requestScrollToItem(0)
        onDispose {}
    }
    val scope = rememberCoroutineScope()
    val actions = remember { ItemActions(ActiveTabNavigator, scope, onPick = close) }
    LazyColumn((if (LocalShellLayout.current.isPhone) Modifier else Modifier.heightIn(max = 480.dp)).fillMaxWidth().ftScrollbar(list), list, contentPadding = PaddingValues(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        items(entries, key = NotificationEntry::id, contentType = { "notification" }) { entry ->
            val openMenu = entry.url?.let { url -> { actions.openLinkMenu(LinkTarget(url, entry.pageTitle ?: entry.title, isTitle = entry.pageTitle != null)) } }
            NotificationRow(entry, Modifier.animateItem(placementSpec = ShellMotion.settle(200)), openMenu) {
                close()
                Core.launch("shell.openNotification", IdInput(entry.id))
            }
        }
    }
}

@Composable
private fun NotificationRow(entry: NotificationEntry, modifier: Modifier, openMenu: (() -> Unit)?, onOpen: () -> Unit) {
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val swipe = remember(entry.id) { Animatable(0f) }
    var width by remember { mutableFloatStateOf(1f) }
    // A row that could not be removed comes back.
    fun remove() = Core.launch("shell.removeNotification", IdInput(entry.id)) { scope.launch { swipe.animateTo(0f, ShellMotion.settle(160)) } }
    val shape = Otx.shapes.medium
    Row(
        modifier
            .fillMaxWidth()
            .onSizeChanged { width = it.width.toFloat() }
            .swipedBy { swipe.value }
            .clip(shape)
            .background(if (entry.read) Color.Transparent else Otx.colors.primary.copy(alpha = 0.12f))
            .draggable(
                rememberDraggableState { delta -> scope.follow(swipe, swipe.value + delta) },
                Orientation.Horizontal,
                onDragStopped = { velocity ->
                    val isFlick = with(density) { abs(swipe.value) > 24.dp.toPx() && abs(velocity) > 300.dp.toPx() } && velocity > 0 == swipe.value > 0
                    if (abs(swipe.value) > width * 0.35f || isFlick) {
                        swipe.animateTo(if (swipe.value > 0) width else -width, ShellMotion.settle(160))
                        remove()
                    } else swipe.animateTo(0f, ShellMotion.settle(160))
                },
            ),
        verticalAlignment = Alignment.Top,
    ) {
        PressSurface(
            onOpen, Modifier.weight(1f).cardKeys(openMenu, onMark = null), onLongClick = openMenu, longClickLabel = t("Video.More Options"),
            radius = 12.dp, pressedRadius = 12.dp, contentAlignment = Alignment.TopStart,
        ) {
            Row(Modifier.fillMaxWidth().padding(10.dp), Arrangement.spacedBy(12.dp)) {
                NotificationPicture(entry)
                val text = (if (LocalShellLayout.current.isPhone) Otx.type.body.copy(lineHeight = 22.4.sp) else Otx.type.supporting.copy(lineHeight = 19.6.sp)).userText()
                Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (!entry.read) Box(Modifier.padding(top = 7.dp).size(8.dp).background(Otx.colors.primary, CircleShape))
                        FtClampedText(entry.title, maxLines = 3, style = text.copy(fontWeight = FontWeight.Bold))
                    }
                    var isCut by remember { mutableStateOf(false) }
                    if (entry.body.isNotEmpty()) TooltipArea(entry.body.takeIf { isCut }) {
                        FtClampedText(entry.body, style = text) { isCut = it }
                    }
                    Text(entry.time, style = Otx.type.caption.copy(lineHeight = 16.8.sp), color = Otx.colors.textSecondary)
                }
            }
        }
        val (icon, label) = if (entry.read) "xmark" to t("Notification Center.Clear") else "check" to t("Notification Center.Mark as Read")
        // The text ends where the visible button of 36 dp begins, with more room at the end than before it.
        Box(Modifier.width(40.dp).wrapContentWidth(BiasAlignment.Horizontal(0.5f), unbounded = true)) {
            ShellIconButton(
                icon, "$label: ${entry.title}",
                { if (entry.read) remove() else Core.launch("shell.markNotificationRead", IdInput(entry.id)) },
                iconSize = 19.2.dp, tint = Otx.colors.textSecondary, tooltip = label,
            )
        }
    }
}

@Composable
private fun NotificationPicture(entry: NotificationEntry) {
    if (entry.thumbnail == null) {
        ShellIcon(entry.icon, Modifier.padding(top = 2.dp), size = 22.dp, tint = Otx.colors.textSecondary)
        return
    }
    ShellThumbnail(entry.thumbnail, Modifier.width(112.dp), fallbackIcon = entry.icon, progress = entry.progress) {
        Box(Modifier.align(Alignment.BottomEnd).padding(4.dp).background(Color.Black.copy(alpha = 0.7f), Otx.shapes.extraSmall).padding(3.dp)) {
            ShellIcon(entry.icon, size = 13.dp, tint = Color.White)
        }
    }
}
