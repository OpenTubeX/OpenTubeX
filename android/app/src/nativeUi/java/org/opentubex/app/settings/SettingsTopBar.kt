package org.opentubex.app.settings

import android.content.res.Configuration
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.*

/** The tools show their names from this width on. */
private val LABELED_TOOLS_WIDTH = 1100.dp
private val BUTTON_SIZE = 48.dp
private val GAP = 8.dp
private val HEADER_GLYPH = 19.2.dp
private val CRUMB_ICON = 19.2.dp
/** An arrow between two pages, with the space around it. */
private val SEPARATOR = 28.dp

/** A part of the way to the open page. [path] is null for the page itself. */
internal class Crumb(val title: String, val icon: String?, val path: SettingsPath?)

@Composable
internal fun SettingsTopBar(isOnePane: Boolean, width: Dp, isLocked: Boolean) {
    val scope = LocalSettingsScope.current
    val place = scope.place
    val showsSettings = place.view == SettingsView.Settings && !isLocked
    val hasBack = when {
        isLocked -> false
        place.view == SettingsView.Downloads || place.view == SettingsView.About -> place.canGoBack
        place.view != SettingsView.Settings -> true
        // A search is not a part of the page that it was started from.
        else -> place.query.isEmpty() && place.parent() != null
    }
    // A subpage fills the window, so there is no place for results.
    val showsSearch = showsSettings && place.path.subpages.isEmpty()
    val crumbs = crumbs(isOnePane)
    val style = Otx.type.rowTitle.copy(fontSize = if (width <= 560.dp) 16.sp else 18.sp)
    val tools = if (showsSettings || place.view == SettingsView.Profiles && !isLocked) tools() else emptyList()
    // The way to the page comes first. Where it leaves no room for the tools, they get a line of their own, which can name them.
    val buttons = (if (hasBack) 2 else 1) + tools.size
    val trail = trailWidth(crumbs, style)
    val ownLine = isOnePane && tools.isNotEmpty() && trail + (BUTTON_SIZE + GAP) * buttons > width - 20.dp
    val namesTools = width >= LABELED_TOOLS_WIDTH
    Column(Modifier.fillMaxWidth().background(Otx.colors.navigation).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
        Column(Modifier.padding(horizontal = 10.dp, vertical = 5.dp), Arrangement.spacedBy(GAP)) {
            Row(Modifier.fillMaxWidth().heightIn(min = BUTTON_SIZE), Arrangement.spacedBy(GAP), Alignment.CenterVertically) {
                if (hasBack) FtIconButton("arrow-left", t("Back"), { if (!place.back()) place.openMenu() }, size = BUTTON_SIZE, iconSize = HEADER_GLYPH, tint = Otx.colors.textTertiary)
                Breadcrumb(crumbs, style, Modifier.weight(1f))
                if (showsSearch && !isOnePane) {
                    // The search gives way before the title does.
                    val names = if (namesTools) tools.map { nameWidth(it) - BUTTON_SIZE }.fold(0.dp, Dp::plus) else 0.dp
                    val free = width - 20.dp - trail - (BUTTON_SIZE + GAP) * buttons - names - GAP
                    SearchField(Modifier.width(free.coerceIn(150.dp, 300.dp)))
                }
                if (!ownLine) for (tool in tools) ToolButton(tool, if (namesTools) ToolName.Beside else ToolName.Hidden)
                FtIconButton("xmark", t("Close"), scope.host::close, size = BUTTON_SIZE, iconSize = HEADER_GLYPH, tint = Otx.colors.textTertiary)
            }
            if (ownLine) {
                val named = tools.map { nameWidth(it) }
                val fits = named.fold(0.dp) { sum, name -> sum + name } + GAP * (tools.size - 1) <= width - 20.dp
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(GAP)) {
                    tools.forEachIndexed { index, tool -> ToolButton(tool, if (fits) ToolName.Beside else ToolName.Below, Modifier.weight(named[index].value)) }
                }
            }
            if (showsSearch && isOnePane) SearchField(Modifier.fillMaxWidth())
        }
        HorizontalDivider(thickness = lineWidth(), color = Otx.colors.divider)
    }
}

@Composable
private fun SearchField(modifier: Modifier) {
    val scope = LocalSettingsScope.current
    val place = scope.place
    val focus = LocalFocusManager.current
    val window = Otx.window
    // Down leads to the results, where the field itself would move its cursor to the end.
    val leaves = Modifier.onPreviewKeyEvent { place.query.isNotBlank() && it.key == Key.DirectionDown && it.type == KeyEventType.KeyDown && focus.moveFocus(FocusDirection.Down) }
    val colors = Otx.colors
    val own = remember(colors) { colors.with(mapOf("search-bar-color" to colors.token("settings-search-bar-color", colors.searchBar))) }
    CompositionLocalProvider(LocalOtxColors provides own) {
        FtTextField(
            place.query, { place.query = it }, t("Settings.Search Settings"), modifier.height(Otx.window.touchTarget).then(leaves),
            FieldVariant.Rounded, icon = "magnifying-glass", clearable = true, onSubmit = { scope.openBestMatch(window, focus) },
        )
    }
}

