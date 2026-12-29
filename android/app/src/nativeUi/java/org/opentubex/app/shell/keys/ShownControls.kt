package org.opentubex.app.shell.keys

import android.view.View
import androidx.compose.ui.node.RootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsOwner
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull

/**
 * What the interface tells TalkBack about itself, which keys, gamepads and the
 * search in a page work with too. Something that is covered by a sheet or dialog
 * is not in it.
 */
internal object ShownControls {
    /** The view that the interface is drawn in, while there is one. */
    var view: View? = null

    val owner: SemanticsOwner? get() = (view as? RootForTest)?.semanticsOwner

    /** With the parts of a button as one. */
    fun merged(): List<SemanticsNode> = owner?.getAllSemanticsNodes(mergingEnabled = true).orEmpty().filter { it.layoutInfo.isPlaced }

    fun focused(): SemanticsNode? = merged().find { it.config.getOrNull(SemanticsProperties.Focused) == true }

    /** Moves the focus from a control that has others on it, such as the video, to the nearest one in its upper half. Returns whether there is one. */
    fun focusUpperPart(): Boolean {
        val whole = focused() ?: return false
        val bounds = whole.boundsInRoot
        val next = merged()
            .filter { it.id != whole.id && SemanticsActions.RequestFocus in it.config && it.boundsInRoot.run { !isEmpty && center in bounds && center.y < bounds.center.y - 1 } }
            .maxByOrNull { it.boundsInRoot.center.y } ?: return false
        return next.config.getOrNull(SemanticsActions.RequestFocus)?.action?.invoke() == true
    }

    /** A text field has the focus, which gets every letter. Goes through all that shows, too much for each arrow key that is held. */
    val isTyping: Boolean get() = merged().any { it.config.getOrNull(SemanticsProperties.Focused) == true && SemanticsActions.SetText in it.config }

    /** The list or page with the largest part of the window. */
    fun mainScroller(): SemanticsNode? = merged()
        .filter { SemanticsProperties.VerticalScrollAxisRange in it.config && it.boundsInRoot.run { width > 0 && height > 0 } }
        .maxByOrNull { it.boundsInRoot.run { width * height } }
}
