package org.opentubex.app.player.menu

import android.app.Activity
import androidx.compose.runtime.Stable
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.CoreHostActivity
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.items.EffectSheets
import org.opentubex.app.items.sheets.showSaveToPlaylist
import org.opentubex.app.items.sheets.showShareMenu
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.controls.formatTime
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.engine.control.ChapterStep
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.stage.PipWindow
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.overlays.ShellOverlays

/** What the buttons, menus, gestures and keys of the player do. */
@Stable
class PlayerActions(private val model: PlayerModel) {
    private val controller get() = model.controller
    private val activity: Activity? get() = CoreHostActivity.shown as? Activity

    fun togglePlay() {
        if (!model.isCurrent) return WatchSessions.takePlayer(model.handle)
        val state = controller.state.value
        if (state.phase == PlayerState.Phase.ENDED || model.endsHere) replay() else controller.togglePlay()
        model.controls.touch()
    }

    fun replay() {
        model.endsHere = false
        if (model.page.countdown != null) model.handle.action("cancelCountdown")
        controller.seekTo(0.0)
        controller.play()
        model.controls.show()
    }

    /** Goes to another chapter and names it. False when there is none. */
    fun stepChapter(step: ChapterStep): Boolean {
        val index = controller.seekToChapter(step) ?: return false
        model.endsHere = false
        model.popup.show(model.chapters.getOrNull(index)?.title.orEmpty(), if (step == ChapterStep.NEXT) "forward-step" else "backward-step")
        return true
    }

    fun stepSeekHistory(forward: Boolean) {
        val position = controller.stepSeekHistory(forward)
        if (position != null) model.popup.show(formatTime(position), if (forward) "redo" else "arrow-rotate-left")
        else ShellOverlays.toast(Toast(t(if (forward) "Video.Player.Seek History.Nothing to redo" else "Video.Player.Seek History.Nothing to undo"), "clock-rotate-left"))
    }

    fun enterPictureInPicture() {
        PipWindow.enter()
    }

    fun takeScreenshot() {
        Screenshots.take(activity ?: return, model)
    }

    fun takeNote() = TimestampNotes.write(model)
    fun addMarker() = TimestampNotes.addMarker(model)

    fun share() = showShareMenu(model.shareInput()) { controller.position.takeIf { model.isCurrent } }

    fun toggleQuickBookmark() = model.handle.action("action", buildJsonObject { put("id", "quickBookmark") })

    fun addToPlaylist() = showSaveToPlaylist(model.savedVideo())

    fun download() = EffectSheets.show("download", buildJsonObject {
        if (model.page.isExternal) put("externalUrl", model.page.externalUrl) else put("videoId", model.page.videoId)
        put("title", model.page.title)
        model.page.thumbnail?.let { put("thumbnail", it) }
    })

    fun toggleAutoplay() = model.handle.action("toggleAutoplay")
    fun toggleVoiceOver() = model.handle.action("toggleVoiceOver")

    val canSaveSpeed: Boolean get() = Settings.get("enableChannelSettings", true) && !Settings.get("autoUpdateChannelPlaybackSpeeds", false) && model.page.channelId.isNotEmpty() && model.handle.area == "watch"

    /** Remembers the speed for every video of the channel, or forgets it. */
    fun saveSpeedForChannel(saves: Boolean) =
        model.handle.action(if (saves) "saveChannelSetting" else "forgetChannelSetting", buildJsonObject { put("type", "playbackSpeed") })

    fun lockControls() {
        model.controls.closeMenu()
        model.controls.hide()
        model.controls.isLocked = true
    }
}

/** The video as playlists save it. */
private fun PlayerModel.savedVideo() = buildJsonObject {
    put("type", "video")
    put("videoId", page.videoId)
    put("title", page.title)
    put("author", page.channelName)
    put("authorId", page.channelId)
    put("lengthSeconds", JsonPrimitive(page.duration.toLong()))
    page.thumbnail?.let { put("thumbnail", it) }
}
