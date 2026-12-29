package org.opentubex.app.shell

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf

/** A row of a menu. [icon] is a name of src/renderer/icons/iconMap.json. */
class MenuEntry(
    val label: String,
    val icon: String? = null,
    val destructive: Boolean = false,
    val enabled: Boolean = true,
    val checked: Boolean? = null,
    val submenu: List<MenuEntry>? = null,
    /** A second line, such as the current choice of a submenu. */
    val detail: String? = null,
    /** An image in place of the icon, such as a channel's. */
    val image: String? = null,
    /** Shows as a button of the connected group above the rows, under [shortLabel] where there is one. */
    val quickAction: Boolean = false,
    /** Quick actions of the same number share a group of buttons, in the order of their first ones. */
    val quickGroup: Int = 0,
    val shortLabel: String? = null,
    /** What a remote selects first, as the menu's most likely choice. */
    val startsFocused: Boolean = false,
    /** Starts a new group of rows. */
    val startsGroup: Boolean = false,
    /** A click runs it although it has a submenu, which a mouse only has to point at. */
    val runsItself: Boolean = false,
    val onSelect: () -> Unit = {},
)

class PromptButton(val label: String, val icon: String? = null, val primary: Boolean = false, val destructive: Boolean = false, val onSelect: () -> Unit = {})

class Toast(
    val message: String,
    val icon: String? = null,
    val image: String? = null,
    /** [PERSISTENT] stays until it is dismissed. */
    val durationMs: Long = 3000,
    val buttons: List<PromptButton> = emptyList(),
    /** Shows [image] as a round avatar, with [icon] as its fallback. */
    val isAvatar: Boolean = false,
    val verticalButtons: Boolean = false,
    val isDismissible: Boolean = true,
    val closesOnSelect: Boolean = true,
    /** Shows even when the user only wants important messages, as errors and questions do anyway. */
    val isImportant: Boolean = false,
    val onClose: () -> Unit = {},
    val onSelect: (() -> Unit)? = null,
) {
    companion object {
        const val PERSISTENT = Long.MAX_VALUE
    }
}

/** Everything that shows above pages. Calls are safe from any composable or coroutine on the main thread. */
interface Overlays {
    /** A bottom sheet, or a dialog on wide windows. The content closes it with the given function. */
    fun sheet(title: String? = null, content: @Composable ColumnScope.(close: () -> Unit) -> Unit)

    /**
     * A panel with a header, which covers a phone's window and shows as a card
     * under the header elsewhere.
     *
     * @param onBack shows a Back button in the header for as long as it returns something, for nested pages
     */
    fun panel(
        title: @Composable () -> String,
        onBack: @Composable () -> (() -> Unit)? = { null },
        actions: @Composable RowScope.(close: () -> Unit) -> Unit = {},
        content: @Composable ColumnScope.(close: () -> Unit) -> Unit,
    )

    fun menu(title: String? = null, entries: List<MenuEntry>)

    /** @param onDismiss called when it closes without an answer */
    fun prompt(
        title: String,
        message: String? = null,
        buttons: List<PromptButton>,
        onDismiss: () -> Unit = {},
        content: (@Composable ColumnScope.() -> Unit)? = null,
    )

    fun toast(toast: Toast)
    fun toast(message: String, icon: String? = null) = toast(Toast(message, icon))
}

val LocalOverlays = staticCompositionLocalOf<Overlays> { error("No overlay host") }
