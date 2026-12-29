package org.opentubex.app.shell

import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.opentubex.app.shell.pages.PageState

/**
 * A sheet that belongs to the page on screen but lies over the shell's bars,
 * such as the comments below a video that goes on playing. It is not modal, and
 * the mini player and everything of the shell that opens cover it.
 */
object PageSheetSlot {
    var content: (@Composable BoxScope.() -> Unit)? by mutableStateOf(null)
        private set

    /** Sheets over a page that show something, also those that a page draws itself. */
    private var openSheets = 0
    val isOpen get() = openSheets > 0

    /** Lets Escape close a sheet as Back does. */
    @Composable
    internal fun Announce(isOpen: Boolean) {
        if (isOpen) DisposableEffect(Unit) {
            openSheets++
            onDispose { openSheets-- }
        }
    }

    /** The sheet fades with its page. Read while drawing. */
    var opacity: () -> Float = { 1f }
        private set

    fun show(page: PageState, sheet: @Composable BoxScope.() -> Unit) {
        // The page can leave a frame before its sheet does.
        opacity = { if (page.isPresented) page.opacity() else 0f }
        content = sheet
    }

    /** Another page may have put its own sheet here already. */
    fun remove(sheet: @Composable BoxScope.() -> Unit) {
        if (content === sheet) content = null
    }
}
