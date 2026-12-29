package org.opentubex.app.design

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.offset
import kotlinx.coroutines.flow.first

/** @param overline what the label is about, above it in segmented tabs that have their icon beside it */
class Tab<out T>(val value: T, val label: String, val icon: String? = null, val enabled: Boolean = true, val overline: String? = null)

/**
 * The tabs of a page. The chosen one has a tinted pill.
 *
 * @param stacks moves the labels below the icons where they do not all fit
 *   beside them. Where they do not fit there either, the longest ones get
 *   shorter, which [stackedTabsFit] tells before. Otherwise the row scrolls.
 * @param bleed how much padding around a row that scrolls its tabs move through, instead of ending before it
 * @param keys what the keys do in the row
 * @param tabModifier for what sets single tabs apart, such as an outline
 */
@Composable
fun <T> FtTabs(
    tabs: List<Tab<T>>,
    selected: T,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    stacks: Boolean = false,
    bleed: Dp = 0.dp,
    keys: TabKeys = TabKeys.Choose,
    tabModifier: @Composable (T) -> Modifier = { Modifier },
) {
    val keyed = Modifier.tabKeys(tabs.filter { it.enabled }.map { it.value }, selected, keys, onSelect)
    if (stacks) {
        FittedRow(
            modifier.then(keyed),
            full = { TabRow(tabs, selected, onSelect, Modifier, tabModifier) },
            stacked = { StackedTabs(tabs, selected, onSelect, tabModifier) },
        )
    } else {
        val scroll = rememberScrollState()
        val inset = with(LocalDensity.current) { bleed.roundToPx() }
        val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
        // Where each tab is in the row
        val places = remember { HashMap<Any?, IntRange>() }
        var placed by remember { mutableStateOf(false) }
        LaunchedEffect(selected, tabs.size) {
            val animates = placed
            snapshotFlow { scroll.viewportSize }.first { it > 0 }
            placed = true
            // Moves only this row. Asking to be brought into view would scroll the page around it too.
            val place = places[selected] ?: return@LaunchedEffect
            val left = inset + (place.first + place.last - scroll.viewportSize) / 2
            // Scrolling starts at the right end then.
            val target = if (isRtl) scroll.maxValue - left else left
            if (animates) scroll.animateScrollTo(target, OtxMotion.defaultSpatial()) else scroll.scrollTo(target)
        }
        TabRow(
            tabs, selected, onSelect, modifier.then(keyed).bleeds(inset).horizontalScroll(scroll).padding(horizontal = bleed), tabModifier,
            onPlaced = { value, coordinates -> coordinates.positionInParent().x.toInt().let { places[value] = it..it + coordinates.size.width } },
        )
    }
}

/** Lets a row reach [inset] pixels into the padding on both of its sides. */
private fun Modifier.bleeds(inset: Int) = if (inset == 0) this else layout { measurable, constraints ->
    val placeable = measurable.measure(constraints.offset(horizontal = 2 * inset))
    layout((placeable.width - 2 * inset).coerceAtLeast(0), placeable.height) { placeable.place(-inset, 0) }
}

@Composable
private fun <T> TabRow(
    tabs: List<Tab<T>>,
    selected: T,
    onSelect: (T) -> Unit,
    modifier: Modifier,
    tabModifier: @Composable (T) -> Modifier,
    onPlaced: ((T, LayoutCoordinates) -> Unit)? = null,
) = Row(modifier.selectableGroup(), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
    for (tab in tabs) {
        val placed = if (onPlaced == null) Modifier else Modifier.onPlaced { onPlaced(tab.value, it) }
        PillTab(tab, tab.value == selected, stacked = false, placed.then(tabModifier(tab.value))) { onSelect(tab.value) }
    }
}

private val STACKED_GAP = 2.dp
private val STACKED_PADDING = 6.dp
private val STACKED_ICON = 18.dp

@Composable
private fun stackedText(): TextStyle = Otx.type.caption.copy(fontWeight = FontWeight.Medium)

