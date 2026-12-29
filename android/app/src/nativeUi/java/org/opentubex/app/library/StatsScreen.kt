package org.opentubex.app.library

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.Choice
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtRadioList
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtTabs
import org.opentubex.app.design.Otx
import org.opentubex.app.design.OtxPolygons
import org.opentubex.app.design.PolygonShape
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.Tab
import org.opentubex.app.design.Tone
import org.opentubex.app.design.hyphenated
import org.opentubex.app.design.outlineBounds
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemGridScope
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.items.ItemPage
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.cards.open
import org.opentubex.app.items.coreId
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.ImportedSpeeds
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.Select
import org.opentubex.app.model.StatsChart
import org.opentubex.app.model.StatsPage
import org.opentubex.app.model.StatsPoint
import org.opentubex.app.model.StatsReplacement
import org.opentubex.app.model.StatsRow
import org.opentubex.app.model.StatsSummary
import org.opentubex.app.settings.FormDialog
import org.opentubex.app.settings.confirm
import org.opentubex.app.shell.LocalNavigator
import org.opentubex.app.shell.LocalOverlays
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.pages.PageState

@Serializable
private data class StatsChange(val page: String, val device: String? = null, val range: String? = null, val sort: String? = null, val view: String? = null, val showAll: Boolean? = null)

@Serializable
private data class WantedAvatars(val page: String, val ids: List<String>)

@Serializable
private data class SelectChannelGroup(val kind: String, val id: String)

@Serializable
private data class AdjustInput(val speed: Double)

@Serializable
private data class DeviceInput(val deviceId: String)

@Serializable
private data class ReplaceInput(val token: String, val overlap: String)

/** How much was watched, when, and of whom. */
@Composable
internal fun StatsScreen(page: PageState) {
    val id = page.coreId()
    val state = rememberPageSlice<PageInput, StatsPage>("stats.page", PageInput(id))
    fun set(change: StatsChange) = act("stats.set", change)
    var asksToAdjust by rememberSaveable { mutableStateOf(false) }
    var replaced by rememberSaveable { mutableStateOf<String?>(null) }

    // Nothing is recorded without the history.
    LaunchedEffect(state?.visible) { if (state?.visible == false) page.navigator.replace(Route("/history")) }
    LaunchedEffect(state?.asksImportedSpeed) { if (state?.asksImportedSpeed == true) asksToAdjust = true }
    val withoutAvatar = state?.breakdown?.rows.orEmpty().filter { it.groupId == null && it.avatar == null }.map(StatsRow::id)
    LaunchedEffect(withoutAvatar) { if (withoutAvatar.isNotEmpty()) act("stats.avatars", WantedAvatars(id, withoutAvatar)) }

    PageCard {
        ItemGrid(page = ItemPage.Other) {
            item("header") { StatsHeader(state) { set(StatsChange(id, device = it)) } }
            if (state == null) {
                item("loading") { Box(Modifier.fillMaxWidth().padding(vertical = 60.dp), Alignment.Center) { FtLoader() } }
                return@ItemGrid
            }
            item("summary") { Summaries(state.summaries) }
            item("charts") { Charts(state) { set(StatsChange(id, range = it)) } }
            breakdown(state, id, ::set)
            item("footer") { StatsFooter(state, { asksToAdjust = true }) { replaced = state.devices?.value } }
        }
    }
    if (asksToAdjust) AdjustDialog { asksToAdjust = false }
    replaced?.let { source -> ReplaceDialog(source, { replaced = null }) { set(StatsChange(id, device = "local")) } }
}

@Composable
private fun StatsHeader(state: StatsPage?, onDevice: (String) -> Unit) {
    val devices = state?.devices
    val isWide = Otx.window.width > 800.dp
    Column(Modifier.padding(top = 10.dp, bottom = 12.dp), Arrangement.spacedBy(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            PageTitle("chart-line", t("Stats.Stats"), Modifier.weight(1f))
            if (isWide && devices != null) DeviceTabs(devices, onDevice)
        }
        if (!isWide && devices != null) DeviceTabs(devices, onDevice)
    }
}

