package org.opentubex.app.shell.organizer

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.startsTabKeys
import org.opentubex.app.design.tabKeys
import org.opentubex.app.shell.DeviceSession
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.SessionInput
import org.opentubex.app.shell.TabDetails
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellPicture
import org.opentubex.app.shell.ui.ShellType

/** Around what the card of a device holds, and around the card */
private val CARD_PADDING = 12.dp
private val CARD_MARGIN = 8.dp

/** The tabs of the user's other devices, one device at a time. */
@Composable
internal fun DeviceTabs(sessions: List<DeviceSession>, bottomInset: Dp) {
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }
    val session = sessions.find { it.key == chosen } ?: sessions.firstOrNull() ?: return
    val border = Otx.colors.border
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().background(Otx.colors.card).drawBehind { drawRect(border, Offset(0f, size.height - 1.dp.toPx()), Size(size.width, 1.dp.toPx())) }
                .horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp, vertical = 4.dp).padding(bottom = 1.dp).selectableGroup()
                .tabKeys(sessions.map(DeviceSession::key), session.key) { chosen = it },
            Arrangement.spacedBy(4.dp),
        ) { for (device in sessions) DeviceChip(device, device.key == session.key) { chosen = device.key } }
        key(session.key) { DeviceCard(session, bottomInset) }
    }
}

@Composable
private fun DeviceCard(session: DeviceSession, bottomInset: Dp) {
    val grid = rememberLazyGridState()
    val card = Otx.colors.card
    val radius = 12.dp * Otx.shapes.roundness
    val border = Otx.colors.border
    LazyVerticalGrid(
        GridCells.Adaptive(144.dp),
        // One card around all of them, of which only what is in view exists.
        Modifier.fillMaxSize().ftScrollbar(grid).drawBehind {
            val layout = grid.layoutInfo
            val first = layout.visibleItemsInfo.firstOrNull() ?: return@drawBehind
            val last = layout.visibleItemsInfo.last()
            val top = if (first.index == 0) first.offset.y - layout.viewportStartOffset - CARD_PADDING.toPx() else -radius.toPx()
            val bottom = if (last.index == layout.totalItemsCount - 1) last.offset.y + last.size.height - layout.viewportStartOffset + CARD_PADDING.toPx() else size.height + radius.toPx()
            drawRoundRect(card, Offset(CARD_MARGIN.toPx(), top), Size(size.width - 2 * CARD_MARGIN.toPx(), bottom - top), CornerRadius(radius.toPx()))
        },
        grid,
        contentPadding = PaddingValues(start = CARD_MARGIN + CARD_PADDING, top = 12.dp + CARD_PADDING, end = CARD_MARGIN + CARD_PADDING, bottom = CARD_PADDING + 36.dp + bottomInset),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "actions", span = { GridItemSpan(maxLineSpan) }) {
            // The line that ends it is as far from the first tabs as it is from the buttons.
            Box(Modifier.drawBehind { drawRect(border, Offset(0f, size.height + 3.dp.toPx()), Size(size.width, 1.dp.toPx())) }.padding(bottom = 5.dp)) { DeviceActions(session) }
        }
        items(session.tabs, key = { it.id }) { tab ->
            val shape = Otx.shapes.small
            Column(
                Modifier
                    .clip(shape)
                    .border(lineWidth(1.dp), border, shape)
                    .clickable(role = Role.Button) {
                        Core.launch("shell.openSession", SessionInput(session.key, tab.id))
                        Organizer.close()
                    }
                    .padding(1.dp),
            ) {
                val icon = tab.icon
                TabPicture(tab.route, TabDetails(tab.id, icon, tab.avatar, thumbnail = tab.thumbnail), image = null)
                TabTitle(tab.title, endPadding = 8.dp) { if (tab.avatar != null || icon != null) ShellPicture(tab.avatar, icon, 16.dp) }
            }
        }
    }
}

@Composable
private fun DeviceChip(device: DeviceSession, isChosen: Boolean, onClick: () -> Unit) {
    val colors = Otx.colors
    PressSurface(
        onClick = onClick,
        role = Role.Tab,
        modifier = Modifier.startsTabKeys(device.key).semantics { selected = isChosen }.heightIn(min = 48.dp),
        color = if (isChosen) colors.token("tab-tint", colors.primary).copy(alpha = 0.2f) else Color.Transparent,
        contentColor = if (isChosen) colors.token("tab-selected-label", colors.text) else colors.textSecondary,
    ) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Box(Modifier.size(13.dp), Alignment.Center) { ShellIcon(device.icon, Modifier.requiredSize(15.6.dp), size = 15.6.dp, tint = if (isChosen) LocalContentColor.current else colors.primary) }
            Text(device.label, style = ShellType.style(13, 16, FontWeight.Medium), maxLines = 1)
        }
    }
}

@Composable
private fun DeviceActions(session: DeviceSession) = Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
    TextAction(t("Settings.Sync Settings.Open All Tabs"), "folder-open", Otx.colors.text) {
        ShellOverlays.prompt(
            title = t("Settings.Sync Settings.Open All Tabs Confirmation"),
            message = session.label,
            buttons = listOf(
                PromptButton(t("Settings.Sync Settings.Open All Tabs"), "folder-open", primary = true) {
                    Core.launch("shell.openSession", SessionInput(session.key))
                    Organizer.close()
                },
                PromptButton(t("Cancel"), "xmark"),
            ),
        )
    }
    TextAction(t("Delete"), "trash", Otx.colors.errorText) {
        ShellOverlays.prompt(
            title = t("Delete"),
            message = session.label,
            buttons = listOf(
                PromptButton(t("Delete"), "trash", destructive = true) { Core.launch("shell.deleteSession", SessionInput(session.key)) },
                PromptButton(t("Cancel"), "xmark"),
            ),
        )
    }
}
