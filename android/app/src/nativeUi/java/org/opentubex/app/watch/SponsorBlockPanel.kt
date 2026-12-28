package org.opentubex.app.watch

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonColor
import org.opentubex.app.design.ButtonSize
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtSpinningIcon
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.ShownEffect
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.parseHexColor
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
        var position by remember(ui) { mutableDoubleStateOf(ui.position ?: 0.0) }
        ShownEffect(ui) {
            while (true) {
                ui.position?.let { position = it }
                delay(500)
            }
        }
        var selected by remember { mutableStateOf<String?>(null) }
        val list = rememberLazyListState()
        LazyColumn(panelBody(place).ftScrollbar(list), list, contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            item("status") {
                val status = if (info.loading) "InfoPanelLoading" else if (info.segments.isNotEmpty()) "InfoPanelHasSegments" else "InfoPanelNoSegments"
                Text(t("$PATH.$status"), Modifier.fillMaxWidth().padding(bottom = 8.dp), Otx.colors.textSecondary, style = Otx.type.supporting.copy(fontSize = 13.sp))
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

@Composable
private fun Contributions(stats: ContributionStats) = Column(
    Modifier.fillMaxWidth().padding(bottom = 10.dp).clip(Otx.shapes.large).background(Otx.colors.text.copy(alpha = 0.06f)).padding(12.dp),
    Arrangement.spacedBy(8.dp),
) {
    Text(t("$PATH.ContributionStatsTitle"), style = Otx.type.label.copy(fontWeight = FontWeight.SemiBold))
    val supporting = Otx.type.supporting.copy(fontSize = 13.sp)
    when {
        stats.loading || !stats.loaded -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            FtSpinningIcon("arrows-rotate", null, Modifier.size(16.dp))
            Text(t("$PATH.ContributionStatsLoading"), color = Otx.colors.textSecondary, style = supporting)
        }
        stats.error -> Text(t("$PATH.ContributionStatsError"), color = Otx.colors.textSecondary, style = supporting)
        stats.metrics == null -> Text(t("$PATH.ContributionStatsNoUserId"), color = Otx.colors.textSecondary, style = supporting)
        else -> Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            for (metric in stats.metrics) Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(metric.value, textAlign = TextAlign.Center, style = Otx.type.label.copy(fontWeight = FontWeight.Bold).tabular())
                Text(metric.label, color = Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.caption)
            }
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
    Column(Modifier.segment(isFirst, isLast)) {
        Row(
            Modifier.fillMaxWidth().rowButton(onSelect, segmentShape(isFirst, isLast && !isSelected)).heightIn(min = 44.dp).alpha(if (hasPassed) 0.58f else 1f).padding(horizontal = 14.dp, vertical = 8.dp),
            Arrangement.spacedBy(10.dp),
            Alignment.CenterVertically,
        ) {
            Box(Modifier.size(9.dp).background(parseHexColor(segment.color) ?: Otx.colors.textSecondary, CircleShape))
            Row(Modifier.weight(1f), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                Text(segment.description.ifEmpty { segment.label }, Modifier.weight(1f, fill = false), maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.label.copy(fontWeight = FontWeight.SemiBold))
                if (segment.locked) FtIcon("lock", t("$PATH.LockedSegment"), Modifier.size(14.dp), Otx.colors.textSecondary)
            }
            Text(segment.timeLabel, color = Otx.colors.textSecondary, style = Otx.type.caption.tabular())
        }
        AnimatedVisibility(isSelected) {
            Column(Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, bottom = 8.dp), Arrangement.spacedBy(8.dp)) {
                val isFree = info.pending == null
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
                    if (info.canVote) {
                        VoteButton("thumbs-up", t("$PATH.UpvoteSegment"), segment.userVote == 1, isFree) { ui.vote(segment, 1) }
                        VoteButton("thumbs-down", t("$PATH.DownvoteSegment"), segment.userVote == 0, isFree) { ui.vote(segment, 0) }
                        if (segment.canEdit) VoteButton("pencil", t("Edit"), isEditing, isFree && !isOffline) { isEditing = !isEditing }
                    }
                    if (!segment.isFullVideo) {
                        val mutes = segment.actionType == "mute"
                        VoteButton(if (mutes) "volume-xmark" else "forward-fast", t(if (mutes) "$PATH.MuteSegment" else "$PATH.SkipSegment"), false, true) { ui.run("sponsorblock.skip") { put("uuid", segment.uuid) } }
                    }
                }
                if (isEditing && info.canVote) SegmentEditor(ui, segment, isFree && !isOffline)
            }
        }
    }
}

private fun WatchUi.vote(segment: Segment, vote: Int) = run("sponsorblock.vote") {
    put("uuid", segment.uuid)
    put("vote", vote)
}

@Composable
private fun VoteButton(icon: String, label: String, isActive: Boolean, isEnabled: Boolean, onClick: () -> Unit) = FtIconButton(
    if (isActive && icon.startsWith("thumbs")) "$icon-filled" else icon, label, onClick, size = Otx.window.touchTarget, iconSize = 20.dp, enabled = isEnabled,
    selected = if (isActive) true else null, tint = if (isActive) Otx.colors.accent else Color.Unspecified,
)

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
private fun Footer(ui: WatchUi, info: SponsorBlockInfo) = Column(Modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(10.dp)) {
    FtSwitch(
        t("$PATH.AutoSkipEnabled"), info.automatic, { enabled -> ui.run("watch.setAutoSkip") { put("enabled", enabled) } }, Modifier.fillMaxWidth(),
        description = t(if (info.automatic) "$PATH.AutoSkipOn" else "$PATH.AutoSkipOff"), enabled = !info.channelWhitelisted, trailing = true,
    )
    val isListed = info.channelWhitelisted
    FtButton(
        t(if (isListed) "$PATH.ChannelWhitelisted" else "$PATH.WhitelistChannel"), { ui.run("watch.setChannelWhitelisted") { put("whitelisted", !isListed) } },
        icon = if (isListed) "check" else "plus", variant = if (isListed) ButtonVariant.Filled else ButtonVariant.Tonal, enabled = info.canWhitelistChannel,
        color = if (isListed) ButtonColor(Color(0xFF00A846), Color.White) else null,
    )
}
