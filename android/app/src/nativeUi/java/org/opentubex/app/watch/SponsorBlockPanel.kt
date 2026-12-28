package org.opentubex.app.watch

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonSize
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtSpinningIcon
import org.opentubex.app.design.HoverTooltip
import org.opentubex.app.design.Otx
import org.opentubex.app.design.OtxMotion
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.ShownEffect
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.parseHexColor
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.tabular
import org.opentubex.app.items.cards.WrapRow

private const val PATH = "Video.Player.SponsorBlock"

@Serializable
private data class SponsorBlockInfo(
    val loading: Boolean = false,
    /** The segment whose vote is on its way. */
    val pending: String? = null,
    val canVote: Boolean = false,
    val segments: List<Segment> = emptyList(),
    val stats: ContributionStats = ContributionStats(),
    val automatic: Boolean = true,
    val channelWhitelisted: Boolean = false,
    val canWhitelistChannel: Boolean = false,
)

@Serializable
private data class Segment(
    val uuid: String,
    val category: String = "",
    val label: String = "",
    val description: String = "",
    val actionType: String = "skip",
    val startTime: Double = 0.0,
    val endTime: Double = 0.0,
    val timeLabel: String = "",
    val color: String = "",
    val locked: Boolean = false,
    /** 1 for up, 0 for down. */
    val userVote: Int? = null,
    val isFullVideo: Boolean = false,
    val canEdit: Boolean = false,
)

@Serializable
private data class ContributionStats(val metrics: List<Metric>? = null, val error: Boolean = false, val loaded: Boolean = false, val loading: Boolean = false)

@Serializable
private data class Metric(val label: String, val value: String)

@Serializable
private data class CategoryOption(val id: String, val label: String)