/** All devices together, or one of them. */
@Composable
private fun DeviceTabs(devices: Select, onSelect: (String) -> Unit) {
    val scroll = rememberScrollState()
    Row(Modifier.fadesAtEdges(scroll).horizontalScroll(scroll).background(Otx.colors.cardInset, Otx.shapes.corner(24.dp)).padding(4.dp).selectableGroup()) {
        val colors = Otx.colors
        val roundness = Otx.shapes.roundness
        for (device in devices.options) {
            val isSelected = device.value == devices.value
            val interactions = remember { MutableInteractionSource() }
            val rest = if (isSelected) colors.selected else Color.Transparent
            val content = if (isSelected) colors.onSelected else colors.textSecondary
            Row(
                Modifier.pressSurface(interactions, PressStyle(rest, if (isSelected) rest else PressStyle.stateLayer(rest, colors.text, 0.08f), radius = 20.dp * roundness, pressedRadius = 12.dp * roundness, focus = colors.primary), isSelected)
                    .selectable(isSelected, interactions, indication = null, role = Role.Tab) { onSelect(device.value) }.height(40.dp).padding(horizontal = 16.dp),
                Arrangement.spacedBy(10.8.dp), Alignment.CenterVertically,
            ) {
                device.icon?.let { FtIcon(it, null, Modifier.size(19.2.dp), content) }
                Text(device.label, color = content, maxLines = 1, style = Otx.type.plain.copy(fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal))
            }
        }
    }
}

/** Shows at which end there is more to scroll to. */
private fun Modifier.fadesAtEdges(scroll: ScrollState): Modifier = graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
    drawContent()
    val fade = 24.dp.toPx() / size.width
    val start = if (scroll.canScrollBackward) fade else 0f
    val end = if (scroll.canScrollForward) 1 - fade else 1f
    drawRect(Brush.horizontalGradient(0f to if (start > 0f) Color.Transparent else Color.Black, start to Color.Black, end to Color.Black, 1f to if (end < 1f) Color.Transparent else Color.Black), blendMode = BlendMode.DstIn)
}

@Composable
private fun Summaries(summaries: List<StatsSummary>) {
    val isWide = Otx.window.width >= 980.dp
    val gap = if (isWide) 14.dp else 8.dp
    Column(Modifier.semantics { contentDescription = t("Stats.Watch time summary"); isTraversalGroup = true }, Arrangement.spacedBy(gap)) {
        for (row in summaries.chunked(if (isWide) 4 else 2)) EqualRow(gap) { for (summary in row) SummaryCard(summary) }
    }
}

/** Shares the width evenly, and gives all children the height of the tallest. */
@Composable
private fun EqualRow(gap: Dp, content: @Composable () -> Unit) = SubcomposeLayout(Modifier.fillMaxWidth()) { constraints ->
    val probes = subcompose("probe", content)
    val width = (constraints.maxWidth - gap.roundToPx() * (probes.size - 1)) / maxOf(1, probes.size)
    val height = probes.maxOfOrNull { it.measure(Constraints(minWidth = width, maxWidth = width)).height } ?: 0
    val shown = subcompose("shown", content).map { it.measure(Constraints.fixed(width, height)) }
    layout(constraints.maxWidth, height) { shown.forEachIndexed { index, card -> card.placeRelative(index * (width + gap.roundToPx()), 0) } }
}

