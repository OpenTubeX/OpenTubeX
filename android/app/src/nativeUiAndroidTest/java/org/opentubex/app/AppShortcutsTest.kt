package org.opentubex.app

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutManager
import androidx.core.content.getSystemService
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.tabs.TabStore

/** The shortcuts of the app in the launcher. */
class AppShortcutsTest {
    @get:Rule internal val app = NativeApp()

    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
    private val shortcuts get() = context.getSystemService<ShortcutManager>()!!.dynamicShortcuts

    @Test fun theyOpenTheirPagesInTheLanguageOfTheApp() {
        app.launch()
        waitUntil("The launcher gets the shortcuts") { shortcuts.any { it.shortLabel == "History" } }
        app.set("currentLocale", "de-DE")
        waitUntil("They follow the language") { shortcuts.any { it.shortLabel == "Verlauf" } }

        // As the launcher sends them to the app that runs.
        val intents = shortcuts.associate { it.id to it.intent!!.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
        val pages = mapOf("history" to "/history", "refreshSubscriptions" to "/subscriptions", "userplaylists" to "/userplaylists")
        assertEquals(pages.keys + "downloads", intents.keys)
        context.startActivity(intents["downloads"])
        waitUntil("The downloads open") { SettingsWindow.target?.view == "downloads" }
        for ((id, route) in pages) {
            context.startActivity(intents[id])
            waitUntil("$route opens and nothing covers it") { TabStore.active!!.entry.route == route && !SettingsWindow.isOpen }
        }

        app.close()
        app.launch(intents.getValue("history"))
        waitUntil("The page opens at the start") { TabStore.active!!.entry.route == "/history" }
    }
}
