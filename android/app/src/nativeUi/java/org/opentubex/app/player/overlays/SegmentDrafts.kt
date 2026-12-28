package org.opentubex.app.player.overlays

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import java.util.Locale
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtCard
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.Tone
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.items.showSheet
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.sponsorblock.SegmentSubmission
import org.opentubex.app.player.sponsorblock.SponsorBlockDrafts
import org.opentubex.app.shell.ShellActions

private const val GUIDELINES = "https://wiki.sponsor.ajay.app/w/Guidelines"

/** The viewer's new segments: their times and categories, trying them out, and submitting them. */
internal fun showSegmentDrafts(model: PlayerModel) {
    showSheet(t("Video.Player.SponsorBlock.SubmitSegment"), onClosed = { model.handle.call("sponsorblock.setMenuOpen", buildJsonObject { put("open", false) }) }) { close ->
        val submission = model.sponsorBlockSubmission
        // Submitting closes the menu of the core.
        var wasOpen by remember { mutableStateOf(false) }
        if (submission.menuOpen) wasOpen = true else if (wasOpen) DisposableEffect(Unit) { close(); onDispose { } }
        Column(Modifier.weight(1f, fill = false).fillMaxWidth().scrollsWithBar().padding(horizontal = 16.dp).padding(bottom = 16.dp), Arrangement.spacedBy(12.dp)) {
            for (draft in submission.drafts) DraftCard(model, submission, draft)
            if (submission.error.isNotEmpty()) Text(submission.error, color = Otx.colors.errorText, style = Otx.type.supporting)
            Actions(model, submission)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Actions(model: PlayerModel, submission: SegmentSubmission) = FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
    if ("end" in submission.buttons) FtButton(t("Video.Player.SponsorBlock.SetSegmentEndNow"), { model.handle.call("sponsorblock.endDraft") }, icon = "stop")
    else FtButton(t("Video.Player.SponsorBlock.StartSegmentNow"), { model.handle.call("sponsorblock.startDraft") }, icon = "play")
    if ("cancel" in submission.buttons) FtButton(t("Video.Player.SponsorBlock.CancelCurrentSegment"), { model.handle.call("sponsorblock.cancelDraft") }, icon = "xmark")
    if ("clear" in submission.buttons) FtButton(t("Video.Player.SponsorBlock.ClearSegments"), { SponsorBlockDrafts.clear(model) }, icon = "trash", tone = Tone.Destructive)
    FtButton(t("Video.Player.SponsorBlock.Guidelines"), { ShellActions.openLink(GUIDELINES) }, variant = ButtonVariant.Text)
    FtButton(
        t("Video.Player.SponsorBlock.SubmitSegments"), { model.handle.call("sponsorblock.submit") }, icon = "check", variant = ButtonVariant.Filled,
        enabled = !submission.pending && submission.drafts.isNotEmpty(),
    )
}

private fun edit(model: PlayerModel, id: String, change: JsonObjectBuilder.() -> Unit) = model.handle.call("sponsorblock.editDraft", buildJsonObject { put("id", id); change() })

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DraftCard(model: PlayerModel, submission: SegmentSubmission, draft: SegmentSubmission.Draft) = FtCard(Modifier.fillMaxWidth()) {
    fun id() = buildJsonObject { put("id", draft.id) }
    fun preview(mode: String) = model.handle.call("sponsorblock.previewDraft", buildJsonObject { put("id", draft.id); put("mode", mode) })
    Column(Modifier.padding(12.dp), Arrangement.spacedBy(8.dp)) {
        if (!draft.isFullVideo) {
            fun save() = model.handle.call("sponsorblock.saveDraft", id())
            TimeField(
                t("Video.Player.SponsorBlock.StartTimeLabel"), draft.startTime, draft.edit.startTime, { edit(model, draft.id) { put("startTime", it) } }, ::save,
            ) { edit(model, draft.id) { put("startTime", model.controller.position) } }
            if (!draft.isPoint) TimeField(
                t("Video.Player.SponsorBlock.EndTimeLabel"), draft.endTime, draft.edit.endTime, { edit(model, draft.id) { put("endTime", it) } }, ::save,
            ) { edit(model, draft.id) { put("endTime", model.controller.position) } }
        }
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            FtSelect(
                t("Video.Player.SponsorBlock.CategoryLabel"), submission.categories.map { SelectOption(it.id, it.label) }, draft.category, { edit(model, draft.id) { put("category", it) } }, Modifier.weight(1f),
            )
            FtSelect(
                t("Video.Player.SponsorBlock.ActionTypeLabel"), draft.actionTypes.map { SelectOption(it.id, it.label) }, draft.actionType, { edit(model, draft.id) { put("actionType", it) } }, Modifier.weight(1f),
            )
        }
        FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(4.dp)) {
            if (draft.endTime != null && !draft.isFullVideo && !draft.isPoint) FtButton(t("Video.Player.SponsorBlock.PreviewSegment"), { preview("preview") }, icon = if (draft.previewed) "check" else "play")
            if (!draft.isFullVideo) FtButton(t("Video.Player.SponsorBlock.InspectSegment"), { preview("inspect") }, icon = "magnifying-glass")
            FtButton(t("Delete"), { model.handle.call("sponsorblock.deleteDraft", id()) }, icon = "trash", tone = Tone.Destructive, variant = ButtonVariant.Text)
        }
    }
}

/**
 * A time with milliseconds, which can also be the one that plays. What is [typed] reaches the core at once, so that
 * trying out and submitting the segment use it too.
 */
@Composable
private fun TimeField(label: String, seconds: Double?, typed: String, onType: (String) -> Unit, onSave: () -> Unit, onNow: () -> Unit) {
    // What the viewer types until it is saved, as the core answers too late for a text field.
    var draft by remember { mutableStateOf<String?>(null) }
    // What the core has yet to repeat. Any other text is the time as it was saved, also with another button of the segment.
    val sent = remember { mutableListOf<String>() }
    LaunchedEffect(typed) {
        val answered = sent.indexOf(typed)
        if (answered >= 0) sent.subList(0, answered + 1).clear() else draft = null
    }
    val text = draft ?: typed
    fun save() { onSave(); draft = null }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        FtTextField(text, { draft = it; sent += it; onType(it) }, label, Modifier.weight(1f), onSubmit = ::save)
        FtButton(t("Video.Player.SponsorBlock.NowAction"), { onNow(); draft = null })
        if (text != seconds?.let(::preciseTime).orEmpty()) FtButton(t("Video.Player.SponsorBlock.SaveSegment"), ::save, icon = "floppy-disk")
    }
}

private fun preciseTime(seconds: Double): String {
    val milliseconds = Math.round(maxOf(0.0, seconds) * 1000)
    val hours = milliseconds / 3_600_000
    val rest = String.format(Locale.ROOT, "%02d.%03d", milliseconds / 1000 % 60, milliseconds % 1000)
    return if (hours > 0) String.format(Locale.ROOT, "%d:%02d:%s", hours, milliseconds / 60_000 % 60, rest) else "${milliseconds / 60_000}:$rest"
}
