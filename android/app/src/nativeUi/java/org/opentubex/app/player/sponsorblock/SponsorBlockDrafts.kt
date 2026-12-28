package org.opentubex.app.player.sponsorblock

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.overlays.showSegmentDrafts
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.overlays.ShellOverlays

/** New segments of the viewer, which the core keeps until they are submitted. */
internal object SponsorBlockDrafts {
    fun isAvailable(model: PlayerModel) = model.handle.area == "watch" && Settings.get("useSponsorBlock", false) && Settings.get("sponsorBlockEnableSubmission", false) &&
        !model.controller.state.value.isLive

    /** One key starts a segment and ends it. */
    fun toggle(model: PlayerModel) {
        if (!isAvailable(model)) return
        val isOpen = model.sponsorBlockSubmission.buttons.contains("end")
        model.handle.call(if (isOpen) "sponsorblock.endDraft" else "sponsorblock.startDraft")
    }

    fun openMenu(model: PlayerModel) {
        if (!isAvailable(model)) return
        model.handle.call("sponsorblock.setMenuOpen", buildJsonObject { put("open", true) })
        showSegmentDrafts(model)
    }

    fun clear(model: PlayerModel) {
        if (model.sponsorBlockSubmission.drafts.isEmpty()) return
        ShellOverlays.prompt(
            title = t("Video.Player.SponsorBlock.ClearSegments"),
            message = t("Video.Player.SponsorBlock.ClearSegmentsPrompt"),
            buttons = listOf(
                PromptButton(t("Video.Player.SponsorBlock.ClearSegments"), "trash", destructive = true) { model.handle.call("sponsorblock.clearDrafts") },
                PromptButton(t("Cancel"), "xmark"),
            ),
        )
    }
}
