package org.opentubex.app.shell.overlays

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import org.opentubex.app.core.t
import org.opentubex.app.design.Otx
import org.opentubex.app.design.keyFocusArea
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.design.menuKeys
import org.opentubex.app.design.menuRow
import org.opentubex.app.design.usesKeys
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.ui.NestedViews
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellRow
import org.opentubex.app.shell.ui.ShellType

/** The one menu of the app, as a sheet unless a mouse or keyboard opened it. Submenus slide in, and Back returns from them. */
@Composable
internal fun MenuSheet(layer: MenuLayer, onGone: () -> Unit) {
    if (layer.anchor != null) return FloatingMenu(layer, layer.anchor, onGone)
    var path by rememberLayerState(emptyList<MenuEntry>())
    // Keys go on at the entry whose submenu closed.
    var left by rememberLayerState<MenuEntry?>(null)
    BottomSheet(layer.title, layer.isClosing, layer::close, onGone, showsTitle = layer.title != null && path.isEmpty(), titleStyle = Otx.type.plain.copy(fontWeight = FontWeight.Bold), titleLines = if (layer.cutsTitle) 1 else Int.MAX_VALUE, titlePadding = PaddingValues(top = 12.dp, bottom = 12.dp)) {
        val back = {
            left = path.last()
            path = path.dropLast(1)
        }
        NestedViews(path, path.takeIf { it.isNotEmpty() }?.dropLast(1), depth = { it.size }, back, Modifier.weight(1f, fill = false), canGoBack = path.isNotEmpty() && !layer.isClosing) { shown ->
            val parent = shown.lastOrNull()
            // The view that leaves still has the focus for a moment, and gets the next key.
            val backHere = { if (shown == path) back() }
            val open = { entry: MenuEntry -> if (shown == path) path = path + entry }
            Column(Modifier.fillMaxWidth().keyFocusArea(Unit).menuKeys(backHere.takeIf { parent != null }).scrollsWithBar().padding(horizontal = 16.dp), Arrangement.spacedBy(4.dp)) {
                if (parent != null) BackRow(backHere)
                val entries = if (parent == null) layer.entries else parent.submenu.orEmpty()
                val groups = entries.filter(MenuEntry::quickAction).groupBy(MenuEntry::quickGroup).values
                if (groups.isNotEmpty()) Column(Modifier.padding(top = 4.dp), Arrangement.spacedBy(8.dp)) { for (group in groups) QuickActions(group) { layer.choose(it, open) } }
                if (groups.isNotEmpty() && entries.any { !it.quickAction }) MenuDivider(top = 12.dp, bottom = 4.dp)
                val rows = entries.filterNot(MenuEntry::quickAction)
                val hasIcons = rows.any { it.icon != null || it.image != null }
                rows.forEachIndexed { index, entry ->
                    if (entry.startsGroup && index > 0) MenuDivider(inset = 12.dp)
                    MenuRow(entry, hasIcons, startsFocused = entry === left) { layer.choose(entry, open) }
                }
            }
        }
    }
}

private fun MenuLayer.choose(entry: MenuEntry, openSubmenu: (MenuEntry) -> Unit) {
    if (isClosing) return
    if (entry.submenu != null) {
        openSubmenu(entry)
        return
    }
    close()
    entry.onSelect()
}

@Composable
private fun BackRow(onClick: () -> Unit) =
    ShellRow(t("Back"), onClick, Modifier.fillMaxWidth(), icon = "arrow-left", iconSize = 19.2.dp, iconTint = Otx.colors.text, padding = 12.dp)

@Composable
private fun MenuDivider(inset: Dp = 0.dp, top: Dp = 8.dp, bottom: Dp = 8.dp) {
    Box(Modifier.padding(start = inset, top = top, end = inset, bottom = bottom).fillMaxWidth().height(lineWidth()).background(Otx.colors.border))
}

/** The color of what deletes or closes something, in menus of every theme. */
internal val DESTRUCTIVE_LABEL = Color(0xFFD84F4F)

@Composable
private fun MenuRow(entry: MenuEntry, hasIcons: Boolean, startsFocused: Boolean, onClick: () -> Unit) {
    val checked = entry.checked
    val start = remember { FocusRequester() }
    if (startsFocused && usesKeys()) LaunchedEffect(start) { start.requestFocus() }
    val forward = if (LocalLayoutDirection.current == LayoutDirection.Rtl) Key.DirectionLeft else Key.DirectionRight
    val opens = if (entry.submenu == null) Modifier else Modifier.onKeyEvent { event ->
        (event.key == forward && event.type == KeyEventType.KeyDown && !event.isAltPressed).also { if (it) onClick() }
    }
    ShellRow(
        label = entry.label,
        detail = entry.detail,
        icon = entry.icon,
        leading = entry.image?.let { image -> { AsyncImage(image, null, Modifier.size(24.dp).clip(androidx.compose.foundation.shape.CircleShape)) } }
            // Keeps the label in line with those that have an icon.
            ?: if (hasIcons && entry.icon == null) ({ Spacer(Modifier.size(24.dp)) }) else null,
        enabled = entry.enabled,
        iconSize = 19.2.dp,
        padding = 12.dp,
        tint = if (entry.destructive) Otx.colors.errorText else Otx.colors.text,
        modifier = Modifier.fillMaxWidth().then(opens).focusRequester(start).then(if (checked == null) Modifier else Modifier.semantics { stateDescription = if (checked) t("Yes") else t("No") }),
        onClick = onClick,
    ) {
        if (checked == true && entry.icon != "check") ShellIcon("check", size = 20.dp, tint = Otx.colors.primary)
        if (entry.submenu != null) ShellIcon("angle-right", Modifier.offset(x = 7.dp), size = 20.dp)
    }
}