/** What SponsorBlock knows about the video, with votes on it and how it skips here. */
@Composable
internal fun SponsorBlockPanel(ui: WatchUi, place: PanelPlace, onClose: () -> Unit, modifier: Modifier = Modifier) {
    val info = rememberWatchSlice<SponsorBlockInfo>(ui, "sponsorblock.info")
    val isOffline = ui.state?.offline == true
    val isLoading = info == null || info.loading || (info.canVote && info.stats.loading)
    Column(modifier) {
        PanelHeader(
            t("Settings.SponsorBlock Settings.SponsorBlock Settings"), "shield-halved", place, onClose, iconTint = Color(0xFFFF3636),
            actions = listOf(PanelAction("arrows-rotate", t("$PATH.RefreshInfo"), isBusy = isLoading, isEnabled = !isOffline && !isLoading && info?.pending == null) { ui.run("sponsorblock.refresh") }),
        )
        if (info == null) return@Column Box(Modifier.fillMaxWidth().padding(24.dp), Alignment.Center) { FtLoader() }
        // The core only loads them for the panels that it opens itself, and not for one beside a fullscreen video.
        LaunchedEffect(ui, info.canVote, info.stats.loaded) {
            if (info.canVote && !info.stats.loaded) ui.run("sponsorblock.loadStats")
        }
        var position by remember(ui) { mutableDoubleStateOf(ui.position ?: 0.0) }
        ShownEffect(ui) {
            while (true) {
                ui.position?.let { position = it }
                delay(500)
            }
        }
        var selected by remember { mutableStateOf<String?>(null) }
        val list = rememberLazyListState()
        LazyColumn(panelBody(place).ftScrollbar(list), list, contentPadding = PaddingValues(horizontal = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            item("status") {
                val status = if (info.loading) "InfoPanelLoading" else if (info.segments.isNotEmpty()) "InfoPanelHasSegments" else "InfoPanelNoSegments"
                Text(t("$PATH.$status"), Modifier.fillMaxWidth().padding(start = 8.dp, top = 11.dp, end = 8.dp, bottom = 8.dp), Otx.colors.textSecondary, style = text(13))
            }
            if (info.canVote) item("stats") { Contributions(info.stats) }
            if (info.loading && info.segments.isEmpty()) item("loading") { Box(Modifier.fillMaxWidth().padding(16.dp), Alignment.Center) { FtLoader() } }
            itemsIndexed(info.segments, key = { _, segment -> segment.uuid }) { index, segment ->
                val end = if (segment.actionType == "poi") segment.startTime else segment.endTime
                SegmentRow(
                    ui, segment, info, isFirst = index == 0, isLast = index == info.segments.lastIndex, hasPassed = !segment.isFullVideo && position >= end,
                    isSelected = selected == segment.uuid, isOffline, onSelect = { selected = if (selected == segment.uuid) null else segment.uuid },
                )
            }
            item("footer") { Footer(ui, info) }
        }
    }
}

/** Text whose lines are as high as the font asks for. */
@Composable
private fun text(size: Int, weight: Int = 400) = Otx.type.plain.copy(fontSize = size.sp, lineHeight = (size * 1.28f).sp, fontWeight = FontWeight(weight))

@Composable
private fun Contributions(stats: ContributionStats) = Column(
    Modifier.fillMaxWidth().padding(bottom = 10.dp).clip(Otx.shapes.large).background(Otx.colors.cardInset).padding(10.dp),
    Arrangement.spacedBy(12.dp),
) {
    Text(t("$PATH.ContributionStatsTitle"), style = text(13, 700))
    val metrics = stats.metrics
    if (stats.loaded && !stats.loading && !stats.error && metrics != null) Metrics(metrics)
    else Row(Modifier.heightIn(min = 42.dp), Arrangement.spacedBy(7.dp), Alignment.CenterVertically) {
        val isLoading = stats.loading || !stats.loaded
        if (isLoading) FtSpinningIcon("arrows-rotate", null, Modifier.size(14.4.dp), Otx.colors.textSecondary)
        Text(
            t(if (isLoading) "$PATH.ContributionStatsLoading" else if (stats.error) "$PATH.ContributionStatsError" else "$PATH.ContributionStatsNoUserId"),
            color = Otx.colors.textSecondary, style = text(12).copy(lineHeight = 16.8.sp),
        )
    }
}

/** The labels share a line, and the values below them another one. */
@Composable
private fun Metrics(metrics: List<Metric>) {
    val line = Otx.colors.pressed
    Column(
        Modifier.fillMaxWidth().drawBehind { for (index in 1 until metrics.size) drawRect(line, Offset(size.width * index / metrics.size, 0f), Size(1.dp.toPx(), size.height)) },
        Arrangement.spacedBy(4.dp),
    ) {
        val cell = Modifier.padding(horizontal = 8.dp)
        Row(Modifier.fillMaxWidth()) {
            for (metric in metrics) Text(metric.label, Modifier.weight(1f).then(cell), Otx.colors.textSecondary, textAlign = TextAlign.Center, style = text(12).copy(lineHeight = 15.sp))
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            for (metric in metrics) Text(metric.value, Modifier.weight(1f).then(cell), textAlign = TextAlign.Center, style = text(18, 700).copy(letterSpacing = (-0.01).em).tabular())
        }
    }
}

@Composable
private fun SegmentRow(
    ui: WatchUi,
    segment: Segment,
    info: SponsorBlockInfo,
    isFirst: Boolean,
    isLast: Boolean,
    hasPassed: Boolean,
    isSelected: Boolean,
    isOffline: Boolean,
    onSelect: () -> Unit,
) {
    var isEditing by remember(segment.uuid) { mutableStateOf(false) }
    Column(Modifier.alpha(if (hasPassed) 0.58f else 1f).segment(isFirst, isLast, isCurrent = isSelected)) {
        Row(
            Modifier.fillMaxWidth().rowButton(onSelect, segmentShape(isFirst, isLast && !isSelected)).heightIn(min = 39.dp).padding(horizontal = 8.dp, vertical = 7.dp),
            Arrangement.spacedBy(9.dp),
            Alignment.CenterVertically,
        ) {
            Box(Modifier.size(9.dp).background(parseHexColor(segment.color) ?: Otx.colors.textSecondary, CircleShape))
            Row(Modifier.weight(1f), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
                Text(segment.description.ifEmpty { segment.label }, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = text(14, 600))
                if (segment.locked) FtIcon("lock", t("$PATH.LockedSegment"), Modifier.size(12.dp), Otx.colors.textSecondary)
            }
            Text(segment.timeLabel, color = Otx.colors.textSecondary, maxLines = 1, style = text(12).tabular())
        }
        AnimatedVisibility(isSelected) {
            Column {
                val isFree = info.pending == null
                Row(Modifier.fillMaxWidth().padding(start = 26.dp, end = 8.dp, bottom = 8.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                    // The rest of the row folds the segment again.
                    Box(Modifier.weight(1f).height(28.dp).clickable(remember { MutableInteractionSource() }, indication = null, onClickLabel = t("$PATH.CloseSegmentActions"), role = Role.Button, onClick = onSelect))
                    if (info.canVote) {
                        VoteButton("thumbs-up", t("$PATH.UpvoteSegment"), segment.userVote == 1, isFree) { ui.vote(segment, 1) }
                        VoteButton("thumbs-down", t("$PATH.DownvoteSegment"), segment.userVote == 0, isFree) { ui.vote(segment, 0) }
                        if (segment.canEdit) VoteButton("pencil", t("Edit"), isEditing, isFree && !isOffline) { isEditing = !isEditing }
                    }
                    if (!segment.isFullVideo) {
                        val mutes = segment.actionType == "mute"
                        VoteButton(if (mutes) "volume-xmark" else "forward-fast", t(if (mutes) "$PATH.MuteSegment" else "$PATH.SkipSegment"), tint = Otx.colors.accent) { ui.run("sponsorblock.skip") { put("uuid", segment.uuid) } }
                    }
                }
                if (isEditing && info.canVote) Column(Modifier.fillMaxWidth().padding(start = 8.dp, top = 4.dp, end = 8.dp, bottom = 12.dp), Arrangement.spacedBy(8.dp)) { SegmentEditor(ui, segment, isFree && !isOffline) }
            }
        }
    }
}

private fun WatchUi.vote(segment: Segment, vote: Int) = run("sponsorblock.vote") {
    put("uuid", segment.uuid)
    put("vote", vote)
}

/** @param isActive whether it is on, for a button that keeps a state */
@Composable
private fun VoteButton(icon: String, label: String, isActive: Boolean? = null, isEnabled: Boolean = true, tint: Color = Otx.colors.text, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    fun tinted(alpha: Float) = colors.accent.copy(alpha = alpha).compositeOver(colors.card)
    val isOn = isActive == true
    val style = PressStyle(
        if (isOn) tinted(0.38f) else colors.cardInset, tinted(if (isOn) 0.5f else 0.24f), radius = 8.dp * Otx.shapes.roundness, pressedRadius = 4.dp * Otx.shapes.roundness,
        focus = colors.primary, focusContrast = colors.focusContrast,
    )
    Box(
        Modifier.size(32.dp, 28.dp).alpha(if (isEnabled) 1f else 0.55f).pressSurface(interactions, style, state = isOn)
            .clickable(interactions, indication = null, enabled = isEnabled, role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = label
                if (isActive != null) selected = isActive
            },
        Alignment.Center,
    ) {
        FtIcon(icon, null, Modifier.size(16.dp), if (isOn) colors.accent else tint)
        HoverTooltip(label, interactions)
    }
}

/** Votes for another category, or starts a corrected copy of the segment. */
@Composable
private fun SegmentEditor(ui: WatchUi, segment: Segment, isEnabled: Boolean) {
    var options by remember(segment.uuid) { mutableStateOf<List<CategoryOption>>(emptyList()) }
    var isChoosing by remember(segment.uuid) { mutableStateOf(false) }
    var category by remember(segment.uuid) { mutableStateOf(segment.category) }
    LaunchedEffect(segment.actionType) {
        options = try {
            Core.call<JsonObject, List<CategoryOption>>("sponsorblock.categoryOptions", buildJsonObject { put("actionType", segment.actionType) })
        } catch (error: CoreException) {
            emptyList()
        }
    }
    if (isChoosing) FtSelect(t("$PATH.CategoryLabel"), options.map { SelectOption(it.id, it.label) }, category, { category = it }, Modifier.fillMaxWidth(), enabled = isEnabled)
    WrapRow(8.dp, rowGap = 8.dp) {
        if (isChoosing) FtButton(t("$PATH.SubmitCategoryVote"), {
            ui.run("sponsorblock.voteCategory") { put("uuid", segment.uuid); put("category", category) }
            isChoosing = false
        }, icon = "check", size = ButtonSize.ExtraSmall, enabled = isEnabled && category != segment.category)
        else if (options.size > 1) FtButton(t("$PATH.ChangeCategory"), { isChoosing = true }, icon = "list", size = ButtonSize.ExtraSmall, enabled = isEnabled)
        FtButton(t("$PATH.CopyAndDownvote"), { ui.run("sponsorblock.copyAndDownvote") { put("uuid", segment.uuid) } }, icon = "copy", size = ButtonSize.ExtraSmall, enabled = isEnabled)
        if (isChoosing) FtButton(t("Cancel"), { isChoosing = false }, icon = "xmark", variant = ButtonVariant.Outlined, size = ButtonSize.ExtraSmall, enabled = isEnabled)
    }
}

@Composable
private fun Footer(ui: WatchUi, info: SponsorBlockInfo) = Row(
    Modifier.fillMaxWidth().padding(start = 14.dp, top = 17.dp, end = 14.dp, bottom = 9.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
) {
    val interactions = remember { MutableInteractionSource() }
    val isListed = info.channelWhitelisted
    val state = t(if (info.automatic) "$PATH.AutoSkipOn" else "$PATH.AutoSkipOff")
    Column(
        Modifier.weight(1f).focusRing(interactions).alpha(if (isListed) 0.4f else 1f)
            .toggleable(info.automatic, interactions, indication = null, enabled = !isListed, role = Role.Switch) { enabled -> ui.run("watch.setAutoSkip") { put("enabled", enabled) } }
            .semantics { stateDescription = state },
        Arrangement.spacedBy(5.dp), Alignment.CenterHorizontally,
    ) {
        SkipSwitch(info.automatic)
        Column(verticalArrangement = Arrangement.spacedBy(2.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(t("$PATH.AutoSkipEnabled"), textAlign = TextAlign.Center, style = text(13, 600))
            Text(state, Modifier.clearAndSetSemantics {}, Otx.colors.textSecondary, style = text(11, 600))
        }
    }
    WhitelistButton(isListed, info.canWhitelistChannel, Modifier.weight(1f)) { ui.run("watch.setChannelWhitelisted") { put("whitelisted", !isListed) } }
}

private val GREEN = Color(0xFF00A846)

/** The green switch of SponsorBlock, which is the look of what its row does. */
@Composable
private fun SkipSwitch(isOn: Boolean) {
    val colors = Otx.colors
    val position by animateFloatAsState(if (isOn) 1f else 0f, OtxMotion.fastSpatial())
    val on by animateFloatAsState(if (isOn) 1f else 0f, OtxMotion.fastEffects())
    val pill = RoundedCornerShape(999.dp * Otx.shapes.roundness)
    Box(Modifier.size(46.dp, 26.dp).background(lerp(colors.cardInset, GREEN, on), pill).border(1.dp, lerp(colors.pressed, Color(0xFF00C853), on), pill)) {
        Box(Modifier.offset { IntOffset((4.dp + 20.dp * position).roundToPx(), 4.dp.roundToPx()) }.size(18.dp).shadow(2.dp, CircleShape).background(Color.White, CircleShape), Alignment.Center) {
            FtIcon(if (isOn) "forward-fast" else "pause", null, Modifier.size(9.6.dp), if (isOn) Color(0xFF007732) else Color(0xFF555555))
        }
    }
}

@Composable
private fun WhitelistButton(isListed: Boolean, isEnabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val container = if (isListed) GREEN.copy(alpha = 0.14f).compositeOver(colors.card) else colors.cardInset
    val style = PressStyle(
        container, radius = 12.dp * Otx.shapes.roundness, pressedRadius = 8.dp * Otx.shapes.roundness, border = if (isListed) GREEN else Color.Transparent,
        focus = colors.primary, focusContrast = colors.focusContrast,
    )
    val label = t(if (isListed) "$PATH.RemoveChannelFromWhitelist" else "$PATH.WhitelistChannel")
    Row(
        modifier.alpha(if (isEnabled) 1f else 0.5f).pressSurface(interactions, style, state = isListed)
            .clickable(interactions, indication = null, enabled = isEnabled, role = Role.Button, onClick = onClick)
            .clearAndSetSemantics {
                contentDescription = label
                selected = isListed
                role = Role.Button
                if (isEnabled) onClick { onClick(); true } else disabled()
            }
            .heightIn(min = 48.dp).padding(start = 11.dp, top = 9.dp, end = 13.dp, bottom = 9.dp),
        Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
    ) {
        Box(Modifier.size(30.dp).background(if (isListed) GREEN else colors.card, Otx.shapes.small), Alignment.Center) {
            FtIcon(if (isListed) "check" else "plus", null, Modifier.size(15.6.dp), if (isListed) Color.White else colors.textSecondary)
        }
        Box(Modifier.weight(1f).heightIn(min = 32.5.dp), Alignment.Center) {
            Text(t(if (isListed) "$PATH.ChannelWhitelisted" else "$PATH.WhitelistChannel"), textAlign = TextAlign.Center, style = text(13, 600).copy(lineHeight = 16.25.sp))
        }
    }
}
