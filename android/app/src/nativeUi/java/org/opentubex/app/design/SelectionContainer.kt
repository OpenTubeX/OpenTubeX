package org.opentubex.app.design

import androidx.compose.foundation.text.selection.SelectionContainer as ComposeSelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties

/** Text that can be selected. That of Compose is a stop for keys, on which they would show nothing. */
@Composable
internal fun SelectionContainer(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val usesKeys = usesKeys()
    ComposeSelectionContainer(modifier.focusProperties { canFocus = !usesKeys }, content)
}