@Composable
private fun SummaryCard(summary: StatsSummary) {
    val isNarrow = Otx.window.isNarrow
    val hint = Otx.type.caption.copy(fontSize = 12.5.sp, lineHeight = 16.sp)
    Row(
        Modifier.background(Otx.colors.cardInset, if (isNarrow) Otx.shapes.large else Otx.shapes.largeIncreased).padding(if (isNarrow) 16.dp else 20.dp).semantics(mergeDescendants = true) { },
        Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(summary.label.uppercase(), color = Otx.colors.textTertiary, style = hint.copy(fontWeight = FontWeight.Bold, letterSpacing = 0.04.em).hyphenated())
            val size = (Otx.window.width.value * 0.023f).coerceIn(21.6f, 32f).sp
            Text(summary.value, Modifier.padding(top = 7.dp, bottom = 2.dp), style = Otx.type.sectionTitle.copy(fontSize = size, lineHeight = size * 1.28f, fontWeight = FontWeight.Bold))
            summary.hint?.let { Text(it, color = Otx.colors.textTertiary, style = hint) }
        }
        if (!isNarrow) summary.icon?.let { icon ->
            ControlFillScope { Box(Modifier.size(44.dp).background(Otx.colors.primary, remember { PolygonShape(OtxPolygons.cookie6) }), Alignment.Center) { FtIcon(icon, null, Modifier.size(22.dp), Otx.colors.onPrimary) } }
        }
    }
}

@Composable
private fun Charts(state: StatsPage, onRange: (String) -> Unit) {
    val chart = state.chart ?: StatsChart()
    val period = @Composable { modifier: Modifier ->
        ChartCard(chart.eyebrow, chart.title, modifier, controls = {
            FtSelect(t("Stats.Period"), state.range.options.map { SelectOption(it.value, it.label) }, state.range.value, onRange, Modifier.width(168.dp).outlineBounds(), icon = "calendar-days")
            Pill(chart.highest)
        }) {
            if (state.hasData) WatchTimeLine(chart.points, t("Stats.Period chart aria", "period" to chart.title), Modifier.padding(top = 20.dp))
            else Box(Modifier.fillMaxWidth().height(260.dp), Alignment.Center) { Text(t("Stats.No data"), color = Otx.colors.textTertiary, textAlign = TextAlign.Center, style = Otx.type.rowTitle) }
        }
    }
    val weekly = @Composable { modifier: Modifier ->
        val highest = state.weeks.maxByOrNull(StatsPoint::seconds)
        ChartCard(t("Stats.Week by week"), t("Stats.Last 8 weeks"), modifier, wraps = false, controls = { Pill(t("Stats.Highest", "duration" to highest?.duration.orEmpty())) }) {
            WeeklyBars(state.weeks, t("Stats.Weekly chart aria"), Modifier.padding(top = 20.dp))
        }
    }
    if (Otx.window.width >= 980.dp) Row(Modifier.padding(top = 14.dp), Arrangement.spacedBy(14.dp)) {
        // As tall as the one whose controls are below its title, so that both end together.
        period(Modifier.weight(1.7f).heightIn(min = 400.dp))
        weekly(Modifier.weight(1f).heightIn(min = 400.dp))
    } else Column(Modifier.padding(top = 14.dp), Arrangement.spacedBy(14.dp)) {
        period(Modifier)
        weekly(Modifier)
    }
}

@Composable
private fun ChartCard(eyebrow: String, title: String, modifier: Modifier, wraps: Boolean = true, controls: @Composable () -> Unit, content: @Composable () -> Unit) {
    val isNarrow = Otx.window.isNarrow
    Column(modifier.fillMaxWidth().background(Otx.colors.cardInset, if (isNarrow) Otx.shapes.large else Otx.shapes.largeIncreased).padding(if (isNarrow) 16.dp else 22.dp)) {
        CardHeading(eyebrow, title, wraps, controls)
        content()
    }
}

/** The name of a card, and its controls beside it, or below where there is little room and they are large. */
@Composable
private fun CardHeading(eyebrow: String, title: String, wraps: Boolean = true, controls: @Composable () -> Unit) = BoxWithConstraints {
    val heading = @Composable { modifier: Modifier ->
        Column(modifier.semantics(mergeDescendants = true) { heading() }) {
            Text(eyebrow.uppercase(), color = Otx.colors.primary, style = Otx.type.caption.copy(lineHeight = 15.4.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.12.em))
            Text(title, Modifier.padding(top = 4.dp), style = Otx.type.sectionTitle.copy(lineHeight = 28.6.sp))
        }
    }
    val controlRow = @Composable { modifier: Modifier ->
        FlowRow(modifier, Arrangement.spacedBy(12.dp), Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) { controls() }
    }
    if (wraps && maxWidth < 520.dp) Column(Modifier.fillMaxWidth()) {
        heading(Modifier)
        controlRow(Modifier.padding(top = 20.dp))
    } else FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Arrangement.spacedBy(14.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        heading(Modifier.padding(end = 12.dp))
        controlRow(Modifier)
    }
}