/** Tabs that share the row, with small labels below their icons. */
@Composable
private fun <T> StackedTabs(tabs: List<Tab<T>>, selected: T, onSelect: (T) -> Unit, tabModifier: @Composable (T) -> Modifier) = Layout(
    { for (tab in tabs) PillTab(tab, tab.value == selected, stacked = true, tabModifier(tab.value)) { onSelect(tab.value) } },
    Modifier.selectableGroup(),
) { measurables, constraints ->
    val gap = STACKED_GAP.roundToPx()
    val widths = stackedWidths(measurables.map { it.maxIntrinsicWidth(Constraints.Infinity) }, constraints.maxWidth - gap * (measurables.size - 1))
    val height = measurables.indices.maxOfOrNull { measurables[it].minIntrinsicHeight(widths[it]) } ?: 0
    val placeables = measurables.mapIndexed { index, tab -> tab.measure(Constraints.fixed(widths[index], height)) }
    layout(constraints.maxWidth, height) {
        var x = 0
        for (tab in placeables) {
            tab.placeRelative(x, 0)
            x += tab.width + gap
        }
    }
}

/** Spreads what is left of [total] over tabs that all have what they [needed]. Otherwise the widest ones get less. */
internal fun stackedWidths(needed: List<Int>, total: Int): List<Int> {
    val rest = total - needed.sum()
    if (rest >= 0) return needed.mapIndexed { index, width -> width + rest / needed.size + if (index < rest % needed.size) 1 else 0 }
    var left = total.coerceAtLeast(0)
    val widths = needed.toMutableList()
    needed.indices.sortedBy { needed[it] }.forEachIndexed { place, index ->
        widths[index] = needed[index].coerceAtMost(left / (needed.size - place))
        left -= widths[index]
    }
    return widths
}

/** Whether a row of this [width] has room for all labels of its tabs, at least below the icons. */
@Composable
fun <T> stackedTabsFit(tabs: List<Tab<T>>, width: Dp): Boolean =
    labelWidths(tabs, stackedText()).fold(STACKED_GAP * (tabs.size - 1)) { sum, label -> sum + maxOf(label, STACKED_ICON) + STACKED_PADDING * 2 } <= width

/** Whether [FtSegmentedTabs] of this [width] have room for all labels beside their icons. */
@Composable
fun <T> segmentedTabsFit(tabs: List<Tab<T>>, width: Dp, textStyle: TextStyle = Otx.type.field): Boolean {
    val icon = iconSizeFor(textStyle.fontSize) + 8.dp
    return labelWidths(tabs, textStyle.copy(fontWeight = FontWeight.Medium)).zip(tabs).fold(0.dp) { sum, (label, tab) -> sum + label + 32.dp + if (tab.icon == null) 0.dp else icon } <= width
}

@Composable
private fun labelWidths(tabs: List<Tab<*>>, style: TextStyle): List<Dp> {
    val measurer = rememberTextMeasurer(tabs.size)
    // A text that is drawn rounds its width up.
    return with(LocalDensity.current) { tabs.map { measurer.measure(it.label, style, softWrap = false, maxLines = 1).size.width.toDp() + 1.dp } }
}

/** Shows [stacked] where [full] is wider than the space. */
@Composable
private fun FittedRow(modifier: Modifier, full: @Composable () -> Unit, stacked: @Composable () -> Unit) =
    SubcomposeLayout(modifier) { constraints ->
        val measured = subcompose(0, full).map { it.maxIntrinsicWidth(constraints.maxHeight) to it }
        val row = if (measured.sumOf { it.first } <= constraints.maxWidth) measured.map { it.second } else subcompose(1, stacked)
        val placeables = row.map { it.measure(constraints.copy(minWidth = 0)) }
        layout(constraints.constrainWidth(placeables.sumOf { it.width }), placeables.maxOfOrNull { it.height } ?: 0) {
            placeables.forEach { it.placeRelative(0, 0) }
        }
    }

