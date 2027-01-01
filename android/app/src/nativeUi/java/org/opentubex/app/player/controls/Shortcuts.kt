package org.opentubex.app.player.controls

import android.content.Context
import android.media.AudioManager
import android.view.KeyEvent
import android.view.inputmethod.InputMethodManager
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import org.opentubex.app.core.Core
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.engine.control.AbRange
import org.opentubex.app.player.engine.control.ChapterStep
import org.opentubex.app.player.menu.PlayerActions
import org.opentubex.app.player.menu.rotationName
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.sponsorblock.SponsorBlockDrafts
import org.opentubex.app.player.stage.Fullscreen
import org.opentubex.app.player.stage.PictureGeometry
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.shell.keys.OwnKeys
import org.opentubex.app.shell.keys.Shortcuts as ShellShortcuts
import org.opentubex.app.shell.keys.ShownControls
import org.opentubex.app.shell.keys.comesFromRemote
import org.opentubex.app.shell.overlays.ShellOverlays
import androidx.compose.ui.semantics.SemanticsActions

/** The player's keys on a hardware keyboard, by the names and defaults of src/constants.js. */
internal object Shortcuts {
    private class Shortcut(val group: String, val name: String, val default: String, val repeats: Boolean = false, val action: Actions.() -> Unit)

