package org.opentubex.app.browse

import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtDotBadge
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.TabKeys
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.rememberHaptics
import org.opentubex.app.design.startsTabKeys
import org.opentubex.app.design.tabKeys
import org.opentubex.app.model.Tab

/** What tabs show of themselves, the first that fits. */
private enum class TabLabels { WithIcons, Alone, None }

/** @param icon as wide as the picture of a tab, with the space that icons have around what they show */
private class TabSize(val font: TextUnit, val side: Dp, val gap: Dp, val icon: Dp)

private val SMALL_TABS = TabSize(14.4.sp, 4.dp, 0.dp, 17.3.dp)
/** The tabs of a page that is a part of another. */
private val INNER_TABS = TabSize(16.sp, 15.dp, 10.dp, 19.2.dp)

/** Those of a page in wide windows. */
private val pageTabs: TabSize
    @Composable get() = if (Otx.window.width > 1280.dp) TabSize(17.6.sp, 15.dp, 10.dp, 21.1.dp) else TabSize(17.6.sp, 12.dp, 8.dp, 21.1.dp)

/** What [measureLabels] adds, so that rounding never cuts a label. */
internal val LABEL_ROOM = 1.dp

/** The widths of texts on one line, at the current font size. */
@Composable
internal fun measureLabels(labels: List<String>, style: TextStyle): List<Dp> {
    val measurer = rememberTextMeasurer(cacheSize = 32)
    val density = LocalDensity.current
    return remember(labels, style, density, measurer) {
        with(density) { labels.map { measurer.measure(it, style, softWrap = false, maxLines = 1).size.width.toDp() + LABEL_ROOM } }
    }
}

/**
 * The tabs of a header in one row, which never wraps. Where they do not fit,
 * first the icons go, and then the labels.
 *
 * @param fills whether they share the width, as on phones. Otherwise they are as wide as they need.
 * @param isInner whether the page is a part of another, so that they are smaller and in the middle of the width that is left
 * @param showsIcons whether they have icons beside their labels at all
 * @param keys what the keys do in the row
 * @param dots shows a dot on tabs with something new
 */
@Composable
internal fun HeaderTabs(
    tabs: List<Tab>,
    selected: String?,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
    fills: Boolean = Otx.window.isNarrow,
    isInner: Boolean = false,
    showsIcons: Boolean = true,
    keys: TabKeys = TabKeys.Choose,
    dots: Boolean = false,
    onLongClick: ((Tab) -> Unit)? = null,
) {
    if (tabs.isEmpty()) return
    BoxWithConstraints(modifier) {
        val large = if (isInner) INNER_TABS else pageTabs
        val isLarge = !fills && tabsWidth(tabs, large) <= maxWidth
        val size = if (isLarge) large else SMALL_TABS
        val style = tabStyle(size)
        // Room for bold labels, which hovering brings out in the WebView interface.
        val labels = measureLabels(tabs.map(Tab::label), style.copy(fontWeight = FontWeight.Bold))
        val icon = maxOf(size.icon, 18.dp)
        fun widths(mode: TabLabels) = tabs.mapIndexed { index, tab ->
            size.side * 2 + when (mode) {
                TabLabels.WithIcons -> labels[index] + if (tab.icon == null) 0.dp else icon + 8.dp
                TabLabels.Alone -> labels[index]
                TabLabels.None -> icon
            }
        }
        val spacing = size.gap * (tabs.size - 1)
        val mode = TabLabels.entries.filter { showsIcons || it == TabLabels.Alone }.firstOrNull { mode -> widths(mode).fold(spacing) { sum, width -> sum + width } <= maxWidth }
            ?: if (showsIcons) TabLabels.None else TabLabels.Alone
        val natural = widths(mode)
        val rest = (maxWidth - natural.fold(spacing) { sum, width -> sum + width }) / tabs.size
        // Labels that fit in no way get shorter instead.
        val extra = if (isLarge) 0.dp else if (rest < 0.dp) rest else if (fills || mode == TabLabels.None) rest else minOf(rest, 24.dp)
        Row(
            Modifier.fillMaxWidth().selectableGroup().tabKeys(tabs.map(Tab::id), selected, keys) { it?.let(onSelect) },
            Arrangement.spacedBy(size.gap, if (isInner) Alignment.CenterHorizontally else Alignment.Start),
            Alignment.CenterVertically,
        ) {
            tabs.forEachIndexed { index, tab ->
                HeaderTab(
                    tab, tab.id == selected, mode, labels[index].takeIf { extra >= 0.dp }, style, size.icon, dots && tab.hasNew, Modifier.width(maxOf(24.dp, natural[index] + extra)),
                    onLongClick?.let { { it(tab) } },
                ) { onSelect(tab.id) }
            }
        }
    }
}

