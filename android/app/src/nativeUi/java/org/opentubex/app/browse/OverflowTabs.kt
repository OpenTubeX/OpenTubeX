package org.opentubex.app.browse

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.TabKeys
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.startsTabKeys
import org.opentubex.app.design.tabKeys
import org.opentubex.app.model.Tab
import org.opentubex.app.shell.LocalOverlays
import org.opentubex.app.shell.MenuEntry

private val GAP = 6.dp
/** Beside the icons of a tab */
private val ICON_GAP = 8.dp
// Icons are a bit wider than what they show.
private val ICON = DpSize(20.dp, 19.2.dp)
private val ARROW = DpSize(15.dp, 14.4.dp)

/**
 * Tabs in one row that never scrolls. Their icons go first where they do not
 * fit, and then the last tabs move into the menu of one that stands for them.
 */
@Composable
internal fun OverflowTabs(tabs: List<Tab>, selected: String, onSelect: (String) -> Unit, modifier: Modifier = Modifier) = BoxWithConstraints(modifier.fillMaxWidth()) {
    val isLarge = Otx.window.width > 800.dp
    val style = Otx.type.body.copy(fontSize = if (isLarge) 15.sp else 14.4.sp, fontWeight = FontWeight.Medium)
    val side = if (isLarge) 15.dp else 12.dp
    // Room for bold labels, which hovering brings out in the WebView interface.
    val labels = measureLabels(tabs.map(Tab::label), style.copy(fontWeight = FontWeight.Bold))
    val more = measureLabels(listOf(t("More")), style).single()
    val widths = labels.map { it + side * 2 }
    val hasIcons = widths.fold(-GAP) { sum, width -> sum + width + GAP + ICON.width + ICON_GAP } <= maxWidth
    val menuWidth = more + side * 2 + ARROW.width + ICON_GAP
    val shown = if (hasIcons) tabs.size else fittingTabs(widths, maxWidth, menuWidth, selected = tabs.indexOfFirst { it.id == selected }, menuExtra = ARROW.width + ICON_GAP)
    val hidden = tabs.drop(shown)
    val overlays = LocalOverlays.current
    Row(Modifier.selectableGroup().tabKeys(tabs.map(Tab::id), selected, TabKeys.ChooseBeside, onSelect), Arrangement.spacedBy(GAP), Alignment.CenterVertically) {
        for ((index, tab) in tabs.take(shown).withIndex()) TabPill(tab.label, labels[index], style, side, tab.icon.takeIf { hasIcons }, tab.id, tab.id == selected, isMenu = false) { onSelect(tab.id) }
        if (hidden.isNotEmpty()) {
            val chosen = hidden.find { it.id == selected }
            TabPill(chosen?.label ?: t("More"), maxOf(more, if (chosen == null) 0.dp else labels[tabs.indexOf(chosen)]), style, side, null, selected, isSelected = chosen != null, isMenu = true) {
                overlays.menu(t("More"), hidden.map { tab -> MenuEntry(tab.label, tab.icon, checked = if (tab == chosen) true else null) { onSelect(tab.id) } })
            }
        }
    }
}

/** How many of the first tabs fit beside the one for the rest, which shows a [selected] one among those by its name. */
internal fun fittingTabs(widths: List<Dp>, space: Dp, menu: Dp, selected: Int, menuExtra: Dp): Int {
    if (widths.fold(-GAP) { sum, width -> sum + width + GAP } <= space) return widths.size
    for (count in widths.size - 1 downTo 1) {
        val last = if (selected >= count) maxOf(menu, widths[selected] + menuExtra) else menu
        if (widths.take(count).fold(last) { sum, width -> sum + width + GAP } <= space) return count
    }
    return 0
}

/** @param start the tab that the arrow keys go on from */
@Composable
private fun TabPill(label: String, labelWidth: Dp, style: TextStyle, side: Dp, icon: String?, start: String, isSelected: Boolean, isMenu: Boolean, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val tint = colors.token("tab-tint", colors.primary)
    val content = if (isSelected) colors.token("tab-selected-label", colors.text) else colors.textSecondary
    val press = PressStyle(
        if (isSelected) tint.copy(alpha = 0.2f) else Color.Transparent, if (isSelected) tint.copy(alpha = 0.26f) else colors.text.copy(alpha = 0.08f),
        if (isSelected) tint.copy(alpha = 0.28f) else colors.text.copy(alpha = 0.12f), 24.dp * roundness, 12.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast,
    )
    Row(
        Modifier
            .heightIn(min = 48.dp)
            .pressSurface(interactions, press, state = isSelected)
            .clickable(interactions, indication = null, role = if (isMenu) Role.DropdownList else Role.Tab, onClick = onClick)
            .startsTabKeys(start)
            .semantics { selected = isSelected }
            .padding(horizontal = side),
        Arrangement.spacedBy(ICON_GAP),
        Alignment.CenterVertically,
    ) {
        if (icon != null) FtIcon(icon, null, Modifier.size(ICON), if (isSelected) content else colors.primary)
        Text(label, Modifier.weight(1f, fill = false).widthIn(min = labelWidth - LABEL_ROOM), content, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center, style = style)
        if (isMenu) FtIcon("angle-down", null, Modifier.size(ARROW), content)
    }
}