@Composable
private fun <T> PillTab(tab: Tab<T>, selected: Boolean, stacked: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val tint = colors.token("tab-tint", colors.primary)
    val touched = if (selected) tint else colors.text
    // Fully rounded, the pill would cut into the corners of a label at its bottom.
    val radius = (if (stacked) 16.dp else 24.dp) * roundness
    val style = PressStyle(
        Color.Transparent,
        touched.copy(alpha = 0.08f), touched.copy(alpha = if (selected) 0.08f else 0.12f),
        radius = radius, pressedRadius = 12.dp * roundness,
        focus = colors.primary, focusContrast = colors.focusContrast,
    )
    // The pill springs open from its middle while it fades in.
    val fade by animateFloatAsState(if (selected) 1f else 0f, OtxMotion.defaultEffects())
    val width by animateFloatAsState(if (selected) 1f else 0.6f, OtxMotion.defaultSpatial())
    val content = if (selected) colors.token("tab-selected-label", colors.text) else colors.textSecondary
    val iconColor = if (selected) content else colors.primary
    val surface = modifier
        .heightIn(min = Otx.window.touchTarget)
        .alpha(if (tab.enabled) 1f else 0.4f)
        .drawBehind {
            if (fade <= 0f) return@drawBehind
            val pill = Size(size.width * width, size.height)
            drawRoundRect(
                tint.copy(alpha = 0.2f * fade), Offset((size.width - pill.width) / 2, 0f), pill,
                CornerRadius(radius.toPx().coerceAtMost(size.height / 2)),
            )
        }
        .pressSurface(interactions, style)
        .selectable(selected, interactions, indication = null, enabled = tab.enabled, role = Role.Tab, onClick = onClick)
        .startsTabKeys(tab.value)
    if (stacked) {
        Column(surface.padding(STACKED_PADDING), Arrangement.spacedBy(2.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            if (tab.icon != null) FtIcon(tab.icon, null, Modifier.size(STACKED_ICON).requiredSize(21.6.dp), iconColor)
            Text(tab.label, color = content, maxLines = 1, overflow = TextOverflow.Ellipsis, style = stackedText())
        }
    } else {
        Row(surface.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
            val text = Otx.type.field.copy(fontWeight = FontWeight.Medium)
            if (tab.icon != null) FtIcon(tab.icon, null, Modifier.size(iconSizeFor(text.fontSize)), iconColor)
            Text(tab.label, color = content, maxLines = 1, overflow = TextOverflow.Ellipsis, style = text)
        }
    }
}

/**
 * A few exclusive choices in one outline, of equal width unless a longer label
 * needs more. Icons move above the labels where there is no room beside them.
 *
 * @param wraps makes it only as wide as the labels, each of which gets what it needs
 */
@Composable
fun <T> FtSegmentedTabs(
    tabs: List<Tab<T>>,
    selected: T,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    // Like the settings pages: three or more labels in a narrow window leave no room for icons beside them.
    stacked: Boolean = tabs.size > 2 && Otx.window.isNarrow,
    textStyle: TextStyle = Otx.type.field,
    wraps: Boolean = false,
    keys: TabKeys = TabKeys.Choose,
    tabModifier: @Composable (T) -> Modifier = { Modifier },
) {
    val radius = 24.dp * Otx.shapes.roundness
    val divider = Otx.colors.divider
    // Where the lines between the tabs are
    val starts = remember { mutableStateOf(emptyList<Int>()) }
    Layout(
        { for (tab in tabs) SegmentTab(tab, tab.value == selected, stacked, textStyle, if (wraps && tab.overline == null) 12.dp else 16.dp, tabModifier(tab.value)) { onSelect(tab.value) } },
        modifier
            .then(if (wraps) Modifier else Modifier.fillMaxWidth())
            .clip(Otx.shapes.corner(24.dp))
            .drawWithContent {
                drawContent()
                val line = 1.dp.toPx()
                val corner = CornerRadius(radius.toPx().coerceAtMost(size.height / 2))
                drawInnerStroke(divider, 0f, line, Offset.Zero, size, corner)
                for (start in starts.value) drawRect(divider, Offset(start + line / 2, 0f), Size(line, size.height))
            }
            .selectableGroup()
            .tabKeys(tabs.filter { it.enabled }.map { it.value }, selected, keys, onSelect)
            // The room of the outline
            .padding(1.dp),
    ) { measurables, constraints ->
        val needed = measurables.map { it.maxIntrinsicWidth(Constraints.Infinity) }
        val fits = wraps && needed.sum() <= constraints.maxWidth
        val widths = if (fits) needed else segmentWidths(needed, constraints.maxWidth)
        val total = widths.sum()
        val height = measurables.indices.maxOfOrNull { measurables[it].minIntrinsicHeight(widths[it]) } ?: 0
        val placeables = measurables.mapIndexed { index, tab -> tab.measure(Constraints.fixed(widths[index], height)) }
        val ends = widths.runningReduce(Int::plus).dropLast(1)
        val lines = if (layoutDirection == LayoutDirection.Rtl) ends.map { total - it } else ends
        if (starts.value != lines) starts.value = lines
        layout(if (fits) total else constraints.maxWidth, height) {
            placeables.forEachIndexed { index, tab -> tab.placeRelative(if (index == 0) 0 else ends[index - 1], 0) }
        }
    }
}

/** Shares [total] equally among tabs, except that those which [needed] more get that, for as long as everything fits. */
internal fun segmentWidths(needed: List<Int>, total: Int): List<Int> {
    if (needed.isEmpty()) return needed
    val wide = HashSet<Int>()
    if (needed.sum() <= total) {
        while (true) {
            val share = (total - wide.sumOf { needed[it] }) / (needed.size - wide.size).coerceAtLeast(1)
            if (!wide.addAll(needed.indices.filter { it !in wide && needed[it] > share })) break
        }
    }
    val rest = needed.indices.filter { it !in wide }
    val left = total - wide.sumOf { needed[it] }
    return needed.mapIndexed { index, width ->
        if (index in wide) width else left / rest.size + if (rest.indexOf(index) < left % rest.size) 1 else 0
    }
}

@Composable
private fun <T> SegmentTab(tab: Tab<T>, selected: Boolean, stacked: Boolean, textStyle: TextStyle, padding: Dp, modifier: Modifier, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val tint = colors.token("tab-tint", colors.primary)
    val rest = if (selected) tint.copy(alpha = 0.2f) else Color.Transparent
    val touched = if (selected) tint else colors.text
    val style = PressStyle(
        rest,
        if (selected) tint.copy(alpha = 0.26f) else touched.copy(alpha = 0.08f), if (selected) tint.copy(alpha = 0.26f) else touched.copy(alpha = 0.12f),
        focus = colors.primary, focusContrast = colors.focusContrast,
    )
    val content = if (selected) colors.token("tab-selected-label", colors.text) else colors.textSecondary
    val iconColor = if (selected) content else colors.primary
    val text = textStyle.copy(fontWeight = FontWeight.Medium)
    val clickable = modifier
        .heightIn(min = Otx.window.touchTarget)
        .alpha(if (tab.enabled) 1f else 0.4f)
        .pressSurface(interactions, style, state = selected)
        .selectable(selected, interactions, indication = null, enabled = tab.enabled, role = Role.Tab, onClick = onClick)
        .startsTabKeys(tab.value)
        .padding(horizontal = if (stacked) 8.dp else padding, vertical = 8.dp)
    if (stacked) {
        Column(clickable, Arrangement.spacedBy(4.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            // The glyph reaches beyond the line that it takes.
            if (tab.icon != null) FtIcon(tab.icon, null, Modifier.size(with(LocalDensity.current) { text.fontSize.toDp() }).requiredSize(iconSizeFor(text.fontSize)), iconColor)
            Text(tab.label, color = content, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center, style = text)
        }
    } else {
        Row(clickable, Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
            if (tab.icon != null) FtIcon(tab.icon, null, Modifier.size(iconSizeFor(text.fontSize)), iconColor)
            Column(Modifier.weight(1f, fill = false)) {
                if (tab.overline != null) Text(tab.overline, color = content, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.caption)
                Text(tab.label, color = content, maxLines = 1, overflow = TextOverflow.Ellipsis, style = text)
            }
        }
    }
}
