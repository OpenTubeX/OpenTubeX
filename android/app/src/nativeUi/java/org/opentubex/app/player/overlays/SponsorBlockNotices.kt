package org.opentubex.app.player.overlays

import android.os.SystemClock
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.ShownEffect
import org.opentubex.app.design.elevation
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.player.captions.cssColor
import org.opentubex.app.player.controls.OnVideo
import org.opentubex.app.player.controls.PlayerButton
import org.opentubex.app.player.controls.formatTime
import org.opentubex.app.player.model.ListVideo
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.sponsorblock.SegmentNotice

private val CARD = Color(0xF521252B)

/** Segments that were skipped or that can be, and what plays next, above the controls at the end of the picture. */
@Composable
internal fun SponsorBlockNotices(model: PlayerModel, upNext: ListVideo?, onPlayNext: () -> Unit, onDismissNext: () -> Unit, width: Dp, modifier: Modifier = Modifier) {
    val player = model.sponsorBlock
    if (player.notices.isEmpty() && upNext == null) return
    var now by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    ShownEffect {
        while (true) {
            now = SystemClock.elapsedRealtime()
            // The time of a notice also ends while the video is paused.
            player.update(model.controller.position, model.controller.state.value.isPlaying)
            delay(250)
        }
    }
    val cardWidth = minOf(320.dp, width - 32.dp)
    Column(modifier.widthIn(max = maxOf(cardWidth, minOf(420.dp, width - 24.dp))), Arrangement.spacedBy(10.dp), Alignment.End) {
        if (upNext != null) Card(cardWidth) {
            Header("circle-play", emptyList(), upNext.title, null, isTitle = true, onEdit = null, isEditing = false, onClose = onDismissNext)
            NoticeButton("forward-step", t("Video.Player.Play now"), onClick = onPlayNext)
        }
        for (notice in player.notices) Card(if (player.editing == notice.uuid) minOf(420.dp, width - 24.dp) else cardWidth) {
            val seconds = player.remainingSeconds(notice, model.seeking.position, now)
            Header(
                "shield-halved", notice.colors, textOf(notice), if (notice.isPaused) "" else if (seconds < 60) "${seconds}s" else formatTime(seconds.toDouble()),
                onEdit = if (model.sponsorBlockInfo.canVote && notice.kind != SegmentNotice.Kind.Prompt) ({ player.toggleEditing(notice) }) else null,
                isEditing = player.editing == notice.uuid, onClose = { player.close(notice) },
            )
            if (player.editing == notice.uuid) SegmentVotes(model, notice)
            else NoticeButton(iconOf(notice), actionOf(notice)) { player.act(notice) }
        }
    }
}

private fun textOf(notice: SegmentNotice) = when (notice.kind) {
    SegmentNotice.Kind.Highlight -> t("Video.Player.SponsorBlock.SkippedToHighlight")
    SegmentNotice.Kind.Muted -> t("Video.Player.SponsorBlock.MutedSegment", "segmentCategory" to notice.label)
    SegmentNotice.Kind.Skipped -> t("Video.Player.Skipped segment", "segmentCategory" to notice.label)
    SegmentNotice.Kind.Prompt -> t(if (notice.isMute) "Video.Player.SponsorBlock.MutePrompt" else "Video.Player.SponsorBlock.SkipPrompt", "segmentCategory" to notice.label)
}

private fun actionOf(notice: SegmentNotice) = t(
    when {
        notice.kind == SegmentNotice.Kind.Prompt -> if (notice.isMute) "Video.Player.SponsorBlock.MuteActionType" else "Video.Player.SponsorBlock.SkipPromptAction"
        notice.isMute -> if (notice.isUndone) "Video.Player.SponsorBlock.MuteActionType" else "Video.Player.SponsorBlock.MuteToastUnmute"
        else -> if (notice.isUndone) "Video.Player.SponsorBlock.SkipToastReskip" else "Video.Player.SponsorBlock.SkipToastUnskip"
    },
)

private fun iconOf(notice: SegmentNotice) = when {
    notice.kind == SegmentNotice.Kind.Prompt -> if (notice.isMute) "volume-xmark" else "forward-fast"
    notice.isMute -> if (notice.isUndone) "volume-xmark" else "volume-high"
    else -> if (notice.isUndone) "redo" else "arrow-rotate-left"
}

