package org.opentubex.app.player.controls

import android.content.res.Resources
import android.view.KeyEvent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import org.opentubex.app.core.Settings
import org.opentubex.app.shell.keys.KeyScroller
import org.opentubex.app.shell.keys.PAGE_SHARE
import org.opentubex.app.shell.pages.PageFocus

/**
 * Who gets the keys that both the page and the player use, by what the viewer
 * pressed last. With the setting `navigationKeysFollowFocus`, the arrows, Page
 * Up, Page Down, Home and End scroll the page once they have pressed something
 * outside the player, or a panel over the video. Vim-style keys go to the page
 * until they press the player.
 */
object NavigationKeys {
    private const val ARROW_STEP_DP = 40

    private enum class Owner { Page, Player }

    private var owner: Owner? = null
    /** The viewer pressed the player last. */
    val isOnPlayer get() = owner == Owner.Player
    /**
     * A press led the focus to where it is in the player, and no key has moved it since. Only keys keep the controls on
     * screen, as somebody who presses them does not need to see where they are.
     */
    internal var isFocusPressed: Boolean by mutableStateOf(false)
        private set
    /** The last key before the last press. */
    private var pressedAfter = -1

    internal fun reset() {
        owner = null
    }

    /** Presses in here choose who gets the keys. What is inside of it can choose otherwise. */
    fun Modifier.takesNavigationKeys(forPage: Boolean): Modifier = onFocusChanged {
        if (!forPage) isFocusPressed = it.hasFocus && pressedAfter == PageFocus.keys
        // The page that opens gives the focus to something, which the viewer did not choose.
        if (it.hasFocus && !PageFocus.isGiven) take(forPage)
    }.onPreviewKeyEvent {
        if (it.type == KeyEventType.KeyDown) isFocusPressed = false
        false
    }.pointerInput(forPage) {
        awaitPointerEventScope {
            // Inner parts see the first pass last, so theirs counts.
            while (true) if (awaitPointerEvent(PointerEventPass.Initial).type == PointerEventType.Press) {
                take(forPage)
                if (!forPage) {
                    pressedAfter = PageFocus.keys
                    isFocusPressed = true
                }
            }
        }
    }

    private fun take(forPage: Boolean) {
        owner = if (forPage) Owner.Page else Owner.Player
    }

    /** Scrolls the page if it has the keys. Returns whether it took the event. */
    internal fun onKey(event: KeyEvent): Boolean {
        if (owner != Owner.Page || !event.hasNoModifiers() || !Settings.get("navigationKeysFollowFocus", false)) return false
        val arrow = ARROW_STEP_DP * Resources.getSystem().displayMetrics.density
        val action: () -> Unit = when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_UP -> ({ KeyScroller.step { -arrow } })
            KeyEvent.KEYCODE_DPAD_DOWN -> ({ KeyScroller.step { arrow } })
            KeyEvent.KEYCODE_PAGE_UP -> ({ KeyScroller.step { -it * PAGE_SHARE } })
            KeyEvent.KEYCODE_PAGE_DOWN -> ({ KeyScroller.step { it * PAGE_SHARE } })
            KeyEvent.KEYCODE_MOVE_HOME -> ({ KeyScroller.toEdge(isEnd = false) })
            KeyEvent.KEYCODE_MOVE_END -> ({ KeyScroller.toEdge(isEnd = true) })
            // Nothing scrolls sideways, but they must not seek either.
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT -> ({})
            else -> return false
        }
        if (event.action == KeyEvent.ACTION_DOWN) action()
        return true
    }
}