@Composable
private fun Pill(text: String) = Text(
    text, Modifier.background(Otx.colors.primary.copy(alpha = 0.16f).compositeOver(Otx.colors.cardInset), Otx.shapes.full).padding(horizontal = 12.dp, vertical = 7.dp),
    Otx.colors.textTertiary, style = Otx.type.caption,
)

// --- Channels and groups, as one card of many rows

private fun ItemGridScope.breakdown(state: StatsPage, id: String, set: (StatsChange) -> Unit) {
    val breakdown = state.breakdown ?: return
    item("breakdown") {
        BreakdownPart(isFirst = true, modifier = Modifier.padding(top = 14.dp)) {
            CardHeading(t("Stats.Breakdown"), state.chart?.title.orEmpty()) {
                FtSelect(t("Stats.Sort by"), state.sort.options.map { SelectOption(it.value, it.label) }, state.sort.value, { set(StatsChange(id, sort = it)) }, Modifier.width(173.6.dp).outlineBounds(), icon = "arrow-down-wide-short")
                Pill(breakdown.total)
            }
            if (breakdown.hasGroups) FtTabs(listOf(Tab("channels", t("Stats.Channels"), "users"), Tab("groups", t("Stats.Groups"), "layer-group")), breakdown.view, { set(StatsChange(id, view = it)) }, Modifier.padding(top = 16.dp))
            Spacer(Modifier.height(if (breakdown.hasGroups) 12.dp else 16.dp))
            if (breakdown.rows.isEmpty()) Text(t("Stats.No channel data"), Modifier.fillMaxWidth().padding(vertical = 24.dp), Otx.colors.textTertiary, textAlign = TextAlign.Center, style = Otx.type.rowTitle)
        }
    }
    breakdown.rows.forEachIndexed { index, row -> item("row:${row.id}", "statsRow") { BreakdownPart { BreakdownRow(row, Modifier.padding(top = if (index == 0) 0.dp else 2.dp)) } } }
    item("breakdownEnd") {
        BreakdownPart(isLast = true) {
            if (breakdown.canExpand) {
                val isExpanded = breakdown.rows.size >= breakdown.count || breakdown.rows.size > COLLAPSED_ROWS
                // The rows come in batches, the next one once the end is on screen.
                if (isExpanded) LaunchedEffect(breakdown.rows.size) { if (breakdown.rows.size < breakdown.count) set(StatsChange(id, showAll = true)) }
                FtButton(
                    if (isExpanded) t("Stats.Show fewer") else t("Stats.Show all", "count" to breakdown.count), { set(StatsChange(id, showAll = !isExpanded)) },
                    Modifier.padding(top = 8.dp).align(Alignment.CenterHorizontally), icon = if (isExpanded) "angle-up" else "angle-down",
                )
            }
            for (note in breakdown.notes) Text(note, Modifier.fillMaxWidth().padding(top = 12.dp), Otx.colors.textTertiary, textAlign = TextAlign.Center, style = Otx.type.caption.copy(fontSize = 12.5.sp))
        }
    }
}

/** How many rows show at first, as in src/nativeCore/api/stats.js. */
private const val COLLAPSED_ROWS = 8

@Composable
private fun BreakdownPart(isFirst: Boolean = false, isLast: Boolean = false, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val padding = if (Otx.window.isNarrow) 16.dp else 22.dp
    val corner = (if (Otx.window.isNarrow) 16.dp else 20.dp) * Otx.shapes.roundness
    val top = if (isFirst) corner else 0.dp
    val bottom = if (isLast) corner else 0.dp
    Column(
        modifier.fillMaxWidth().background(Otx.colors.cardInset, RoundedCornerShape(top, top, bottom, bottom)).padding(start = padding, top = if (isFirst) padding else 0.dp, end = padding, bottom = if (isLast) padding else 0.dp),
        content = content,
    )
}

