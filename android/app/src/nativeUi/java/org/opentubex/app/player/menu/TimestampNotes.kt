package org.opentubex.app.player.menu

import kotlin.math.floor
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import org.opentubex.app.CoreHostActivity
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.items.Effects
import org.opentubex.app.items.sheets.copyLink
import org.opentubex.app.library.showNoteEditor
import org.opentubex.app.model.ShareInput
import org.opentubex.app.player.controls.formatTime
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.overlays.ShellOverlays

/** Notes and markers of moments in the video, and links to them. */
internal object TimestampNotes {
    /** Pauses and asks for the text of a note. The video goes on once that is done. */
    fun write(model: PlayerModel) {
        val state = model.controller.state.value
        if (state.isLive || state.key == null) return
        val seconds = floor(model.controller.position)
        // The player can move on to another video meanwhile.
        val video = model.noteVideo()
        val resumes = state.isPlaybackIntended
        model.controller.pause(isBrief = true)
        showNoteEditor(formatTime(seconds), onClosed = { if (resumes) model.controller.play() }) { text ->
            try {
                val result = Core.call<NoteInput, SavedNote>("notes.add", NoteInput(video, seconds, text))
                // A moment that has a marker already needs no second one.
                result.saved || result.nearby != null
            } catch (error: CoreException) {
                Effects.report(error)
                false
            }
        }
    }

    fun addMarker(model: PlayerModel) {
        val state = model.controller.state.value
        if (state.isLive || state.key == null || !Settings.get("enableTimestampNotes", false)) return
        Core.launch("notes.add", NoteInput(model.noteVideo(), floor(model.controller.position), "")) { Effects.report(it) }
    }

    /** Copies an address that starts the video at a moment. */
    fun copyLink(model: PlayerModel, seconds: Double) {
        Core.scope.launch {
            try {
                val links = Core.call<ShareInput, Links>("share.links", model.shareInput())
                val url = links.sections.firstOrNull()?.links?.firstOrNull { !it.embed }?.shared ?: return@launch
                val timed = Core.call<TimedInput, String>("share.withTimestamp", TimedInput(url, seconds))
                launch(Dispatchers.Main) {
                    CoreHostActivity.shown?.let { (it as android.content.Context).copyLink(timed) }
                    ShellOverlays.toast(Toast(t("Share.Timestamp Link Copied"), "copy"))
                }
            } catch (error: CoreException) {
                Effects.report(error)
            }
        }
    }

    @Serializable private class NoteInput(val video: JsonObject, val seconds: Double, val text: String)
    @Serializable private class SavedNote(val saved: Boolean = false, val nearby: Double? = null)
    @Serializable private class TimedInput(val url: String, val seconds: Double)
    @Serializable private class Links(val sections: List<Section> = emptyList())
    @Serializable private class Section(val links: List<Link> = emptyList())
    @Serializable private class Link(val embed: Boolean = false, val shared: String = "")
}
