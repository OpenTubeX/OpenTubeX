package org.opentubex.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.t
import org.opentubex.app.design.*

/** The corners of a tile in a group of tiles that touch: round outside, and nearly square between them. */
@Composable
internal fun groupShape(isFirst: Boolean, isLast: Boolean): Shape {
    val round = 20.dp * Otx.shapes.roundness
    val inner = 4.dp * Otx.shapes.roundness
    val top = if (isFirst) round else inner
    val bottom = if (isLast) round else inner
    return remember(top, bottom) { RoundedCornerShape(top, top, bottom, bottom) }
}

/** A row of the menu, of a list of tabs, or of the search results, which are [spacious]. */
@Composable
internal fun SettingsTile(
    icon: String?,
    hue: Float,
    isFirst: Boolean,
    isLast: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    isActive: Boolean = false,
    spacious: Boolean = false,
    content: @Composable () -> Unit,
) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val shape = groupShape(isFirst || isActive, isLast || isActive)
    Row(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .then(if (isActive) Modifier.background(colors.selected) else Modifier.background(colors.section, shape))
            .focusRing(interactions, 20.dp * Otx.shapes.roundness)
            .clickable(interactions, androidx.compose.material3.ripple(color = colors.text), role = Role.Button, onClick = onClick)
            .semantics { if (isActive) selected = true }
            .heightIn(min = if (spacious) maxOf(56.dp, 40.dp + 24.dp * Otx.density) else maxOf(48.dp, 32.dp + 24.dp * Otx.density))
            .padding(start = if (spacious) 16.dp else 12.dp, end = if (spacious) 16.dp else 14.dp, top = 8.dp * Otx.density, bottom = 8.dp * Otx.density),
        Arrangement.spacedBy(if (spacious) 16.dp else 14.dp),
        Alignment.CenterVertically,
    ) {
        if (spacious) HueIcon(icon, hue, size = 24.dp + 12.dp * Otx.density, iconSize = 19.2.dp) else HueIcon(icon, hue, isActive)
        Column(Modifier.weight(1f)) { content() }
    }
}

@Composable
internal fun HueIcon(icon: String?, hue: Float, isActive: Boolean = false, size: Dp = 28.dp + 12.dp * Otx.density, shape: Shape = CircleShape, iconSize: Dp = 21.6.dp) {
    val colors = Otx.colors
    val look = remember(colors, hue, isActive) { if (isActive) colors.activeHue(hue) else colors.hueContainer(hue) }
    Box(Modifier.size(size).background(look.container, shape), Alignment.Center) {
        if (icon != null) FtIcon(icon, null, Modifier.size(iconSize), look.content)
    }
}

private fun OtxColors.activeHue(hue: Float): ButtonColor =
    if (isDark) ButtonColor(Oklch(0.80f, 0.13f, hue).toColor(), Oklch(0.24f, 0.08f, hue).toColor()) else ButtonColor(Oklch(0.52f, 0.17f, hue).toColor(), Oklch(0.98f, 0.02f, hue).toColor())

@Composable
internal fun SettingsMenu(tree: SettingsTree, active: String?, modifier: Modifier = Modifier) {
    val place = LocalSettingsScope.current.place
    val padding = 12.dp * Otx.density
    // A remote starts at the open category, as it has no pointer that could go there.
    val focus = remember { FocusRequester() }
    val moves = movesWithKeys()
    LaunchedEffect(moves) { if (moves) runCatching { focus.requestFocus() } }
    val first = active ?: place.lastCategory ?: tree.categories.first().id
    val scroll = rememberScroll(SettingsPath())
    LazyColumn(
        modifier.ftScrollbar(scroll),
        scroll,
        PaddingValues(start = padding, top = padding, end = padding, bottom = padding + LocalPageInsets.current.calculateBottomPadding()),
    ) {
        tree.categories.forEachIndexed { index, category ->
            val previous = tree.categories.getOrNull(index - 1)
            val next = tree.categories.getOrNull(index + 1)
            item(category.id, "tile") {
                val startsGroup = previous?.group != category.group
                if (previous != null) Spacer(Modifier.height(if (startsGroup) 10.dp * Otx.density else 2.dp))
                val isActive = category.id == active
                SettingsTile(category.icon, category.hue, startsGroup, next?.group != category.group, {
                    place.query = ""
                    place.openCategory(category, SettingsPages.states?.hiddenTabs.orEmpty())
                }, if (category.id == first) Modifier.focusRequester(focus) else Modifier, isActive = isActive) {
                    Text(t(category.titleKey), color = if (isActive) Otx.colors.onSelected else Otx.colors.text, style = if (isActive) Otx.type.field.copy(fontWeight = FontWeight.SemiBold) else Otx.type.field)
                }
            }
        }
    }
}

/** The tabs of a category as rows, where their names do not fit beside each other. */
@Composable
internal fun TabList(category: SettingsTree.Category, tabs: List<SettingsTree.Tab>) {
    val place = LocalSettingsScope.current.place
    val padding = 12.dp * Otx.density
    LazyColumn(Modifier, rememberScroll(SettingsPath(category.id)), PaddingValues(padding, padding, padding, padding + LocalPageInsets.current.calculateBottomPadding()), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        tabs.forEachIndexed { index, tab ->
            item(tab.id, "tile") {
                SettingsTile(tab.icon ?: category.icon, category.hue, index == 0, index == tabs.lastIndex, { place.openTab(tab.id) }) {
                    Text(t(tab.labelKey.orEmpty()), style = Otx.type.field)
                }
            }
        }
    }
}

/** How the names of a category's tabs look in one bar of this width. Small ones let more categories keep their bar. */
@Composable
internal fun tabTextStyle(width: Dp): TextStyle = if (width > 440.dp) Otx.type.field else Otx.type.field.copy(fontSize = 13.sp, lineHeight = 16.sp)

/** Three or more names have their icon above them in a narrow window. */
internal fun stacksTabs(count: Int, width: Dp): Boolean = count > 2 && width <= 600.dp

/** The categories whose tabs do not fit into one bar. */
@Composable
internal fun rememberListedTabs(tree: SettingsTree, width: Dp, isOnePane: Boolean): Set<String> {
    val measurer = rememberTextMeasurer(32)
    val hidden = SettingsPages.states?.hiddenTabs.orEmpty()
    val content = if (isOnePane) width - 28.dp else width * 0.65f - 40.dp
    val density = LocalDensity.current
    val style = tabTextStyle(content).copy(fontWeight = FontWeight.Medium)
    val catalog = org.opentubex.app.core.Translations.catalog
    return remember(tree, content, density, style, hidden, catalog) {
        tree.categories.filter { category ->
            val tabs = category.visibleTabs(hidden)
            if (tabs.size < 2) return@filter false
            // The space around a name, and an icon and a gap where they are beside it.
            val extra = if (stacksTabs(tabs.size, content)) 16.dp else 32.dp + 8.dp + 20.dp
            with(density) { tabs.sumOf { measurer.widthOf(t(it.labelKey.orEmpty()), style) + extra.roundToPx() } > (content - 2.dp).roundToPx() }
        }.mapTo(HashSet()) { it.id }
    }
}

private fun TextMeasurer.widthOf(text: String, style: TextStyle) = measure(AnnotatedString(text), style, maxLines = 1).size.width