/** @param name what the button says where it has room, and [description] in full */
private class Tool(val icon: String, val name: String, val description: String, val isOpen: Boolean = false, val onClick: () -> Unit)

@Composable
private fun tools(): List<Tool> {
    val scope = LocalSettingsScope.current
    var showsIndicators by remember { mutableStateOf(false) }
    val indicators = t("Settings.Indicators")
    return listOfNotNull(
        if (hasHardwareKeyboard()) {
            Tool("keyboard", t("KeyboardShortcutPrompt.Shortcuts Label"), t("KeyboardShortcutPrompt.Show Keyboard Shortcuts")) { scope.place.openView(SettingsView.Shortcuts) }
        } else null,
        Tool("eye", indicators, indicators, showsIndicators) {
            showsIndicators = true
            scope.overlays.sheet(indicators) { close ->
                DisposableEffect(Unit) { onDispose { showsIndicators = false } }
                Indicators(close)
            }
        },
    )
}

/** What the rows of the settings can point out beside their names. */
@Composable
private fun ColumnScope.Indicators(close: () -> Unit) = Column(Modifier.weight(1f, fill = false).scrollsWithBar().padding(start = 24.dp, top = 8.dp, end = 24.dp), Arrangement.spacedBy(6.dp)) {
    Indicator("highlightChangedSettings", true, t("Settings.Highlight Changed Settings Label"), t("Settings.Highlight Changed Settings"), "pen")
    Indicator("showPerformanceImpactIndicators", false, t("Settings.Performance Impact.Label"), t("Settings.Performance Impact.Show Performance Impact"), "gauge-high")
    Indicator("showNewSettingIndicators", true, t("Global.New"), t("Settings.New Settings.Show New Settings"), "bullhorn")
    FtButton(t("Subscriptions.Mark All as Seen"), { close(); SettingsPages.markSeen() }, Modifier.fillMaxWidth(), "check-double", enabled = SettingsPages.newSettings.isNotEmpty())
}

@Composable
private fun Indicator(setting: String, default: Boolean, label: String, description: String, icon: String) {
    val shows by rememberSetting(setting, default)
    FtSwitch(label, shows, { Settings.update(setting, it) }, Modifier.fillMaxWidth(), description, icon, trailing = true)
}

/** Where a tool shows its name, seen from its icon. */
private enum class ToolName { Hidden, Beside, Below }

