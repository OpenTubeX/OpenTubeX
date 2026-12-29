package org.opentubex.app.shell

import org.opentubex.app.core.Core
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabStore

/** Closing, loading or unloading as many tabs asks first. */
private const val MULTIPLE_TABS_CONFIRM_THRESHOLD = 5

enum class BulkAction(val key: String, val setting: String, val button: String, val icon: String) {
    Close("Close Multiple Tabs Confirmation", "confirmCloseMultipleTabs", "Close Tabs", "rectangle-xmark"),
    Load("Load Multiple Tabs Confirmation", "confirmLoadMultipleTabs", "Load Tabs", "download"),
    Unload("Unload Multiple Tabs Confirmation", "confirmUnloadMultipleTabs", "Unload Tabs", "right-from-bracket"),
}

/** What the shell does from more than one place. Main thread only. */
object ShellActions {
    /** Leaves the app, set by the activity. */
    internal var finishApp: () -> Unit = {}

    fun openInNewTab(route: Route, preview: PagePreview = PagePreview(), background: Boolean = true, incognito: Boolean = false) {
        val tabId = TabStore.open(route.fullPath, preview, newTab = true, makeActive = !background, incognito = incognito) ?: return
        // Without tabs, the page opened in place.
        if (!background || !TabStore.tabsEnabled) return
        ShellOverlays.toast(Toast(t("Context Menu.Opened in a Background Tab"), image = preview.thumbnail))
        TabStore.openedInBackground(tabId)
    }

    fun openLink(url: String, tabId: String? = TabStore.active?.id, title: String? = null, newTab: Boolean = false, background: Boolean = false) {
        Core.launch("shell.openLink", LinkInput(url, tabId, title, newTab, !background))
    }

    /** Asks before an action on many tabs, unless the user turned the question off. */
    fun confirmBulk(action: BulkAction, count: Int, run: () -> Unit) {
        if (count < MULTIPLE_TABS_CONFIRM_THRESHOLD || !Settings.get(action.setting, true)) {
            run()
            return
        }
        ShellOverlays.prompt(
            title = t("${action.key}.Title"),
            message = "${tCount("${action.key}.Message", count.toLong())}\n\n${t("Confirmations.Settings Hint")}",
            buttons = listOf(
                PromptButton(tCount("${action.key}.${action.button}", count.toLong()), action.icon, primary = true, onSelect = run),
                PromptButton(t("Cancel"), "xmark"),
                PromptButton(t("Confirmations.Never Ask Again"), "eye-slash") {
                    Settings.update(action.setting, false)
                    run()
                },
            ),
        )
    }

    /** Closes a tab. For the last one, that means to leave the app. */
    fun closeTab(tab: Tab) {
        if (TabStore.session?.tabs?.size == 1) requestExit() else TabStore.close(tab.id)
    }

    fun requestExit() {
        if (!Settings.get("confirmCloseApp", true)) {
            finishApp()
            return
        }
        ShellOverlays.prompt(
            title = t("Close Confirmation.Title"),
            message = t("Close Confirmation.Message"),
            buttons = listOf(
                PromptButton(t("Close Confirmation.Quit"), "power-off", destructive = true, onSelect = finishApp),
                PromptButton(t("Cancel"), "xmark"),
                PromptButton(t("Close Confirmation.Never Ask Again"), "eye-slash") {
                    Settings.update("confirmCloseApp", false)
                    finishApp()
                },
            ),
        )
    }
}