private const val MAX_QUICK_ACTIONS_PER_ROW = 4

/** The most used actions as connected buttons, at most four to a row and evenly spread. */
@Composable
private fun QuickActions(entries: List<MenuEntry>, onSelect: (MenuEntry) -> Unit) {
    if (entries.isEmpty()) return
    val rows = (entries.size + MAX_QUICK_ACTIONS_PER_ROW - 1) / MAX_QUICK_ACTIONS_PER_ROW
    val perRow = (entries.size + rows - 1) / rows
    val isTv = LocalShellLayout.current.isTv
    // Filled, as the usual tint of something selected is hard to tell from the one these rest on.
    val selected = Otx.colors.token("menu-selected-text-color", Otx.colors.primary)
    val outer = 28.dp * Otx.shapes.roundness
    val inner = 8.dp * Otx.shapes.roundness
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (row in entries.chunked(perRow)) {
            SharedRow(2.dp, Modifier.menuRow().fillMaxWidth().clip(Otx.shapes.extraLarge)) {
                row.forEachIndexed { index, entry ->
                    val left = if (index == 0) outer else inner
                    val right = if (index == row.lastIndex) outer else inner
                    val isOn = entry.checked == true
                    val start = remember { FocusRequester() }
                    if (isTv && entry.startsFocused) LaunchedEffect(start) { start.requestFocus() }
                    PressSurface(
                        onClick = { onSelect(entry) },
                        label = entry.label,
                        enabled = entry.enabled,
                        radius = 8.dp,
                        ring = RoundedCornerShape(topStart = left, bottomStart = left, topEnd = right, bottomEnd = right),
                        color = if (isOn) selected else Otx.colors.token("menu-quick-action", Otx.colors.primary.copy(alpha = 0.16f)),
                        contentColor = if (!isOn) Otx.colors.token("menu-quick-action-label", Otx.colors.text) else if (selected.luminance() > 0.4f) Color(0xFF111111) else Color.White,
                        modifier = Modifier.heightIn(min = 56.dp).focusRequester(start),
                    ) {
                        Column(Modifier.padding(horizontal = 4.dp, vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            if (entry.icon != null) Box(Modifier.size(20.dp), Alignment.Center) { ShellIcon(entry.icon, Modifier.requiredSize(24.dp)) }
                            Text(
                                entry.shortLabel ?: entry.label, Modifier.widthIn(max = 168.dp), style = ShellType.label.copy(lineBreak = LineBreak.Heading),
                                maxLines = 3, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
                            )
                        }
                    }
                }
            }
        }
    }
}

/** The [wanted] widths, made smaller in proportion until they fit into [space], but none below [least]. */
private fun shrunk(wanted: List<Int>, space: Int, least: Int): List<Int> {
    val atLeast = mutableSetOf<Int>()
    while (true) {
        val rest = space - atLeast.size * least
        val total = wanted.filterIndexed { index, _ -> index !in atLeast }.sum()
        val widths = wanted.mapIndexed { index, width -> if (index in atLeast) least else width * rest / total }
        val tooSmall = widths.indices.filter { widths[it] < least }
        if (tooSmall.isEmpty()) return widths
        atLeast += tooSmall
    }
}

/** Shares what its children leave of the width between them, so that a long label takes more of it than a short one. */
@Composable
private fun SharedRow(gap: Dp, modifier: Modifier, content: @Composable () -> Unit) = Layout(content, modifier) { measurables, constraints ->
    val space = constraints.maxWidth - gap.roundToPx() * (measurables.size - 1)
    val least = minOf(48.dp.roundToPx(), space / measurables.size)
    val wanted = measurables.map { maxOf(it.maxIntrinsicWidth(Constraints.Infinity), least) }
    val total = wanted.sum()
    val widths = if (total <= space) wanted.map { it + (space - total) / wanted.size } else shrunk(wanted, space, least)
    val height = measurables.zip(widths).maxOf { (child, width) -> child.minIntrinsicHeight(width) }
    val shown = measurables.zip(widths) { child, width -> child.measure(Constraints.fixed(width, height)) }
    layout(constraints.maxWidth, height) {
        var x = 0
        for (child in shown) {
            child.placeRelative(x, 0)
            x += child.width + gap.roundToPx()
        }
    }
}