    private val ALL = listOf(
        Shortcut("GENERAL", "CAPTIONS", "c") { model.captions.toggle() },
        Shortcut("GENERAL", "THEATRE_MODE", "t") { model.handle.action("toggleTheater") },
        Shortcut("GENERAL", "FULLSCREEN", "f") { PlayerStage.fullscreen.toggle(Fullscreen.Origin.Button) },
        Shortcut("GENERAL", "PICTURE_IN_PICTURE", "i") { if (!isAudioOnly) player.enterPictureInPicture() },
        Shortcut("GENERAL", "MUTE", "m") { mute() },
        Shortcut("GENERAL", "VOLUME_UP", "arrowup", repeats = true) { changeVolume(true) },
        Shortcut("GENERAL", "VOLUME_DOWN", "arrowdown", repeats = true) { changeVolume(false) },
        Shortcut("GENERAL", "STATS", "d") { model.showsStats = !model.showsStats },
        Shortcut("GENERAL", "TAKE_SCREENSHOT", "u") { if (Settings.get("enableScreenshot", false) && !isAudioOnly) player.takeScreenshot() },
        Shortcut("GENERAL", "VIDEO_ZOOM_IN", "z") { zoom(true) },
        Shortcut("GENERAL", "VIDEO_ZOOM_OUT", "shift+z") { zoom(false) },
        Shortcut("GENERAL", "ROTATE_VIDEO_CLOCKWISE", "shift+r") { rotate(90) },
        Shortcut("GENERAL", "ROTATE_VIDEO_COUNTERCLOCKWISE", "shift+l") { rotate(270) },
        Shortcut("GENERAL", "TOGGLE_QUICK_BOOKMARK", "b") { if (model.offers.quickBookmark != null) player.toggleQuickBookmark() },
        Shortcut("GENERAL", "OPEN_ADD_TO_PLAYLIST", "shift+s") { if (model.canAddToPlaylist) player.addToPlaylist() },
        Shortcut("GENERAL", "TAKE_TIMESTAMP_NOTE", "n") { player.takeNote() },
        Shortcut("GENERAL", "ADD_TIMESTAMP_MARKER", "shift+m") { player.addMarker() },
        Shortcut("GENERAL", "TOGGLE_HIDE_VIDEO", "") { if (Settings.get("showHideVideoToggle", false) && !model.isVr(state)) toggle("hideVideo", !model.options.hideVideo, if (model.options.hideVideo) "video" else "video-slash") },
        Shortcut("GENERAL", "TOGGLE_LIGHTS_OFF", "") { if (Settings.get("showLightsOffToggle", false)) toggle("lightsOff", !model.options.lightsOff, "moon") },
        Shortcut("PLAYBACK", "PLAY", "k") { player.togglePlay() },
        Shortcut("PLAYBACK", "PLAY_ALT", "space") { player.togglePlay() },
        Shortcut("PLAYBACK", "LARGE_REWIND", "j", repeats = true) { skip(forward = false, intervals = 2) },
        Shortcut("PLAYBACK", "LARGE_FAST_FORWARD", "l", repeats = true) { skip(forward = true, intervals = 2) },
        Shortcut("PLAYBACK", "SMALL_REWIND", "arrowleft", repeats = true) { skip(forward = false) },
        Shortcut("PLAYBACK", "SMALL_FAST_FORWARD", "arrowright", repeats = true) { skip(forward = true) },
        Shortcut("PLAYBACK", "DECREASE_VIDEO_SPEED", "o", repeats = true) { changeSpeed(-1) },
        Shortcut("PLAYBACK", "DECREASE_VIDEO_SPEED_ALT", "<", repeats = true) { changeSpeed(-1) },
        Shortcut("PLAYBACK", "INCREASE_VIDEO_SPEED", "p", repeats = true) { changeSpeed(1) },
        Shortcut("PLAYBACK", "INCREASE_VIDEO_SPEED_ALT", ">", repeats = true) { changeSpeed(1) },
        Shortcut("PLAYBACK", "TOGGLE_NORMAL_PLAYBACK_SPEED", "g") { setSpeed(if (state.speed == 1f) lastSpeed else 1f) },
        Shortcut("PLAYBACK", "TOGGLE_SKIP_SILENCE", "") { if (!state.isLive) toggle("skipSilence", !model.options.skipSilence, "forward-step") },
        Shortcut("PLAYBACK", "SET_AB_REPEAT_START", "shift+a") { setAbPoint(isStart = true) },
        Shortcut("PLAYBACK", "SET_AB_REPEAT_END", "shift+b") { setAbPoint(isStart = false) },
        Shortcut("PLAYBACK", "CLEAR_AB_REPEAT", "shift+x") { model.setAbRange(AbRange()) },
        Shortcut("PLAYBACK", "LAST_CHAPTER", "ctrl+arrowleft") { player.stepChapter(ChapterStep.PREVIOUS) },
        Shortcut("PLAYBACK", "NEXT_CHAPTER", "ctrl+arrowright") { player.stepChapter(ChapterStep.NEXT) },
        Shortcut("PLAYBACK", "LAST_FRAME", ",", repeats = true) { if (!state.isPlaying) model.controller.stepFrame(forward = false) },
        Shortcut("PLAYBACK", "NEXT_FRAME", ".", repeats = true) { if (!state.isPlaying) model.controller.stepFrame(forward = true) },
        Shortcut("PLAYBACK", "HOME", "home") { if (canSeek) model.seeking.seekTo(range.start) },
        Shortcut("PLAYBACK", "END", "end") { if (canSeek) model.seeking.seekTo(range.endInclusive) },
        Shortcut("PLAYBACK", "UNDO_SEEK", "ctrl+z") { player.stepSeekHistory(forward = false) },
        Shortcut("PLAYBACK", "REDO_SEEK", "ctrl+shift+z") { player.stepSeekHistory(forward = true) },
        Shortcut("PLAYBACK", "SKIP_TO_NEXT", "shift+n") { WatchSessions.skip(model.handle, toNext = true) },
        Shortcut("PLAYBACK", "SKIP_TO_PREV", "shift+p") { WatchSessions.skip(model.handle, toNext = false) },
        Shortcut("SPONSORBLOCK", "START_SPONSORBLOCK_SEGMENT", ";") { SponsorBlockDrafts.toggle(model) },
        Shortcut("SPONSORBLOCK", "OPEN_SPONSORBLOCK_SUBMISSION_MENU", "'") { SponsorBlockDrafts.openMenu(model) },
        Shortcut("SPONSORBLOCK", "CANCEL_SPONSORBLOCK_SEGMENT", "") { model.handle.call("sponsorblock.cancelDraft") },
        Shortcut("SPONSORBLOCK", "CLEAR_SPONSORBLOCK_SEGMENTS", "") { SponsorBlockDrafts.clear(model) },
    )

    private val SKIPS = setOf("LARGE_REWIND", "LARGE_FAST_FORWARD", "SMALL_REWIND", "SMALL_FAST_FORWARD")
    private const val WHEEL_SPEED_STEP = 0.05f
    private var lastSpeed = 1.5f
    private var audio: AudioManager? = null
    /** What the release of a held key does, by its code. Modifiers, a menu or another page can come before it. */
    private val releases = HashMap<Int, () -> Unit>()
    /** The last key was pressed while a text field had the focus. */
    private var isTyping = false

