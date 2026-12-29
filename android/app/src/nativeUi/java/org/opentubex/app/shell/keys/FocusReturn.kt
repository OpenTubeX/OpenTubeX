package org.opentubex.app.shell.keys

import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.getOrNull

/** Enough for what lay above to let go of the focus. */
private const val FRAMES = 3

/** The control that keys or a remote were on when something opened above it. It gets the focus back once that has gone. */
internal class FocusReturn private constructor(private val control: SemanticsNode) {
    suspend fun giveBack() {
        // Android gives it to the first control of the window meanwhile.
        repeat(FRAMES) { withFrameNanos {} }
        // The control can have left with its page.
        runCatching { control.config.getOrNull(SemanticsActions.RequestFocus)?.action?.invoke() }
    }

    companion object {
        /** Null for touch, which leaves no control with the focus. */
        fun now(): FocusReturn? = if (ShownControls.view?.isInTouchMode != false) null else ShownControls.focused()?.let(::FocusReturn)
    }
}
