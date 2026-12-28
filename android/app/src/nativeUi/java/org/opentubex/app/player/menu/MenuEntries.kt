package org.opentubex.app.player.menu

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlin.math.abs
import kotlinx.coroutines.delay
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.design.ShownEffect
import org.opentubex.app.player.controls.formatExactTime
import org.opentubex.app.player.controls.formatTime
import org.opentubex.app.player.controls.formatZoom
import org.opentubex.app.player.controls.rememberBarButtons
import org.opentubex.app.player.controls.formatSpeed
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.engine.control.AbRange
import org.opentubex.app.player.engine.control.SleepMode
import org.opentubex.app.player.engine.source.PlaybackFormat
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.sponsorblock.SponsorBlockDrafts
import org.opentubex.app.player.stage.PipWindow
import org.opentubex.app.player.stage.PlayerPanels
import org.opentubex.app.player.stage.PlayerStage

/** An entry of the player's menu, by the names of helpers/playerMenuControls.js. */
internal class MenuItem(
    val id: String, val icon: String, val label: String, val value: String? = null, val isOn: Boolean? = null, val opensSubmenu: Boolean = false,
    val isBusy: Boolean = false, val staysOpen: Boolean = false,
    /** Beside the upper end of the value. */
    val mark: String? = null,
    /** Highlighted, for a toggle that is on and a submenu whose choice is not the usual one. */
    val isActive: Boolean = isOn == true, val onClick: () -> Unit = {},
)

/** The order on phones: what is used most comes first. */
private val DEFAULT_ORDER = listOf(
    "quality", "playbackRate", "captions", "audioTracks", "sleepTimer", "seekHistory", "autoplay", "chapters", "skipSilence", "voiceOverTranslation", "musicVisualizer", "musicMode",
    "ambientMode", "lightsOff", "hideVideo", "videoZoom", "mirrorVideo", "rotateVideo", "volumeBoost", "monoAudio", "loop", "abRepeat", "screenshot", "timestampNote", "timestampMarker",
    "lockControls", "rotateScreen", "pictureInPicture",
)

/** The saved order, with entries that are newer than it at their usual place. */
private fun ordered(saved: List<String>): List<String> {
    val order = saved.filter { it in DEFAULT_ORDER }.distinct().toMutableList()
    DEFAULT_ORDER.forEachIndexed { index, id ->
        if (id in order) return@forEachIndexed
        val previous = DEFAULT_ORDER.subList(0, index).lastOrNull { it in order }
        order.add(if (previous == null) 0 else order.indexOf(previous) + 1, id)
    }
    return order
}

@Composable
internal fun rememberMenuEntries(model: PlayerModel, state: PlayerState, isFullscreen: Boolean): List<MenuItem> {
    val saved by rememberSetting("playerMenuControls", DEFAULT_ORDER)
    val hidden by rememberSetting("hiddenPlayerMenuControls", emptyList<String>())
    val bar = rememberBarButtons()
    val hidesTitle by rememberSetting("hideFullscreenVideoTitle", false)
    // The timer counts down while the menu shows it.
    var ticks by remember { mutableIntStateOf(0) }
    ShownEffect(state.sleepTimer.mode) { while (state.sleepTimer.mode is SleepMode.Duration) { delay(1000); ticks++ } }
    val actions = PlayerActions(model)
    return buildList {
        if (isFullscreen && (hidesTitle || model.isShorts) && PlayerPanels["metadata"] != null) {
            add(MenuItem("metadata", "player:info", t("Video.Metadata")) { PlayerStage.docks.toggle("metadata", PlayerStage.isPortrait) })
        }
        // The entry of a part that repeats stands in for it.
        val hidesLoop = "abRepeat" !in hidden && !Settings.get("disableAbRepeat", false) && state.abRange.isComplete(state.durationSeconds ?: 0.0)
        for (id in ordered(saved)) if (id !in hidden && !(id == "loop" && hidesLoop) && !(id == "chapters" && id in bar && !model.isShorts)) {
            val item = entry(id, model, state, actions, isFullscreen, ticks) ?: continue
            add(item)
            if (id == "abRepeat" && (state.abRange.start != null || state.abRange.end != null)) add(
                MenuItem("abRepeatClear", "player:clearAbRepeat", t("Video.Player.A-B Repeat.Clear Range"), staysOpen = true) { model.setAbRange(AbRange()) },
            )
        }
        if (model.isVr(state)) add(MenuItem("recenter", "player:recenter", t("Video.Player.Controls.Recenter"), staysOpen = true) { model.vrCamera.reset() })
        if (model.isVr(state)) add(MenuItem("stereoscopic", "player:stereoscopic", t("Video.Player.Controls.Toggle stereoscopic"), isOn = model.isVrStereoscopic, staysOpen = true) { model.isVrStereoscopic = !model.isVrStereoscopic })
        if (SponsorBlockDrafts.isAvailable(model)) add(
            MenuItem("sponsorBlockDrafts", "shield-halved", t("Video.Player.SponsorBlock.SubmitSegment")) { SponsorBlockDrafts.openMenu(model) },
        )
    }
}