@Composable
private fun BreakdownRow(row: StatsRow, modifier: Modifier) {
    val navigator = LocalNavigator.current
    val actions = rememberItemActions()
    val interactions = remember { MutableInteractionSource() }
    val open: (() -> Unit)? = when {
        row.groupId != null -> ({
            act("groups.select", SelectChannelGroup("subscription", row.groupId))
            navigator.open(Route("/subscriptions"))
        })
        row.route != null -> ({ navigator.open(Route(row.route), PagePreview(row.name, avatar = row.avatar)) })
        else -> null
    }
    val colors = Otx.colors
    val share by animateFloatAsState(row.share, Otx.motion.defaultSpatial(), label = "share")
    Row(
        modifier
            .fillMaxWidth()
            .pressSurface(interactions, PressStyle(Color.Transparent, colors.text.copy(alpha = 0.08f), colors.text.copy(alpha = 0.12f), 12.dp * Otx.shapes.roundness, focus = colors.primary))
            .then(if (open == null) Modifier else Modifier.clickableLink(interactions, row.route?.let { { actions.openLinkMenu(pageLink(it, row.name, row.avatar)) } }, onClick = open))
            .padding(horizontal = if (Otx.window.isNarrow) 8.dp else 12.dp, vertical = 10.dp),
        Arrangement.spacedBy(if (Otx.window.isNarrow) 10.dp else 14.dp),
        Alignment.CenterVertically,
    ) {
        if (row.groupId != null) Box(Modifier.size(36.dp).background(colors.primary, Otx.shapes.medium), Alignment.Center) { ItemIcon(row.icon ?: "layer-group", null, Modifier.size(20.dp), colors.onPrimary) }
        else FtAvatar(row.avatar, 36.dp)
        Column(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(row.name, Modifier.weight(1f).alignByBaseline(), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.rowTitle.copy(lineHeight = 20.6.sp).userText())
                Text(row.duration, Modifier.alignByBaseline(), maxLines = 1, style = Otx.type.plain.copy(fontWeight = FontWeight.Bold).tabular())
            }
            val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
            Canvas(Modifier.fillMaxWidth().height(6.dp)) {
                val radius = CornerRadius(size.height / 2)
                drawRoundRect(colors.textTertiary.copy(alpha = 0.12f), cornerRadius = radius)
                val width = (size.width * share.coerceIn(0f, 1f)).coerceAtLeast(size.height)
                drawRoundRect(colors.primary, Offset(if (isRtl) size.width - width else 0f, 0f), Size(width, size.height), radius)
            }
            Text(row.detail, color = colors.textTertiary, style = Otx.type.caption.copy(fontSize = 12.5.sp, lineHeight = 16.sp))
        }
    }
}