@Composable
private fun Card(width: Dp, content: @Composable () -> Unit) {
    val shape = Otx.shapes.corner(10.dp)
    Column(
        Modifier
            .widthIn(min = width, max = width)
            .elevation(Elevation.Notice, shape)
            .background(CARD, shape)
            .border(lineWidth(1.dp), Color.White.copy(alpha = 0.14f), shape)
            // Taps beside its buttons do not reach the video.
            .clickable(remember { MutableInteractionSource() }, null) {}
            .padding(horizontal = 12.dp, vertical = 6.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
    ) { content() }
}

@Composable
private fun Header(icon: String, colors: List<String>, text: String, time: String?, isTitle: Boolean = false, onEdit: (() -> Unit)?, isEditing: Boolean, onClose: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (colors.isEmpty()) FtIcon(icon, null, Modifier.size(18.dp), OnVideo)
        // Several categories in one jump show as shields that overlap.
        else colors.forEachIndexed { index, color ->
            Box(Modifier.offset(x = (-6 * index).dp)) {
                if (index > 0) FtIcon(icon, null, Modifier.size(20.dp), CARD.copy(alpha = 1f))
                FtIcon(icon, null, Modifier.size(18.dp), cssColor(color, Color(0xFF39BE70)))
            }
        }
        Text(
            text, Modifier.weight(1f).padding(horizontal = 8.dp), OnVideo,
            style = if (isTitle) Otx.type.label.copy(fontSize = 13.sp).userText() else Otx.type.label.copy(fontWeight = FontWeight.SemiBold), maxLines = if (isTitle) 2 else 1, overflow = TextOverflow.Ellipsis,
        )
        if (time != null) Box(
            Modifier.widthIn(min = 42.dp).clip(Otx.shapes.extraSmall).background(Color.White.copy(alpha = 0.1f)).padding(horizontal = 6.dp, vertical = 2.dp), Alignment.Center,
        ) {
            if (time.isEmpty()) FtIcon("pause", null, Modifier.size(14.dp), OnVideo) else Text(time, color = OnVideo.copy(alpha = 0.88f), style = Otx.type.caption.tabular(), maxLines = 1)
        }
        if (onEdit != null) PlayerButton("pencil", t("Edit"), onEdit, size = 40.dp, shape = 32.dp, iconSize = 18.dp, isOn = isEditing)
        PlayerButton("xmark", t("Close"), onClose, size = 40.dp, shape = 32.dp, iconSize = 18.dp)
    }
}

@Serializable private class OptionsInput(val actionType: String)
@Serializable private class CategoryOption(val id: String, val label: String)

/** Agree with a segment or not, give it another category, or correct it with one of the viewer's own. */
@Composable
private fun SegmentVotes(model: PlayerModel, notice: SegmentNotice) {
    val segment = model.sponsorBlockInfo.segments.find { it.uuid == notice.uuid } ?: return
    val isPending = model.sponsorBlockInfo.pending != null
    val input = buildJsonObject { put("uuid", segment.uuid) }
    val options by produceState(emptyList<CategoryOption>(), segment.actionType) {
        value = try {
            Core.call("sponsorblock.categoryOptions", OptionsInput(segment.actionType))
        } catch (error: CoreException) {
            emptyList()
        }
    }
    var category by remember(segment.category) { mutableStateOf(segment.category) }
    Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
        Row(Modifier, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            for ((vote, icon, label) in listOf(Triple(1, "thumbs-up", "Video.Player.SponsorBlock.UpvoteSegment"), Triple(0, "thumbs-down", "Video.Player.SponsorBlock.DownvoteSegment"))) {
                PlayerButton(
                    icon, t(label), { model.handle.call("sponsorblock.vote", buildJsonObject { put("uuid", segment.uuid); put("vote", vote) }) },
                    fill = if (segment.userVote == vote) Otx.colors.primary else Color.White.copy(alpha = 0.1f), isOn = segment.userVote == vote, enabled = !isPending,
                )
            }
            FtButton(
                t("Video.Player.SponsorBlock.CopyAndDownvote"), { model.handle.call("sponsorblock.copyAndDownvote", input) }, Modifier.weight(1f), icon = "copy", variant = ButtonVariant.Tonal, enabled = !isPending,
            )
        }
        if (options.isNotEmpty()) Row(Modifier.padding(bottom = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            FtSelect(t("Video.Player.SponsorBlock.ChangeCategory"), options.map { SelectOption(it.id, it.label) }, category, { category = it }, Modifier.weight(1f), enabled = !isPending)
            FtButton(
                t("Video.Player.SponsorBlock.SubmitCategoryVote"), { model.handle.call("sponsorblock.voteCategory", buildJsonObject { put("uuid", segment.uuid); put("category", category) }) },
                variant = ButtonVariant.Filled, enabled = !isPending && category != segment.category,
            )
        }
    }
}