/** Null when the video or the settings leave the entry out, see usePlayerUiConfiguration.js. */
private fun entry(id: String, model: PlayerModel, state: PlayerState, actions: PlayerActions, isFullscreen: Boolean, @Suppress("UNUSED_PARAMETER") ticks: Int): MenuItem? {
    val options = model.options
    val isAudioOnly = model.isAudioOnly(state)
    val isVr = model.isVr(state)
    fun toggle(icon: String, label: String, isOn: Boolean, onClick: () -> Unit) = MenuItem(id, icon, label, switchName(isOn), isOn, staysOpen = true, onClick = onClick)
    fun option(setting: String, icon: String, label: String, name: String, isOn: Boolean) =
        if (Settings.get(setting, false)) toggle(icon, label, isOn) { model.setOption(name, !isOn) } else null
    return when (id) {
        "quality" -> if (isAudioOnly) null else MenuItem(id, "player:quality", t("Settings.Interface Customizer.Resolution"), qualityName(state), opensSubmenu = true, mark = qualityMark(state))
        "playbackRate" -> if (state.isLive && (!state.isSeekable || model.seeking.secondsBehindLive <= 0)) null
        else MenuItem(id, "player:playbackRate", t("Settings.Player Settings.Playback Speed"), formatSpeed(state.speed), opensSubmenu = true, isActive = abs(state.speed - 1f) >= 0.01f)
        "captions" -> MenuItem(
            id, if (model.captions.selected == null) "player:captionsOff" else "player:captions", t("Settings.Player Settings.Caption Appearance.Captions"), model.captions.selected?.label ?: t("Video.Player.Zoom.Off"), opensSubmenu = true,
            isActive = model.captions.selected != null,
        )
        "audioTracks" -> audioChoices(model, state).takeIf { it.size > 1 }?.let { tracks -> MenuItem(id, "player:voice", t("Video.Player.Audio Tracks"), tracks.find { it.isPicked }?.name, opensSubmenu = true) }
        "sleepTimer" -> MenuItem(id, "player:sleepTimer", t("Video.Player.Sleep Timer.Sleep Timer"), sleepName(model), opensSubmenu = true, isActive = state.sleepTimer.mode != null)
        "seekHistory" -> state.seekHistory.listed.size.takeIf { it > 0 && !state.isLive && !model.isShorts }
            ?.let { count -> MenuItem(id, "clock-rotate-left", t("Video.Player.Seek History.Seek History"), tCount("Video.Player.Seek History.Positions", count.toLong()), opensSubmenu = true) }
        "autoplay" -> if (!model.page.autoplay.possible || model.isShorts) null else toggle("autoplay", t("Video.Autoplay"), model.page.autoplay.enabled) { actions.toggleAutoplay() }
        "chapters" -> if (model.chapters.isEmpty()) null else MenuItem(id, "player:chapters", t("Chapters.Chapters"), model.chapters.getOrNull(model.currentChapter)?.title) { model.openChapters() }
        "skipSilence" -> if (state.isLive) null else option("showSkipSilenceButton", "player:next", t("Settings.Player Settings.Skip Silence"), "skipSilence", options.skipSilence)
        "voiceOverTranslation" -> voiceOver(id, model, actions)
        "musicVisualizer" -> if (!model.showsArtwork(state)) null
        else Settings.get("musicVisualizer", true).let { isOn -> toggle("player:musicVisualizer", t("Settings.Player Settings.Music Visualizer"), isOn) { Settings.update("musicVisualizer", !isOn) } }
        "musicMode" -> option("showMusicModeToggle", "headphones", t("Video.Player.Music Mode"), "musicMode", options.musicMode)
        "ambientMode" -> if (isAudioOnly || isVr) null else Settings.get("ambientMode", false).let { isOn -> toggle("player:ambientMode", t("Global.Ambient Mode"), isOn) { Settings.update("ambientMode", !isOn) } }
        "lightsOff" -> option("showLightsOffToggle", "moon", t("Settings.Player Settings.Lights Off"), "lightsOff", options.lightsOff)
        "hideVideo" -> if (isAudioOnly || isVr) null else option("showHideVideoToggle", if (options.hideVideo) "video-slash" else "video", t("Video.Player.Hide Video"), "hideVideo", options.hideVideo)
        "videoZoom" -> if (!Settings.get("enableVideoZoom", true) || model.showsArtwork(state) || model.isShorts || isVr) null
        else MenuItem(id, "player:zoom", t("Video.Player.Zoom.Zoom"), zoomName(options.zoom), opensSubmenu = true, isActive = options.zoom != 1f)
        "mirrorVideo" -> if (isAudioOnly || isVr) null else option("showMirrorVideoToggle", "flip-horizontal", t("Settings.Player Settings.Mirror Video"), "mirrored", options.mirrored)
        "rotateVideo" -> if (isAudioOnly || isVr || model.isShorts || !Settings.get("showRotateVideoMenu", false)) null else MenuItem(id, "rotate-right", t("Video.Player.Rotate Video.Rotate Video"), rotationName(options.rotation), opensSubmenu = true, isActive = options.rotation != 0)
        "volumeBoost" -> if (!Settings.get("showVolumeBoostToggle", false)) null
        else MenuItem(id, "volume-boost", t("Video.Player.Volume Boost.Volume Boost"), if (model.volumeBoost == 1f) t("Video.Player.Volume Boost.Off") else formatZoom(model.volumeBoost), opensSubmenu = true, isActive = model.volumeBoost != 1f)
        "monoAudio" -> option("showMonoAudioToggle", "speaker", t("Settings.Player Settings.Mono Audio"), "mono", options.mono)
        "loop" -> if (state.isLive) null else toggle(if (state.isLooping || state.abRange.isEnabled) "player:loopOn" else "player:loopOff", t("Settings.Interface Customizer.Loop"), state.isLooping || state.abRange.isEnabled) { model.controller.toggleLoop() }
        "abRepeat" -> if (state.isLive || Settings.get("disableAbRepeat", false)) null else abRepeat(id, model, state)
        "screenshot" -> if (!Settings.get("enableScreenshot", false) || isAudioOnly) null else MenuItem(id, "player:screenshot", t("Video.Player.Take Screenshot"), staysOpen = true) { actions.takeScreenshot() }
        "timestampNote" -> if (state.isLive || !Settings.get("enableTimestampNotes", false)) null else MenuItem(id, "player:timestampNote", t("Video.Player.Timestamp Notes.Take Note"), staysOpen = true) { actions.takeNote() }
        "timestampMarker" -> if (state.isLive || !Settings.get("enableTimestampNotes", false)) null else MenuItem(id, "player:timestampMarker", t("Video.Player.Timestamp Notes.Add Marker"), staysOpen = true) { actions.addMarker() }
        "lockControls" -> if (model.isShorts || !isFullscreen) null else MenuItem(id, "lock", t("Video.Player.Lock Controls.Lock Controls")) { actions.lockControls() }
        "rotateScreen" -> if (!Settings.get("showRotateScreenButton", false) || !isFullscreen || model.isShorts) null
        else MenuItem(id, "screen-rotation", t(if (PlayerStage.isPortrait) "Video.Player.Rotate to Landscape" else "Video.Player.Rotate Screen")) { PlayerStage.fullscreen.rotate(!PlayerStage.isPortrait) }
        "pictureInPicture" -> if (isAudioOnly || !PipWindow.isSupported) null else MenuItem(id, "player:pictureInPicture", t("KeyboardShortcutPrompt.Picture in Picture")) { actions.enterPictureInPicture() }
        else -> null
    }
}