@Composable
private fun StatsFooter(state: StatsPage, onAdjust: () -> Unit, onReplace: () -> Unit) = Column(Modifier.fillMaxWidth().padding(top = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    val overlays = LocalOverlays.current
    if (state.canAdjustImported) Text(t("Stats.Estimate note"), Modifier.padding(bottom = 20.dp), Otx.colors.textTertiary, textAlign = TextAlign.Center, style = Otx.type.caption.copy(fontSize = 12.5.sp, lineHeight = 16.sp))
    val isAlone = listOf(state.canReplaceDevice, state.canAdjustImported, state.canReset).count { it } == 1
    Column(Modifier.align(if (isAlone) Alignment.End else Alignment.CenterHorizontally), Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally) {
        if (state.canReplaceDevice) FtButton(t("Stats.Replace old device"), onReplace, icon = "devices")
        if (state.canAdjustImported) FtButton(t("Stats.Adjust imported watch time"), onAdjust, icon = "clock-rotate-left")
        if (state.canReset) FtButton(t("Stats.Reset statistics"), {
            overlays.confirm(t("Stats.Reset statistics"), t("Stats.Reset confirmation"), t("Stats.Reset"), "trash") { act("stats.reset", NoInput()) }
        }, icon = "trash", tone = Tone.Destructive)
    }
}

/** Watch time from before it was recorded is estimated by the speed that videos were played at. */
@Composable
private fun AdjustDialog(onClosed: () -> Unit) {
    val speeds by produceState<ImportedSpeeds?>(null) { value = ask("stats.importedSpeeds", NoInput()) }
    var picked by rememberSaveable { mutableStateOf<Double?>(null) }
    val speed = picked ?: speeds?.value
    FormDialog(t("Stats.Imported watch time"), onClosed, buttons = { close ->
        FtButton(t("Stats.Apply playback speed"), {
            close()
            if (speed != null) act("stats.adjustImported", AdjustInput(speed))
        }, icon = "check", tone = Tone.Primary, enabled = speed != null)
        FtButton(t("Cancel"), close, icon = "xmark")
    }) {
        Text(t("Stats.Imported watch time explanation"), style = Otx.type.body)
        FtSelect(t("Stats.Playback speed"), speeds?.options.orEmpty().map { SelectOption<Double?>(it.value, it.label) }, speed, { picked = it }, Modifier.fillMaxWidth(), icon = "gauge-high", loading = speeds == null)
        Text(t("Stats.Channel speed note"), color = Otx.colors.textSecondary, style = Otx.type.supporting)
    }
}

/** Adds the statistics of a device that was replaced to this one's, after showing both ways to do so. */
@Composable
private fun ReplaceDialog(deviceId: String, onClosed: () -> Unit, onReplaced: () -> Unit) {
    val preview by produceState<StatsReplacement?>(null) {
        value = ask("stats.replacePreview", DeviceInput(deviceId))
        if (value == null) onClosed()
    }
    val shown = preview ?: return
    var overlap by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var isBusy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    FormDialog(t("Stats.Replace old device"), onClosed, 560.dp, fillsPhones = false, buttons = { close ->
        FtButton(t("Cancel"), close, icon = "xmark", enabled = !isBusy)
        FtButton(if (isBusy) t("Settings.Sync Settings.Syncing statistics") else t("Stats.Replace old device"), {
            isBusy = true
            error = null
            scope.launch {
                try {
                    Core.call<ReplaceInput, JsonElement>("stats.replaceDevice", ReplaceInput(shown.token, overlap!!))
                    onReplaced()
                    close()
                } catch (failure: CoreException) {
                    error = failure.message
                }
                isBusy = false
            }
        }, icon = "check", tone = Tone.Primary, enabled = overlap != null && !isBusy)
    }) {
        Text(t("Stats.Replacement explanation", "device" to shown.sourceName), style = Otx.type.body)
        Inset {
            Total(shown.sourceName, shown.sourceTotal)
            Total(shown.currentName, shown.currentTotal)
        }
        Text(t("Stats.Overlapping days", "count" to shown.overlapDays), style = Otx.type.body)
        Text(t("Stats.Overlapping watch time"), Modifier.semantics { heading() }, style = Otx.type.rowTitle)
        FtRadioList(
            listOf(
                Choice("max", t("Stats.Keep larger daily total"), help = t("Stats.Larger total explanation")),
                Choice("sum", t("Stats.Add daily totals"), help = t("Stats.Add totals explanation")),
            ),
            overlap.orEmpty(), { overlap = it },
        )
        Text(t("Stats.Replacement preservation"), color = Otx.colors.textSecondary, style = Otx.type.supporting)
        Inset(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) { Total(t("Stats.Combined watch time"), when (overlap) { "max" -> shown.results.max; "sum" -> shown.results.sum; else -> "–" }) }
        error?.let { Text(it, Modifier.semantics { liveRegion = LiveRegionMode.Assertive }, Otx.colors.errorText, style = Otx.type.body) }
    }
}

@Composable
private fun Total(name: String, value: String) = Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), Arrangement.spacedBy(12.dp)) {
    Text(name, Modifier.weight(1f), Otx.colors.textSecondary, style = Otx.type.body.userText())
    Text(value, style = Otx.type.rowTitle.tabular())
}
