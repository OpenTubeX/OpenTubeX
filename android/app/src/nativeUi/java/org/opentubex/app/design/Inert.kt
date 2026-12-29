package org.opentubex.app.design

import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.clearAndSetSemantics

/** Only shows a part of the app, such as in a preview of it. Touch, keys and screen readers pass it by. */
fun Modifier.inert(): Modifier = clearAndSetSemantics { }.focusProperties { canFocus = false }
    .takesNoTouch()

private fun Modifier.takesNoTouch(): Modifier = pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() } } }

/** Reacts to nothing while it leaves, so that a second tap or press does not choose again. */
internal fun Modifier.leaves(isClosing: Boolean): Modifier = if (isClosing) onPreviewKeyEvent { it.key != Key.Back }.takesNoTouch() else this