private fun voiceOver(id: String, model: PlayerModel, actions: PlayerActions): MenuItem? {
    val voice = model.voiceOver
    if (!voice.available) return null
    val label = t("Settings.Player Settings.Voice-over Translation.Title")
    val value = when (voice.state) {
        "loading" -> t("Video.Player.Voice-over Translation.Progress")
        "error" -> t("Video.Player.Voice-over Translation.Retry")
        "ready" -> switchName(voice.enabled)
        else -> t("Video.Player.Voice-over Translation.Start")
    }
    return MenuItem(id, "player:voice", label, value, isOn = if (voice.state == "ready") voice.enabled else null, isBusy = voice.state == "loading", staysOpen = true) { actions.toggleVoiceOver() }
}

internal fun qualityName(state: PlayerState): String? {
    val quality = state.quality
    if (state.format == PlaybackFormat.LEGACY) return quality.legacyFormat?.let(::legacyName)
    val current = quality.current?.let { stream -> streamName(stream, quality.options, quality.options.filter { it.codecFamily == stream.codecFamily && !it.isDisabled }) }
    return if (quality.isAuto) listOfNotNull(t("Video.Player.Controls.Auto"), current).joinToString(" ") else current
}

private fun sleepName(model: PlayerModel): String = when (val timer = model.controller.sleepTimer.mode) {
    is SleepMode.Duration -> t("Video.Player.Sleep Timer.Remaining", "time" to formatTime(model.controller.sleepTimer.remainingMs / 1000.0))
    is SleepMode.EndOfVideo -> t("Video.Player.Sleep Timer.End of video")
    is SleepMode.EndOfChapter -> t("Video.Player.Sleep Timer.End of current chapter").takeIf { timer.endSeconds > 0 }.orEmpty()
    null -> t("Video.Player.Sleep Timer.Off")
}