    /** What a shortcut can use. */
    private class Actions(val model: PlayerModel, private val isHeld: Boolean = false) {
        val player = PlayerActions(model)
        val state: PlayerState get() = model.controller.state.value
        val range get() = model.seeking.range(state)
        val canSeek get() = model.seeking.canSeek(state)
        val isAudioOnly get() = model.isAudioOnly(state)

        fun skip(forward: Boolean, intervals: Int = 1) {
            val seconds = model.seeking.skipByKey(model.seeking.skipSeconds(forward) * intervals, isHeld) ?: return
            model.popup.show("${if (seconds > 0) "+" else if (seconds < 0) "-" else ""}${formatSeconds(kotlin.math.abs(seconds))}s")
        }

        fun changeSpeed(direction: Int) {
            val step = Settings.get("videoPlaybackRateInterval", 0.25f)
            setSpeed((state.speed + direction * step).coerceIn(0.1f, Settings.get("maxVideoPlaybackRate", 3f)))
        }

        fun setSpeed(speed: Float) {
            if (state.isLive && !state.isSeekable) return
            if (speed == 1f) lastSpeed = state.speed.takeIf { it != 1f } ?: lastSpeed
            model.pickSpeed(speed)
            model.popup.show(formatSpeed(speed), "gauge")
        }

        fun zoom(up: Boolean) {
            if (!Settings.get("enableVideoZoom", true) || model.showsArtwork(state) || model.isShorts || model.isVr(state)) return
            val zoom = PictureGeometry.step(model.options.zoom, up)
            model.setOption("zoom", zoom)
            model.popup.show(formatZoom(zoom), "magnifying-glass")
        }

        fun rotate(degrees: Int) {
            if (!Settings.get("showRotateVideoMenu", false) || model.isShorts || model.isVr(state) || isAudioOnly) return
            val rotation = (model.options.rotation + degrees) % 360
            model.setOption("rotation", rotation)
            model.popup.show(rotationName(rotation), "rotate-right")
        }

        fun toggle(option: String, isOn: Boolean, icon: String) {
            model.setOption(option, isOn)
            model.popup.show(t(if (isOn) "Video.Player.SponsorBlock.AutoSkipOn" else "Video.Player.SponsorBlock.AutoSkipOff"), icon)
        }

        fun setAbPoint(isStart: Boolean) {
            if (Settings.get("disableAbRepeat", false) || !canSeek || state.isLive) return
            model.setAbPoint(isStart)
        }

        fun mute() {
            val muted = !state.sound.isMuted
            model.controller.setMuted(muted)
            model.popup.show(if (muted) "0%" else "100%", if (muted) "volume-xmark" else "volume-high", if (muted) 0f else 1f)
        }

        fun changeVolume(up: Boolean) {
            val manager = audio ?: return
            manager.adjustStreamVolume(AudioManager.STREAM_MUSIC, if (up) AudioManager.ADJUST_RAISE else AudioManager.ADJUST_LOWER, 0)
            val level = manager.getStreamVolume(AudioManager.STREAM_MUSIC).toFloat() / manager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
            model.popup.show("${(level * 100).toInt()}%", if (level == 0f) "volume-xmark" else "volume-high", level)
        }
    }

    /** Steps of a mouse wheel. */
    internal fun stepSpeed(model: PlayerModel, up: Boolean) = Actions(model).run {
        setSpeed((state.speed + if (up) WHEEL_SPEED_STEP else -WHEEL_SPEED_STEP).coerceIn(0.1f, Settings.get("maxVideoPlaybackRate", 3f)))
    }

    internal fun resetSpeed(model: PlayerModel) = Actions(model).setSpeed(model.resetSpeed)

    /** Runs a shortcut that the command palette names by its keys. */
    fun run(shortcut: String) {
        val model = WatchSessions.current?.model ?: return
        val pressed = normalizeShortcut(shortcut)
        find(pressed)?.action?.invoke(Actions(model)) ?: tenth(pressed, model)
    }

    private val chosen: JsonObject?
        get() = when (val value = Settings.values["keyboardShortcuts"]) {
            is JsonObject -> value
            is JsonPrimitive -> runCatching { Core.json.parseToJsonElement(value.contentOrNull.orEmpty()) as? JsonObject }.getOrNull()
            else -> null
        }?.get("VIDEO_PLAYER") as? JsonObject

