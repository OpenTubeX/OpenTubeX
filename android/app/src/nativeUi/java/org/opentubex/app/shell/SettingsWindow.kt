package org.opentubex.app.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.shell.find.FindInPage
import org.opentubex.app.shell.keys.FocusReturn

/**
 * Where the settings window opens.
 *
 * @param view null for the settings, or `downloads`, `about`, `profile` or `shortcuts`
 * @param match an entry of the settings search, as src/renderer/helpers/settingsSearch.js describes it, to scroll to
 * @param returnsToSettings Back leads to the settings section that opened the view
 */
class SettingsTarget(
    val view: String? = null,
    val section: String? = null,
    val subpage: String? = null,
    val match: JsonElement? = null,
    val returnsToSettings: Boolean = false,
)

/** The one window for settings, downloads and the about page, which lies over the tabs. Main thread only. */
object SettingsWindow {
    /** Draws the window's content. The settings package sets it. It closes with [close] and handles Back within its pages. */
    var content: (@Composable (SettingsTarget) -> Unit)? by mutableStateOf(null)

    /** What it shows, or null while it is closed. A new target moves an open window. */
    var target: SettingsTarget? by mutableStateOf(null)
        private set

    val isOpen get() = target != null

    private var opener: FocusReturn? = null

    /** Whether nothing of the tabs is left to see behind the window, for drawing. */
    internal var coversTabs: () -> Boolean by mutableStateOf({ false })

    /** Where the header's buttons for the views are, which the window grows out of. */
    internal val buttons = mutableStateMapOf<String?, Rect>()

    fun open(target: SettingsTarget = SettingsTarget()) {
        PlayerSlot.exitFullscreen()
        FindInPage.close()
        if (!isOpen) opener = FocusReturn.now()
        this.target = target
        report(target.section == "sync")
    }

    fun close() {
        if (target == null) return
        FindInPage.close()
        target = null
        report(false)
    }

    /** What gets the focus back when the window has gone. */
    internal fun takeOpener(): FocusReturn? = opener.also { opener = null }

    /** Called by the settings pages, as a failed sync shows no toast over the section that explains it. */
    fun showsSection(section: String?) = report(section == "sync")

    private fun report(showsSync: Boolean) {
        Core.launch("shell.settingsWindow", SettingsWindowInput(isOpen, target?.view, showsSync))
    }
}
