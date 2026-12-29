package org.opentubex.app.player.engine.session

import android.view.KeyEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Lets the keys of headphones that skip to another video rewind and fast forward instead, like
 * AndroidMediaSessionService.java for the WebView interface.
 */
internal class HeadsetKeys(private val scope: CoroutineScope, private val perform: (MediaAction) -> Unit, private val togglePlay: () -> Unit) {
    /** Runs while a press waits for a second one. */
    private var press: Job? = null

    /**
     * Takes a key that went down.
     *
     * @param canSeek whether the setting is on and the video can seek. One that can't keeps previous and next.
     * @return whether the key was handled
     */
    fun onKey(keyCode: Int, isRepeated: Boolean, canSeek: Boolean): Boolean {
        val isSecondPress = press?.isActive == true
        // A press that waits must not undo a key that follows it, such as pause.
        if (!isRepeated) press?.cancel()
        if (!canSeek) return false
        when (keyCode) {
            KeyEvent.KEYCODE_MEDIA_NEXT -> perform(MediaAction.FAST_FORWARD)
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> perform(MediaAction.REWIND)
            // Headsets with a single button skip to the next video with a double press.
            KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> when {
                isRepeated -> {}
                isSecondPress -> perform(MediaAction.FAST_FORWARD)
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
