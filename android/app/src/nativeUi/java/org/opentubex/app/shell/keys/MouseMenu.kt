package org.opentubex.app.shell.keys

import android.view.InputDevice
import android.view.MotionEvent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.getOrNull
import org.opentubex.app.core.t
import org.opentubex.app.shell.overlays.ShellOverlays

/** The right button of a mouse opens the menus that a finger opens by holding. */
internal object MouseMenu {
    /** Until the pages take input again after a menu above them has closed */
    private const val REOPEN_DELAY_MS = 50L
    private var isPressed = false

    /** Where a mouse or keyboard opens a menu, for as long as the control under it handles that. */
    var anchor: Rect? = null
        private set

    /** @return whether the event belongs to such a press, which nothing else then gets */
    fun handle(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            isPressed = event.isFromSource(InputDevice.SOURCE_MOUSE) && event.isButtonPressed(MotionEvent.BUTTON_SECONDARY)
            if (isPressed) press(Offset(event.x, event.y))
        }
        return isPressed
    }

    private fun press(at: Offset) {
        val shown = ShellOverlays.floatingMenu ?: return open(at)
        if (at in shown) return
        shown.close()
        ShownControls.view?.postDelayed({ open(at) }, REOPEN_DELAY_MS)
    }

    private fun open(at: Offset) {
        val menu = ShownControls.merged()
            .filter { at in it.boundsInRoot }
            .mapNotNull { node -> node.menu()?.let { node to it } }
            .minByOrNull { (node) -> node.boundsInRoot.run { width * height } }
            ?.second ?: return
        openAt(Rect(at, at)) { menu() }
    }

    /** For the menu key, which opens the menu below what has the focus. */
    fun openForKey(open: () -> Unit) = openAt(ShownControls.focused()?.boundsInRoot, open)

    private inline fun openAt(place: Rect?, open: () -> Unit) {
        anchor = place
        try {
            open()
        } finally {
            anchor = null
        }
    }

    /** Controls that a finger can also drag have their menu as an action for TalkBack. */
    internal fun SemanticsNode.menu(): (() -> Boolean)? =
        config.getOrNull(SemanticsActions.OnLongClick)?.action
            ?: config.getOrNull(SemanticsActions.CustomActions)?.find { it.label == t("Context Menu.Context Menu") }?.action
}