@Composable
private fun ToolButton(tool: Tool, name: ToolName, modifier: Modifier = Modifier) {
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val interactions = remember { MutableInteractionSource() }
    val rest = if (tool.isOpen) colors.selected else Color.Transparent
    val touched = colors.token(if (tool.isOpen) "selected-container-hover-color" else "side-nav-hover-color", rest)
    val style = PressStyle(
        rest, touched, touched, radius = (if (tool.isOpen) 12.dp else 24.dp) * roundness, pressedRadius = 12.dp * roundness,
        focus = colors.primary, focusContrast = colors.focusContrast,
    )
    val content = if (tool.isOpen) colors.onSelected else colors.textTertiary
    val surface = modifier.heightIn(min = BUTTON_SIZE).then(if (name == ToolName.Hidden) Modifier.width(BUTTON_SIZE) else Modifier).pressSurface(interactions, style, state = tool.isOpen)
        .clickable(interactions, null, role = Role.Button, onClick = tool.onClick)
        .clearAndSetSemantics { contentDescription = tool.description }
        .padding(horizontal = if (name == ToolName.Hidden) 0.dp else 12.dp)
    val icon = @Composable { FtIcon(tool.icon, null, Modifier.size(HEADER_GLYPH), content) }
    val label = @Composable { Text(tool.name, color = content, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.label) }
    if (name == ToolName.Below) {
        Column(surface, Arrangement.spacedBy(2.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            // The glyph reaches beyond the line that it takes.
            Box(Modifier.size(16.dp).wrapContentSize(unbounded = true)) { icon() }
            label()
        }
    } else {
        Row(surface, Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
            icon()
            if (name == ToolName.Beside) label()
        }
    }
}

@Composable
private fun nameWidth(tool: Tool): Dp = textWidth(tool.name, Otx.type.label) + HEADER_GLYPH + 8.dp + 24.dp

@Composable
internal fun textWidth(text: String, style: TextStyle): Dp {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    return remember(text, style, density) { with(density) { measurer.measure(text, style, maxLines = 1, softWrap = false).size.width.toDp() } }
}

/** How wide the way to the page is with all its names. */
@Composable
private fun trailWidth(crumbs: List<Crumb>, style: TextStyle): Dp {
    var width = SEPARATOR * (crumbs.size - 1)
    for (crumb in crumbs) width += textWidth(crumb.title, style) + (if (crumb.icon != null) CRUMB_ICON + 8.dp else 0.dp)
    return width
}

@Composable
internal fun hasHardwareKeyboard(): Boolean = LocalConfiguration.current.keyboard == Configuration.KEYBOARD_QWERTY

@Composable
private fun crumbs(isOnePane: Boolean): List<Crumb> {
    val place = LocalSettingsScope.current.place
    val root = Crumb(t("Settings.Settings"), "gear", SettingsPath())
    when (place.view) {
        SettingsView.Downloads -> return listOf(Crumb(t("Settings.Download Settings.Download Settings"), "download", null))
        SettingsView.Profiles -> return listOfNotNull(root.takeIf { !isOnePane }, Crumb(t("Profile.Profile Manager"), "users", null))
        SettingsView.About -> return listOf(Crumb(t("About.About"), "circle-info", null))
        SettingsView.Shortcuts -> return listOfNotNull(root.takeIf { !isOnePane }, Crumb(t("KeyboardShortcutPrompt.Keyboard Shortcuts"), "keyboard", null))
        SettingsView.Settings -> {}
    }
    if (place.query.isNotEmpty()) return listOf(root)
    val path = place.path
    val category = SettingsTree.loaded?.category(path.category) ?: return listOf(root)
    val parts = mutableListOf(Crumb(t(category.titleKey), category.icon, SettingsPath(category.id, path.tab.takeIf { category.id !in place.listsTabs })))
    val tab = category.tabs.find { it.id == path.tab }
    if (tab?.labelKey != null && (category.id in place.listsTabs)) parts += Crumb(t(tab.labelKey), tab.icon, path.copy(subpages = emptyList()))
    path.subpages.forEachIndexed { index, subpage ->
        val definition = subpageDefinition(category, path, index)
        parts += Crumb(definition?.first ?: subpage.id, definition?.second, path.copy(subpages = path.subpages.take(index + 1)))
    }
    if (!isOnePane) parts.add(0, root)
    // The page itself leads nowhere.
    return parts.dropLast(1) + parts.last().let { Crumb(it.title, it.icon, null) }
}

/** The way to the open page. Where it is too long, the pages before it give way first, down to their icons. */
@Composable
private fun Breadcrumb(crumbs: List<Crumb>, style: TextStyle, modifier: Modifier) {
    val place = LocalSettingsScope.current.place
    val colors = Otx.colors
    Layout(
        {
            crumbs.forEachIndexed { index, crumb ->
                val isLast = index == crumbs.lastIndex
                Row(
                    if (isLast) Modifier.semantics(mergeDescendants = true) { heading() }
                    else Modifier.clip(Otx.shapes.small).clickable(role = Role.Button) { if (place.view == SettingsView.Settings) place.go(crumb.path!!) else place.openMenu() }.heightIn(min = BUTTON_SIZE),
                    Arrangement.spacedBy(8.dp),
                    Alignment.CenterVertically,
                ) {
                    if (crumb.icon != null) FtIcon(crumb.icon, null, Modifier.requiredSize(CRUMB_ICON), colors.textTertiary)
                    Text(crumb.title, color = if (isLast) colors.text else colors.textTertiary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style)
                }
                if (!isLast) Box(Modifier.width(SEPARATOR), Alignment.Center) { FtIcon("angle-right", null, Modifier.size(15.6.dp), colors.textTertiary) }
            }
        },
        modifier.clipToBounds(),
    ) { measurables, constraints ->
        val total = constraints.maxWidth
        val names = measurables.filterIndexed { index, _ -> index % 2 == 0 }
        val natural = names.map { it.maxIntrinsicWidth(Constraints.Infinity) }
        val icon = CRUMB_ICON.roundToPx()
        val separators = SEPARATOR.roundToPx() * (names.size - 1)
        val last = natural.last().coerceAtMost((total - separators - icon * (names.size - 1)).coerceAtLeast(0))
        val before = natural.dropLast(1)
        val missing = (before.sum() + separators + last - total).coerceAtLeast(0)
        val widths = before.map { (it - missing.toLong() * it / before.sum()).toInt().coerceAtLeast(icon) } + last
        val placeables = measurables.mapIndexed { index, part -> part.measure(Constraints(maxWidth = if (index % 2 == 0) widths[index / 2] else Constraints.Infinity)) }
        val height = maxOf(constraints.minHeight, placeables.maxOf { it.height })
        layout(total, height) {
            var x = 0
            for (part in placeables) {
                part.placeRelative(x, (height - part.height) / 2)
                x += part.width
            }
        }
    }
}
