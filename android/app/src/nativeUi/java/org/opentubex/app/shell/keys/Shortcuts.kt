package org.opentubex.app.shell.keys

import android.app.Activity
import android.content.res.Configuration
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.KeyboardShortcutInfo
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.opentubex.app.BuildConfig
import org.opentubex.app.core.Core
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.RoutesInput
import org.opentubex.app.shell.SettingsTarget
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.ShellActions
import org.opentubex.app.shell.bars.refreshSubscriptions
import org.opentubex.app.shell.find.FindInPage
import org.opentubex.app.shell.organizer.Organizer
import org.opentubex.app.shell.overlays.PanelLayer
import org.opentubex.app.shell.overlays.PanelPlace
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.pages.PageStates
import org.opentubex.app.shell.panels.Tutorial
import org.opentubex.app.shell.panels.openCommandPalette
import org.opentubex.app.shell.search.SearchState
import org.opentubex.app.shell.tabs.TabStore

/** A keyboard is attached, so shortcuts are worth showing. */
internal fun Configuration.hasHardwareKeyboard() =
    keyboard == Configuration.KEYBOARD_QWERTY && hardKeyboardHidden != Configuration.HARDKEYBOARDHIDDEN_YES

/** The keyboard shortcuts of the app itself. Players and lists handle theirs. Main thread only. */
internal object Shortcuts {
    /** By their path in src/constants.js below `APP`, such as `GENERAL.NEW_TAB`, with the user's changes. Empty ones are off. */
    var bindings: Map<String, String> by mutableStateOf(emptyMap())
        private set

    /** The settings take the next keys as a new shortcut, so those that already are one do nothing else. */
    var isRecording = false

    /** Called once per process. */
    fun start() {
        Core.scope.launch(Dispatchers.Main) {
            Core.slice<Map<String, String>>("shell.shortcuts").collect { bindings = it }
        }
    }

    /** Whether a key press is a shortcut that a part of the interface handles itself, such as `SITUATIONAL.REFRESH`. */
    fun isFor(event: KeyEvent, name: String): Boolean = bindings[name]?.let { shortcut -> KeyPress.of(event)?.matches(shortcut) } == true

    private fun KeyPress.isFor(vararg names: String) = names.any { name -> bindings["GENERAL.$name"]?.let(::matches) == true }

    /**
     * Runs the shortcut of a key press.
     *
     * @return whether there was one
     */
    fun handle(event: KeyEvent): Boolean {
        if (isRecording) return false
        if (LinkHints.isShown) return LinkHints.handle(event)
        if (event.action != KeyEvent.ACTION_DOWN) return VimKeys.release(event)
        val press = KeyPress.of(event) ?: return false
        // The error covers the tabs, which must not change unseen.
        if (Tutorial.isOpen || Core.state.value is Core.State.Failed) return false
        return runShortcut(press, event.repeatCount > 0) || VimKeys.handle(press, event)
    }

    private fun runShortcut(press: KeyPress, isRepeat: Boolean): Boolean {
        val tab = TabStore.active ?: return false
        if (press.isFor("OPEN_COMMAND_PALETTE")) {
            val palette = ShellOverlays.layers.find { it is PanelLayer && it.place == PanelPlace.Palette && !it.isClosing }
            if (palette != null) palette.close() else if (!ShellOverlays.isModalOpen) openCommandPalette(tab)
            return true
        }
        if (Organizer.isOpen) return false
        val isCovered = ShellOverlays.isModalOpen
        if (press.isFor("COPY_CURRENT_URL")) Core.launch("shell.copyTabLinks", RoutesInput(listOf(tab.entry.route)))
        else if (press.isFor("FIND_IN_PAGE")) { if (isCovered) FindInPage.sheetSearch?.invoke() else FindInPage.start() }
        else if (press.isFor("OPEN_FILE")) Core.launch("shell.openFile", NoInput())
        else if (press.isFor("NAVIGATE_TO_DOWNLOADS")) { if (BuildConfig.BUNDLES_YT_DLP && Settings.get("enableDownloads", true)) SettingsWindow.open(SettingsTarget("downloads")) else return false }
        else if (press.isFor("NAVIGATE_TO_SETTINGS")) { if (SettingsWindow.isOpen) SettingsWindow.close() else SettingsWindow.open() }
        else if (FindInPage.isOpen && press.isFor("FIND_NEXT", "FIND_NEXT_ALT")) FindInPage.move(1)
        else if (FindInPage.isOpen && press.isFor("FIND_PREVIOUS", "FIND_PREVIOUS_ALT")) FindInPage.move(-1)
        else if (FindInPage.isOpen && press.key == "escape") FindInPage.close()
        else if (press.isFor("SHOW_SHORTCUTS") && !ShownControls.isTyping) { if (SettingsWindow.target?.view == "shortcuts") SettingsWindow.close() else SettingsWindow.open(SettingsTarget("shortcuts")) }
        else return !isCovered && runTabShortcut(press, isRepeat)
        return true
    }