internal fun rotationName(degrees: Int): String = t(
    "Video.Player.Rotate Video." + when (degrees) {
        90 -> "Right"
        180 -> "Upside Down"
        270 -> "Left"
        else -> "Off"
    },
)

/** Sets one end after the other, and then turns the repeat on and off, as in AbRepeatControl.js. */
private fun abRepeat(id: String, model: PlayerModel, state: PlayerState): MenuItem {
    val repeat = state.abRange
    val duration = state.durationSeconds ?: 0.0
    val problem = repeat.problem(duration)
    val value = when {
        problem != null -> abProblemName(problem)
        repeat.start != null && repeat.end != null -> "${formatExactTime(repeat.start)}–${formatExactTime(repeat.end)}"
        repeat.start != null -> "A ${formatExactTime(repeat.start)}"
        repeat.end != null -> "B ${formatExactTime(repeat.end)}"
        else -> t("Video.Player.A-B Repeat.Off")
    }
    if (repeat.isComplete(duration)) return MenuItem(
        id, "player:abRepeat", t(if (repeat.isEnabled) "Video.Player.A-B Repeat.Pause Repeat" else "Video.Player.A-B Repeat.Resume Repeat"), value, isOn = repeat.isEnabled, staysOpen = true,
    ) { model.setAbRange(repeat.copy(isEnabled = !repeat.isEnabled)) }
    val setsStart = repeat.start == null
    return MenuItem(id, "player:abRepeat", t(if (setsStart) "Video.Player.A-B Repeat.Set Repeat Start" else "Video.Player.A-B Repeat.Set Repeat End"), value) { model.setAbPoint(setsStart) }
}

internal fun abProblemName(problem: AbRange.Problem) =
    t(if (problem == AbRange.Problem.END_NOT_AFTER_START) "Video.Player.A-B Repeat.End Before Start" else "Video.Player.A-B Repeat.Outside Duration")

private fun switchName(isOn: Boolean) = t(if (isOn) "Video.Player.SponsorBlock.AutoSkipOn" else "Video.Player.SponsorBlock.AutoSkipOff")

internal fun zoomName(zoom: Float): String = if (zoom == 1f) t("Video.Player.Zoom.Off") else formatZoom(zoom)
