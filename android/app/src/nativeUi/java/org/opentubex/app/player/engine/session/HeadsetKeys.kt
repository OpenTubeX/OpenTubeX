package org.opentubex.app.player.engine.session

import android.view.KeyEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Handles the keys of headphones that Android can't: those that rewind and fast forward instead of skipping to another
 * video, and those whose button the notification does not show, like AndroidMediaSessionService.java for the WebView
 * interface.
 */
internal class HeadsetKeys(private val scope: CoroutineScope, private val perform: (MediaAction) -> Unit, private val togglePlay: () -> Unit) {
    /** Runs while a press waits for a second one. */
    private var press: Job? = null

    /**
     * Takes a key that went down.
     *
     * @param back what the previous key does, and [forward] the next key, or null to leave the key to Android
     * @return whether the key was handled
     */
    fun onKey(keyCode: Int, isRepeated: Boolean, back: MediaAction?, forward: MediaAction?): Boolean {
        val isSecondPress = press?.isActive == true
        // A press that waits must not undo a key that follows it, such as pause.
        if (!isRepeated) press?.cancel()
        when (keyCode) {
            KeyEvent.KEYCODE_MEDIA_NEXT -> perform(forward ?: return false)
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> perform(back ?: return false)
            // Headsets with a single button skip to the next video with a double press.
            KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> when {
                forward == null -> return false
                isRepeated -> {}
                isSecondPress -> perform(forward)
                else -> press = scope.launch {
                    delay(DOUBLE_PRESS_MS)
                    togglePlay()
                }
            }
            else -> return false
        }
        return true
    }

    private companion object {
        /** What Android allows between both presses, see ViewConfiguration.getDoubleTapTimeout. */
        const val DOUBLE_PRESS_MS = 300L
    }
}
