package org.opentubex.app

import android.content.Intent
import android.content.pm.ShortcutManager
import androidx.lifecycle.Lifecycle
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.shell.SettingsTarget
import org.opentubex.app.shell.SettingsWindow

class AppIconPickerTest {
    @get:Rule internal val app = NativeApp()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test fun pickedIconIsTheOnlyLauncherAndKeepsTheAppAndItsShortcuts() {
        val original = AppIconPlugin.current(context)
        try {
            app.launch()
            val shortcuts = context.getSystemService(ShortcutManager::class.java)
            waitUntil("The app has its shortcuts") { shortcuts.dynamicShortcuts.isNotEmpty() }
            val names = shortcuts.dynamicShortcuts.map { it.shortLabel.toString() }

            onMain { SettingsWindow.open(SettingsTarget(section = "appearance")) }
            app.screen.scrollTo(label("App Icon.Title"))
            app.screen.click(label("App Icon.Title"))
            app.screen.scrollTo(label("Settings.Theme Settings.Base Theme.Dracula"))
            app.screen.click(label("Settings.Theme Settings.Base Theme.Dracula"))
            // Restarting would end the test as well.
            app.screen.click(label("Dismiss"))
            app.screen.waitUntilGone(label("App Icon.Restart"))

            assertEquals("dracula", AppIconPlugin.current(context))
            val launchers = context.packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(context.packageName), 0)
            assertEquals(listOf("org.opentubex.app.launcher.dracula"), launchers.map { it.activityInfo.name })
            // Android tells apps about the change up to ten seconds later, which must not end this one.
            assertEquals(Lifecycle.State.RESUMED, app.onActivity { it.lifecycle.currentState })

            app.restart()
            waitUntil("The shortcuts belong to the new icon") {
                shortcuts.dynamicShortcuts.isNotEmpty() && shortcuts.dynamicShortcuts.all { it.activity?.className == "org.opentubex.app.launcher.dracula" }
            }
            assertEquals(names, shortcuts.dynamicShortcuts.map { it.shortLabel.toString() })
        } finally {
            AppIconPlugin.select(context, original)
        }
    }
}
