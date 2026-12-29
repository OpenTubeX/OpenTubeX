package org.opentubex.app.settings

import androidx.compose.runtime.Composable
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.shell.Route

/**
 * Where the settings open.
 *
 * @param view null for the settings themselves, or `downloads`, `profile`, `about` or `shortcuts`
 * @param section a category, or an ID that links and older versions use
 * @param match a result of the settings search, as src/renderer/helpers/settingsSearch.js describes it
 * @param returnsToSettings whether Back leads from [view] to the settings
 */
class SettingsRequest(
    val view: String? = null,
    val section: String? = null,
    val subpage: String? = null,
    val match: JsonElement? = null,
    val returnsToSettings: Boolean = false,
)

/**
 * What the settings window needs from the areas around it. The settings handle
 * Back within their pages, and leave it to the window where it closes that.
 */
interface SettingsHost {
    /** Closes the window. */
    fun close()

    /** Opens a web address, or a page of the app that it stands for. */
    fun openLink(url: String)

    /** Opens a web address outside of the app, such as a page to sign in on. */
    fun openInBrowser(url: String)

    /** Closes the window and opens a page. */
    fun open(route: Route)

    fun showTutorial()

    /** Tells which category shows. The one for syncing explains its failures itself, so they need no toast. */
    fun showsSection(section: String?) {}

    /** The list of downloads, which fills the window below its header. */
    @Composable fun Downloads()

    /** The profile manager, which fills the window below its header. It handles Back within itself. */
    @Composable fun Profiles()
}
