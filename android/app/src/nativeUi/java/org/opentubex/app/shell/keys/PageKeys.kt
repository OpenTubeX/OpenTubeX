package org.opentubex.app.shell.keys

import android.view.KeyEvent
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.overlays.ShellOverlays

/** Leaves a part of the page in view, so that a reader finds the place again. */
internal const val PAGE_SHARE = 0.9f

/**
 * Home, End, Page Up, Page Down and Space scroll what shows, as they do in a web page. Handles, sliders, menus, text
 * fields and the player get theirs first. Main thread only.
 */
internal object PageKeys {
    /** All that went down in the window, whatever used them. */
    private val pressed = HashSet<Int>()
    private var isLoneRelease = false
    /** Scrolled instead of reaching the control with the focus, which must not get its end either. */
    private var taken: Int? = null
    /** The focus only went to the first control as the touch mode ended, so Space must not press that. */
    private var isFocusAccidental = false

    /** Has to know every key, before anything can use it. */
    fun onKey(event: KeyEvent) {
        if (event.action == KeyEvent.ACTION_DOWN) pressed += event.keyCode
        isLoneRelease = event.action == KeyEvent.ACTION_UP && !pressed.remove(event.keyCode)
    }

    /** The key goes up without having gone down, as Android took that to leave the touch mode. */
    fun isLoneRelease(event: KeyEvent) = isLoneRelease && event.action == KeyEvent.ACTION_UP && !event.isCanceled

    /**
     * @param dispatch hands the key to the interface, and says whether that used it
     * @return whether anything used it
     */
    fun handle(event: KeyEvent, dispatch: () -> Boolean): Boolean {
        val key = event.keyCode
        val direction = directionOf(event)
        if (direction == 0 || Shortcuts.isRecording) {
            if (!KeyEvent.isModifierKey(key)) isFocusAccidental = false
            return dispatch()
        }
        if (event.action == KeyEvent.ACTION_UP) {
            if (taken == key) return true.also { taken = null }
            // Prompts and menus choose the control that gets the focus.
            if (isLoneRelease) isFocusAccidental = !ShellOverlays.isModalOpen
            return dispatch() || isLoneRelease && scrolls(event) && !(key == KeyEvent.KEYCODE_SPACE && ShellOverlays.isModalOpen) && scroll(key, direction)
        }
        taken = null
        val focused = ShownControls.focused()
        // Lists would take these for the row or shelf that has the focus, and jump. Space follows no link, which cards are.
        val skipsControl = scrolls(event) && when (key) {
            KeyEvent.KEYCODE_SPACE -> focused == null || focused.isTile || isFocusAccidental && !ShellOverlays.isModalOpen
            KeyEvent.KEYCODE_PAGE_UP, KeyEvent.KEYCODE_PAGE_DOWN -> focused == null || SemanticsActions.SetProgress !in focused.config
            else -> false
        }
        if (!skipsControl) return dispatch() || scrolls(event) && scroll(key, direction, event.repeatCount > 0)
        taken = key
        return scroll(key, direction, event.repeatCount > 0)
    }

    private fun directionOf(event: KeyEvent): Int = when (event.keyCode) {
        KeyEvent.KEYCODE_SPACE -> if (event.hasNoModifiers()) 1 else if (event.hasModifiers(KeyEvent.META_SHIFT_ON)) -1 else 0
        KeyEvent.KEYCODE_PAGE_DOWN, KeyEvent.KEYCODE_MOVE_END -> if (event.hasNoModifiers()) 1 else 0
        KeyEvent.KEYCODE_PAGE_UP, KeyEvent.KEYCODE_MOVE_HOME -> if (event.hasNoModifiers()) -1 else 0
        else -> 0
    }

    private fun scrolls(event: KeyEvent) = !PlayerSlot.isFullscreen && !event.isCanceled && !ShownControls.isTyping

    private fun scroll(key: Int, direction: Int, isHeld: Boolean = false): Boolean {
        val target = target(direction) ?: return false
        val goesToEdge = key == KeyEvent.KEYCODE_MOVE_HOME || key == KeyEvent.KEYCODE_MOVE_END
        if (!goesToEdge) KeyScroller.step(target) { it * PAGE_SHARE * direction }
        else if (!isHeld) KeyScroller.toEdge(isEnd = direction > 0, target)
        return true
    }

    /** The closest list around the focus that can still go there, such as a panel beside a video, or what fills the window. */
    private fun target(direction: Int): SemanticsNode? {
        val around = generateSequence(ShownControls.focused()) { it.parent }.filter { SemanticsProperties.VerticalScrollAxisRange in it.config }.toList()
        return around.find { KeyScroller.canScroll(it, direction) } ?: around.lastOrNull() ?: if (ShellOverlays.floatingMenu == null) ShownControls.mainScroller() else null
    }
}