    private fun find(pressed: String): Shortcut? {
        val chosen = chosen
        return ALL.firstOrNull { shortcut ->
            val keys = ((chosen?.get(shortcut.group) as? JsonObject)?.get(shortcut.name) as? JsonPrimitive)?.contentOrNull ?: shortcut.default
            // An empty one is turned off.
            keys.isNotEmpty() && normalizeShortcut(keys) == pressed
        }
    }

    private fun tenth(pressed: String, model: PlayerModel): Boolean {
        val digit = pressed.singleOrNull()?.takeIf { it in '0'..'9' } ?: return false
        if (!model.seeking.canSeek()) return false
        val range = model.seeking.range(model.controller.state.value)
        model.seeking.seekTo(range.start + (range.endInclusive - range.start) * (digit - '0') / 10)
        return true
    }

    /** A key that nothing of the interface needs. Returns whether the player took it. */
    fun onKey(context: Context, event: KeyEvent, isTv: Boolean): Boolean {
        val release = if (event.repeatCount == 0) releases.remove(event.keyCode) else null
        if (release != null && event.action == KeyEvent.ACTION_UP) {
            release()
            return true
        }
        val model = WatchSessions.current?.model ?: return false
        val place = PlayerStage.place
        // They go on in the small player while its page is scrolled, but not on other pages.
        if (!PlayerStage.isOnPage || place == PlayerStage.Place.PictureInPicture) return false
        val isInline = place != PlayerStage.Place.Fullscreen
        if (ShellOverlays.isModalOpen || org.opentubex.app.shell.SettingsWindow.isOpen) return false
        if (audio == null) audio = context.applicationContext.getSystemService(AudioManager::class.java)
        // Keys belong to the text that is being written, also while the keyboard only gets ready for the field.
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) isTyping = context.getSystemService(InputMethodManager::class.java).isAcceptingText || ShownControls.isTyping
        if (isTyping) return false
        if (isTv) return TvKeys.onKey(model, event)
        if (OwnKeys.has(event)) return false
        if (isInline && !NavigationKeys.isOnPlayer && Settings.get("vimNavigation", false) && ShellShortcuts.handle(event)) return true
        // The open menu moves its focus with the arrows.
        if (model.controls.isMenuOpen && event.keyCode in NAVIGATION) return false
        if (event.keyCode in REMOTE && event.comesFromRemote(context)) return onRemoteKey(model, event, isFullscreen = place == PlayerStage.Place.Fullscreen)
        if (event.keyCode == KeyEvent.KEYCODE_ENTER) {
            return event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0 && model.sponsorBlock.actOnLatest()
        }
        if (NavigationKeys.onKey(event)) return true
        val name = nameOf(event) ?: return false
        if (model.isShorts && model.offers.shorts != null && event.hasNoModifiers()) {
            val step = when (event.keyCode) {
                KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_PAGE_DOWN -> 1
                KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_PAGE_UP -> -1
                else -> 0
            }
            if (step != 0) {
                if (event.action == KeyEvent.ACTION_DOWN && PlayerStage.docks.open.isEmpty()) model.shortsFeed.go(step)
                return true
            }
        }
        // Shift is what writes these.
        val isShifted = event.isShiftPressed && name != "<" && name != ">"
        val pressed = shortcutOf(name, event.isCtrlPressed || event.isMetaPressed, event.isAltPressed, isShifted)
        val shortcut = find(pressed)
        if (shortcut == null) return event.action == KeyEvent.ACTION_DOWN && tenth(pressed, model)
        if (shortcut.name.startsWith("PLAY") && holdsSpace(model, event)) return true
        if (event.action == KeyEvent.ACTION_DOWN && (event.repeatCount == 0 || shortcut.repeats)) {
            shortcut.action(Actions(model, isHeld = event.repeatCount > 0))
            if (shortcut.name in SKIPS) seeksOnRelease(model, event)
            model.controls.touch()
        }
        return true
    }

    /** A held key only shows where it skips to, see [Seeking.skipByKey]. */
    private fun seeksOnRelease(model: PlayerModel, event: KeyEvent) {
        if (event.repeatCount > 0) releases[event.keyCode] = { if (model.isCurrent) model.seeking.releaseKey() }
    }

    /**
     * A gamepad plays and seeks from the video itself, and goes from there to its controls. Elsewhere it moves the focus.
     * See handleGamepadAction in useKeyboardShortcuts.js.
     */
    private fun onRemoteKey(model: PlayerModel, event: KeyEvent, isFullscreen: Boolean): Boolean {
        val controls = model.controls
        val focus = controls.tv
        val isOnSeekBar = focus.isOnControl && ShownControls.focused()?.config?.contains(SemanticsActions.SetProgress) == true
        if (!focus.isOnVideo && !isOnSeekBar) return false
        val target = when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT -> {
                if (event.action == KeyEvent.ACTION_DOWN) {
                    Actions(model, isHeld = event.repeatCount > 0).skip(forward = event.keyCode != KeyEvent.KEYCODE_DPAD_LEFT)
                    seeksOnRelease(model, event)
                }
                controls.touch()
                return true
            }
            KeyEvent.KEYCODE_DPAD_UP -> if (isOnSeekBar) focus.video else if (isFullscreen) focus.actions else {
                if (event.action != KeyEvent.ACTION_DOWN || !ShownControls.focusUpperPart()) return false
                controls.show()
                return true
            }
            KeyEvent.KEYCODE_DPAD_DOWN -> if (isOnSeekBar) return false else focus.seekBar
            else -> null
        }
        if (event.action != KeyEvent.ACTION_DOWN || event.repeatCount > 0) return true
        controls.show()
        if (target != null) focus.target = target else if (focus.isOnVideo) PlayerActions(model).togglePlay()
        return true
    }

    /** Holding the space bar speeds the video up, so playing and pausing wait for its release. */
    private fun holdsSpace(model: PlayerModel, event: KeyEvent): Boolean {
        val multiplier = Settings.get("holdPlaybackRateMultiplier", 2f)
        if (event.keyCode != KeyEvent.KEYCODE_SPACE || multiplier == 0f) return false
        if (event.action != KeyEvent.ACTION_DOWN) return true
        if (event.repeatCount == 0) releases[event.keyCode] = { if (model.isCurrent) PlayerActions(model).togglePlay() }
        else if (event.repeatCount == 1 && model.seeking.holdSpeed(multiplier) != null) releases[event.keyCode] = { if (model.isCurrent) model.seeking.releaseSpeed() }
        return true
    }

    private val NAVIGATION = setOf(
        KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_SPACE,
    )

    private val REMOTE = setOf(KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_DPAD_CENTER)

    private fun nameOf(event: KeyEvent): String? = when (event.keyCode) {
        KeyEvent.KEYCODE_DPAD_LEFT -> "arrowleft"
        KeyEvent.KEYCODE_DPAD_RIGHT -> "arrowright"
        KeyEvent.KEYCODE_DPAD_UP -> "arrowup"
        KeyEvent.KEYCODE_DPAD_DOWN -> "arrowdown"
        KeyEvent.KEYCODE_SPACE -> "space"
        KeyEvent.KEYCODE_MOVE_HOME -> "home"
        KeyEvent.KEYCODE_MOVE_END -> "end"
        KeyEvent.KEYCODE_PAGE_UP -> "pageup"
        KeyEvent.KEYCODE_PAGE_DOWN -> "pagedown"
        else -> {
            val shifted = event.unicodeChar.toChar()
            if (shifted == '<' || shifted == '>') shifted.toString() else event.getUnicodeChar(0).takeIf { it != 0 }?.toChar()?.lowercase()
        }
    }
}

/** The keys of an event in the order that shortcuts are written: `ctrl+alt+shift+key`. */
private fun shortcutOf(key: String, ctrl: Boolean, alt: Boolean, shift: Boolean): String = buildList {
    if (ctrl) add("ctrl")
    if (alt) add("alt")
    if (shift && key != "?") add("shift")
    add(key)
}.joinToString("+")

/** Shortcuts in one spelling, as users can write their modifiers in any order. */
private fun normalizeShortcut(shortcut: String): String {
    val parts = shortcut.lowercase().split('+')
    val key = if (shortcut.endsWith("+")) "+" else parts.last()
    return shortcutOf(key, parts.any { it == "ctrl" || it == "control" || it == "cmd" }, "alt" in parts || "option" in parts, "shift" in parts)
}