    /** Those that act on the tabs, which sheets and prompts cover. */
    private fun runTabShortcut(press: KeyPress, isRepeat: Boolean): Boolean {
        val tab = TabStore.active ?: return false
        val session = TabStore.session ?: return false
        if (TabStore.tabsEnabled) {
            if (press.isFor("SWITCH_TO_TAB") && !ShownControls.isTyping) {
                session.tabs.getOrNull(press.key.toInt() - 1)?.let { TabStore.activate(it.id) } ?: return false
                return true
            }
            if (press.isFor("NEW_TAB")) return TabStore.create() != null
            if (press.isFor("NEW_INCOGNITO_TAB")) return TabStore.create(incognito = true) != null
            if (press.isFor("RESTORE_CLOSED_TAB")) return true.also { TabStore.reopenClosed() }
            if (press.isFor("CLOSE_TAB")) return true.also { ShellActions.closeTab(tab) }
            if (press.isFor("NEXT_TAB")) return true.also { TabStore.activateNext(1) }
            if (press.isFor("PREV_TAB")) return true.also { TabStore.activateNext(-1) }
        }
        if (press.isFor("RELOAD_TAB", "RELOAD_TAB_ALT")) {
            // Feeds refresh instead of only showing again what they have.
            if (!PageStates.get(tab.id, tab.entry).requestRefresh()) TabStore.reload(tab.id)
            return true
        }
        if (press.isFor("HISTORY_BACKWARD")) return true.also { TabStore.go(tab.id, -1) }
        if (press.isFor("HISTORY_FORWARD")) return true.also { TabStore.go(tab.id, 1) }
        if (press.isFor("NAVIGATE_TO_HISTORY")) return true.also { openPage("/history") }
        if (press.isFor("FOCUS_SEARCH", "FOCUS_SEARCH_ALT") || press.isFor("FOCUS_SEARCH_ALT_SLASH") && !ShownControls.isTyping) return true.also { openSearch() }
        if (isRepeat) return false
        if (press.isFor("REFRESH_SUBSCRIPTIONS") && !ShownControls.isTyping) return true.also { refreshSubscriptions() }
        if (SettingsWindow.isOpen) return false
        if (press.isFor("FOCUS_FIRST_VIDEO") && !PlayerSlot.isFullscreen && !ShownControls.isTyping) return true.also { focusFirstVideo() }
        return bindings["SITUATIONAL.REFRESH"]?.let(press::matches) == true && !ShownControls.isTyping && PageStates.get(tab.id, tab.entry).requestRefresh()
    }

    private fun openPage(route: String) {
        SettingsWindow.close()
        PlayerSlot.exitFullscreen()
        TabStore.open(route)
    }

    private fun openSearch() {
        SettingsWindow.close()
        SearchState.open(selectText = true)
    }

    /** For the system's list of shortcuts, which Meta and `/` open. */
    fun describe(activity: Activity): List<KeyboardShortcutGroup> {
        val shown = LABELS.mapNotNull { (name, key) ->
            val shortcut = bindings["GENERAL.$name"].orEmpty()
            val parts = shortcut.split('+')
            val character = parts.last().singleOrNull() ?: return@mapNotNull null
            var modifiers = 0
            if (parts.any { it == "ctrl" || it == "control" }) modifiers = modifiers or KeyEvent.META_CTRL_ON
            if ("alt" in parts) modifiers = modifiers or KeyEvent.META_ALT_ON
            if ("shift" in parts) modifiers = modifiers or KeyEvent.META_SHIFT_ON
            KeyboardShortcutInfo(t(key), character.lowercaseChar(), modifiers)
        }
        return if (shown.isEmpty()) emptyList() else listOf(KeyboardShortcutGroup(activity.applicationInfo.loadLabel(activity.packageManager), shown))
    }

    private val LABELS = listOf(
        "OPEN_COMMAND_PALETTE" to "CommandPalette.Open",
        "SHOW_SHORTCUTS" to "KeyboardShortcutPrompt.Show Keyboard Shortcuts",
        "FOCUS_SEARCH" to "KeyboardShortcutPrompt.Focus Search",
        "FIND_IN_PAGE" to "KeyboardShortcutPrompt.Find in Page",
        "COPY_CURRENT_URL" to "Share.Copy Link",
        "NAVIGATE_TO_SETTINGS" to "KeyboardShortcutPrompt.Navigate to Settings",
        "NAVIGATE_TO_HISTORY" to "KeyboardShortcutPrompt.Navigate to History",
        "NAVIGATE_TO_DOWNLOADS" to "Downloads.Open Downloads",
        "NEW_TAB" to "KeyboardShortcutPrompt.New Tab",
        "NEW_INCOGNITO_TAB" to "KeyboardShortcutPrompt.New Incognito Tab",
        "CLOSE_TAB" to "KeyboardShortcutPrompt.Close Tab",
        "RESTORE_CLOSED_TAB" to "KeyboardShortcutPrompt.Reopen Closed Tab",
        "RELOAD_TAB" to "KeyboardShortcutPrompt.Reload Tab",
    )
}
