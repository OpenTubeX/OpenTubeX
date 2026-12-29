package org.opentubex.app.player.controls

import android.view.KeyEvent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.FocusState
import org.opentubex.app.player.menu.PlayerActions
import org.opentubex.app.player.model.PlayerModel

/** What a remote, a gamepad or a keyboard moves between: the video itself, and what shows on it. */
@Stable
internal class TvFocus {
    val video = FocusRequester()
    /** Or the buttons below it, where the video cannot be sought. */
    val seekBar = FocusRequester()
    /** What the page offers, beside the video. */
    val actions = FocusRequester()

    /** The video itself has the focus. */
    var isOnVideo: Boolean by mutableStateOf(false)
        private set
    /** One of the controls has the focus, which keeps them on screen. */
    var isOnControl: Boolean by mutableStateOf(false)
        private set
    /** Something in a panel beside the video has the focus. */
    var isOnPanel: Boolean by mutableStateOf(false)
    /** The video that plays next has the focus. */
    var isOnUpNext: Boolean by mutableStateOf(false)
    /** Back shows the controls and what plays next, until the video is used again. */
    var isOverlayRequested: Boolean by mutableStateOf(false)

    /** Where the focus goes once it shows. */
    internal var target: FocusRequester? by mutableStateOf(null)

    /** Belongs before what makes the video focusable. */
    internal fun follow(state: FocusState) {
        isOnVideo = state.isFocused
        isOnControl = state.hasFocus && !state.isFocused
    }
}

/** Moves the focus to what [TvFocus.target] names, which appears a few frames after the controls show. */
@Composable
internal fun FollowTvFocus(focus: TvFocus) {
    val target = focus.target ?: return
    LaunchedEffect(target) {
        for (attempt in 0 until FOCUS_FRAMES) {
            withFrameNanos {}
            val hasMoved = runCatching { target.requestFocus() }.isSuccess
            if (hasMoved && (target === focus.video) != focus.isOnControl) break
        }
        focus.target = null
    }
}

private const val FOCUS_FRAMES = 10

/**
 * The keys of a remote while the video itself has the focus. The center plays
 * and pauses, left and right seek, down leads to the seek bar and up to what the
 * page offers. On the controls and panels, the arrows move the focus. See
 * src/renderer/components/FtShakaVideoPlayer/opentubex/useKeyboardShortcuts.js.
 */
internal object TvKeys {
    private const val MAX_STEPS = 6
    private var distance = 0.0

    fun onKey(model: PlayerModel, event: KeyEvent): Boolean {
        val controls = model.controls
        val focus = controls.tv
        if (event.keyCode == KeyEvent.KEYCODE_BACK) return false
        controls.touch()
        if (controls.isMenuOpen || focus.isOnControl || focus.isOnPanel) return false
        val isPress = event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0
        when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> if (isPress) {
                focus.isOverlayRequested = false
                if (!model.sponsorBlock.actOnLatest()) PlayerActions(model).togglePlay()
                controls.show()
            }
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT -> {
                focus.isOverlayRequested = false
                skip(model, event, forward = event.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT)
            }
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> if (isPress) {
                controls.show()
                focus.target = if (event.keyCode == KeyEvent.KEYCODE_DPAD_UP) focus.actions else focus.seekBar
            }
            else -> return false
        }
        return true
    }

    /** A held key goes faster and faster, and the video follows once it is released. */
    fun skip(model: PlayerModel, event: KeyEvent, forward: Boolean) {
        if (!model.seeking.canSeek()) return
        if (event.action == KeyEvent.ACTION_UP) {
            model.seeking.commitPreview()
            distance = 0.0
            return
        }
        if (event.repeatCount == 0) distance = 0.0
        val steps = minOf(MAX_STEPS, 1 + event.repeatCount / 5)
        distance += model.seeking.skipSeconds * steps * if (forward) 1 else -1
        model.controls.showSeekBar()
        model.seeking.preview(model.controller.position + distance)
    }
}
