package org.opentubex.app.shell.organizer

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.Otx
import org.opentubex.app.design.elevation
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.TabDetails
import org.opentubex.app.shell.tabs.TabSession
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellRow
import org.opentubex.app.shell.ui.ShellType
import org.opentubex.app.shell.ui.roundness

/** What to do with the chosen tabs. Floats over the cards. */
@Composable
internal fun OrganizerBar(session: TabSession, details: Map<String, TabDetails>, modifier: Modifier = Modifier) {
    val visible = if (LocalShellLayout.current.width < 340.dp) 2 else 3
    val selected = session.tabs.filter { it.id in Organizer.selection }
    val (main, more) = selectionActions(selected, details, onDone = Organizer::endSelection)
    var showsMore by remember { mutableStateOf(false) }
    if (selected.isEmpty()) showsMore = false
    BackHandler(showsMore) { showsMore = false }
    Column(modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.End) {
        if (showsMore) MoreActions(main.drop(visible).map { MenuEntry(it.label, it.icon, onSelect = it.run) } + more) { showsMore = false }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (selected.isNotEmpty()) ActionGroup {
                for (action in main.take(visible)) Action(action.shortLabel, action.icon, onClick = action.run)
                Action(t("More"), "ellipsis-vertical", onClick = { showsMore = !showsMore })
            }
            MainAction(t("Close"), "rectangle-xmark", description = if (selected.size == 1) t("Close Tab") else tCount("Context Menu.Close Multiple Tabs", selected.size.toLong()), isEnabled = selected.isNotEmpty()) {
                closeTabs(selected, onClosed = Organizer::endSelection)
            }
        }
    }
}

/** What the bar has no room for. */
@Composable
internal fun MoreActions(entries: List<MenuEntry>, gap: Dp = 6.dp, onDone: () -> Unit) {
    val shape = Otx.shapes.large
    Column(Modifier.width(280.dp).elevation(Elevation.FloatingBar, shape).clip(shape).background(Otx.colors.card).padding(8.dp)) {
        for (entry in entries) ShellRow(
            entry.label,
            onClick = {
                onDone()
                entry.onSelect()
            },
            Modifier.fillMaxWidth(), entry.icon, iconSize = 19.2.dp, iconTint = Otx.colors.text, gap = gap, radius = 8.dp, padding = gap,
        )
    }
}

/** Its actions get narrower where the main one beside them leaves too little room. */
@Composable
private fun RowScope.ActionGroup(content: @Composable RowScope.() -> Unit) {
    val shape = RoundedCornerShape(32.dp * roundness())
    Row(Modifier.weight(1f, fill = false).elevation(Elevation.FloatingBar, shape).clip(shape).background(Otx.colors.selected).padding(4.dp), content = content)
}

@Composable
private fun RowScope.Action(label: String, icon: String, onClick: () -> Unit) {
    PressSurface(
        onClick = onClick,
        radius = 28.dp,
        contentColor = Otx.colors.onSelected,
        contentAlignment = Alignment.TopCenter,
        modifier = Modifier.weight(1f, fill = false).width(84.dp).heightIn(min = 56.dp),
    ) { ActionContent(label, icon, 8.dp) }
}

@Composable
private fun MainAction(label: String, icon: String, description: String, isEnabled: Boolean, onClick: () -> Unit) = ControlFillScope {
    val color = Otx.colors.primary
    PressSurface(
        onClick = onClick,
        label = description,
        enabled = isEnabled,
        radius = 16.dp,
        color = color,
        pressedColor = color.copy(alpha = 0.85f),
        contentColor = Otx.colors.onPrimary,
        modifier = Modifier.elevation(Elevation.FloatingBar, RoundedCornerShape(16.dp * roundness())).width(if (LocalShellLayout.current.width < 400.dp) 64.dp else 72.dp).heightIn(min = 64.dp),
        contentAlignment = Alignment.TopCenter,
    ) { ActionContent(label, icon, 12.dp) }
}

@Composable
private fun ActionContent(label: String, icon: String, padding: Dp) {
    Column(Modifier.padding(horizontal = 1.dp, vertical = padding), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Box(Modifier.size(20.dp), Alignment.Center) { ShellIcon(icon, Modifier.requiredSize(24.dp), size = 24.dp) }
        Text(
            label, style = ShellType.style(if (LocalShellLayout.current.width < 400.dp) 11 else 12, 14, FontWeight.Medium),
            textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis,
        )
    }
}