@Composable
private fun tabStyle(size: TabSize): TextStyle = Otx.type.body.copy(fontSize = size.font)

/** How wide the tabs are at their full size, in wide windows. A bit more, so that they still fit once it is rounded to pixels. */
@Composable
internal fun headerTabsWidth(tabs: List<Tab>): Dp = tabsWidth(tabs, pageTabs) + 1.dp

@Composable
private fun tabsWidth(tabs: List<Tab>, size: TabSize): Dp =
    measureLabels(tabs.map(Tab::label), tabStyle(size).copy(fontWeight = FontWeight.Bold)).fold(size.gap * (tabs.size - 1)) { sum, label -> sum + label + size.side * 2 + size.icon + 8.dp }

@Composable
private fun HeaderTab(tab: Tab, isSelected: Boolean, mode: TabLabels, labelWidth: Dp?, style: TextStyle, iconSize: Dp, hasDot: Boolean, modifier: Modifier, onLongClick: (() -> Unit)?, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val haptics = rememberHaptics()
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val tint = colors.token("tab-tint", colors.primary)
    val rest = if (isSelected) tint.copy(alpha = 0.2f) else Color.Transparent
    val press = PressStyle(
        rest, if (isSelected) tint.copy(alpha = 0.26f) else colors.text.copy(alpha = 0.08f), if (isSelected) tint.copy(alpha = 0.28f) else colors.text.copy(alpha = 0.12f),
        24.dp * roundness, 12.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast,
    )
    val content = if (isSelected) colors.token("tab-selected-label", colors.text) else colors.textSecondary
    Box(
        modifier
            .heightIn(min = 48.dp)
            .pressSurface(interactions, press, state = isSelected)
            .combinedClickable(
                interactions, indication = null, role = Role.Tab, hapticFeedbackEnabled = false,
                onLongClickLabel = onLongClick?.let { t("Video.More Options") }, onLongClick = onLongClick?.let { { haptics.tap(); it() } }, onClick = onClick,
            )
            .startsTabKeys(tab.id)
            .semantics {
                selected = isSelected
                if (mode == TabLabels.None) contentDescription = tab.label
            },
        Alignment.Center,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (mode != TabLabels.Alone && tab.icon != null) {
                // The loader takes the place of the icon, so that a refresh moves nothing.
                Box(Modifier.size(maxOf(iconSize, 18.dp), iconSize), Alignment.Center) {
                    if (tab.refreshing) FtLoader(LoaderSize.Inline, Modifier.size(16.dp)) else FtIcon(tab.icon, null, Modifier.size(iconSize), if (isSelected) content else colors.primary)
                }
            }
            if (mode != TabLabels.None) {
                Text(tab.label, if (labelWidth == null) Modifier else Modifier.width(labelWidth), content, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center, style = style.copy(fontWeight = FontWeight.Medium))
            }
        }
        if (mode == TabLabels.Alone && tab.refreshing) FtLoader(LoaderSize.Inline, Modifier.align(Alignment.TopEnd).padding(2.dp).size(14.dp))
        if (hasDot) FtDotBadge(Modifier.align(Alignment.TopEnd).padding(top = 8.dp, end = 7.dp).size(6.dp))
    }
}
