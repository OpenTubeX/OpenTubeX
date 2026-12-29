package org.opentubex.app.shell.keys

import android.os.SystemClock
import android.view.KeyEvent
import kotlin.math.cbrt
import org.opentubex.app.core.Core
import org.opentubex.app.core.Settings
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.RoutesInput
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.ShellActions
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.panels.openCommandPalette
import org.opentubex.app.shell.tabs.TabStore

private const val DEFAULT_STEP = 60
private val STEPS = 20..600
/** Pixels of the interface per second while a key that scrolls by the default step is held. */
private const val HELD_SPEED = 1000f
/** After this, a started sequence is dropped, like Vim's timeoutlen. */
private const val SEQUENCE_TIMEOUT_MS = 1000L

/** The Vim-style keys, which a setting turns on. See src/renderer/components/FtVimNavigation. */
internal object VimKeys {
    private class Action(
        /** Scrolls by a distance of its own, which holding the key continues. */
        val scrolls: Boolean = false,
        /** Acts on the page or its tab, which an open sheet covers. */
        val pageOnly: Boolean = false,
        val needsTabs: Boolean = false,
        val run: (isHeld: Boolean) -> Unit,
    )

    private var sequence = emptyList<KeyPress>()
    private var sequenceAt = 0L
    private var heldKey = 0

    private val step get() = Settings.get("vimNavigationScrollStep", DEFAULT_STEP).coerceIn(STEPS)
    private val density get() = (ShownControls.view?.resources?.displayMetrics?.density ?: 1f) * Settings.get("uiScale", 100) / 100f

    private fun scroll(direction: Int, distance: (height: Float) -> Float) = Action(scrolls = true) { isHeld ->
        if (!isHeld) KeyScroller.step { direction * distance(it) }
        else {
            // The speed grows much slower than the distance, so that the page stays readable.
            val height = ShownControls.mainScroller()?.boundsInRoot?.height ?: 0f
            KeyScroller.hold(direction * HELD_SPEED * density * cbrt(distance(height) / (DEFAULT_STEP * density)))
        }
    }

    private val actions: Map<String, Action> = mapOf(
        "SCROLL_DOWN" to scroll(1) { step * density },
        "SCROLL_UP" to scroll(-1) { step * density },
        "SCROLL_HALF_PAGE_DOWN" to scroll(1) { it / 2 },
        "SCROLL_HALF_PAGE_UP" to scroll(-1) { it / 2 },
        "SCROLL_TO_TOP" to Action { KeyScroller.toEdge(isEnd = false) },
        "SCROLL_TO_BOTTOM" to Action { KeyScroller.toEdge(isEnd = true) },
        "OPEN_LINK" to Action { LinkHints.show() },
        "HISTORY_BACKWARD" to Action(pageOnly = true) { TabStore.active?.let { TabStore.go(it.id, -1) } },
        "HISTORY_FORWARD" to Action(pageOnly = true) { TabStore.active?.let { TabStore.go(it.id, 1) } },
        "OPEN_COMMAND_PALETTE" to Action(pageOnly = true) { TabStore.active?.let(::openCommandPalette) },
        "COPY_CURRENT_URL" to Action(pageOnly = true) { TabStore.active?.let { Core.launch("shell.copyTabLinks", RoutesInput(listOf(it.entry.route))) } },
        "NEW_TAB" to Action(pageOnly = true, needsTabs = true) { TabStore.create() },
        "CLOSE_TAB" to Action(pageOnly = true, needsTabs = true) { TabStore.active?.let(ShellActions::closeTab) },
        "RESTORE_CLOSED_TAB" to Action(pageOnly = true, needsTabs = true) { TabStore.reopenClosed() },
        "PREV_TAB" to Action(pageOnly = true, needsTabs = true) { TabStore.activateNext(-1) },
        "NEXT_TAB" to Action(pageOnly = true, needsTabs = true) { TabStore.activateNext(1) },
    )

    fun handle(press: KeyPress, event: KeyEvent): Boolean {
        if (!Settings.get("vimNavigation", false) || Settings.get("tvLayout", false)) return false
        if (ShownControls.isTyping || PlayerSlot.isFullscreen || PlayerSlot.takesKeys()) {
            sequence = emptyList()
            return false
        }
        if (SystemClock.uptimeMillis() - sequenceAt > SEQUENCE_TIMEOUT_MS) sequence = emptyList()
        val presses = sequence + press
        val isCovered = ShellOverlays.isModalOpen || SettingsWindow.isOpen
        var startsSequence = false
        for ((name, action) in actions) {
            if (action.pageOnly && isCovered || action.needsTabs && !TabStore.tabsEnabled) continue
            when (matchSequence(presses, Shortcuts.bindings["VIM.$name"] ?: continue)) {
                SequenceMatch.Complete -> {
                    sequence = emptyList()
                    val isHeld = event.repeatCount > 0
                    if (!action.scrolls) KeyScroller.stop()
                    if (isHeld) heldKey = event.keyCode
                    if (!isHeld || action.scrolls) action.run(isHeld)
                    return true
                }
                SequenceMatch.Prefix -> startsSequence = true
                null -> {}
            }
        }
        if (startsSequence) {
            sequence = presses
            sequenceAt = SystemClock.uptimeMillis()
            return true
        }
        if (sequence.isEmpty()) return false
        // A key that does not go on with the sequence may start another.
        sequence = emptyList()
        return handle(press, event)
    }

    /** Ends the scrolling of a held key. */
    fun release(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_UP && event.keyCode == heldKey && heldKey != 0) {
            heldKey = 0
            KeyScroller.stop()
        }
        return false
    }
}
