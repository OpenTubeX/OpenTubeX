package org.opentubex.app

import androidx.activity.BackEventCompat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.settings.SettingsPlace
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.tabs.TabStore

/** Back as a gesture, which Android tells the app about while the finger moves. */
class BackGestureTest {
    @get:Rule internal val app = NativeApp()

    private fun start(edge: Int = BackEventCompat.EDGE_LEFT) {
        app.onActivity { it.onBackPressedDispatcher.dispatchOnBackStarted(BackEventCompat(if (edge == BackEventCompat.EDGE_LEFT) 0f else app.screen.width.toFloat(), 900f, 0f, edge)) }
        progress(0f, edge)
    }

    private fun progress(part: Float, edge: Int = BackEventCompat.EDGE_LEFT) = app.onActivity {
        it.onBackPressedDispatcher.dispatchOnBackProgressed(BackEventCompat(app.screen.width * if (edge == BackEventCompat.EDGE_LEFT) part else 1 - part, 900f, part, edge))
    }

    private fun cancel() = app.onActivity { it.onBackPressedDispatcher.dispatchOnBackCancelled() }
    private fun commit() = app.onActivity { it.onBackPressedDispatcher.onBackPressed() }

    @Test fun aPageFollowsTheFingerAndGoesOrStays() {
        app.launch()
        app.library.addHistory(app.library.videos(40))
        app.open("/history")
        val place = app.screen.scrollTo("Sample video 25").bounds
        app.open("/userplaylists")
        app.screen.waitUntilGone("Sample video 25")
        val control = label("User Playlists.Repair Playlists")
        val before = app.screen.waitForRest(control).bounds

        start()
        progress(0.3f)
        app.screen.waitFor("The page aside") { it.isNamed(control) && it.bounds.left > before.left }
        cancel()
        app.screen.waitForRest(control, before)
        assertEquals("The page after a gesture that ended early", "/userplaylists", app.route)

        start(BackEventCompat.EDGE_RIGHT)
        progress(0.3f, BackEventCompat.EDGE_RIGHT)
        commit()
        waitUntil("The page before shows") { TabStore.active!!.entry.route == "/history" }
        app.screen.waitForRest("Sample video 25", place)

        // Another Back while the page of the first one still leaves.
        app.open("/userplaylists")
        app.open("/channels")
        repeat(2) { commit() }
        waitUntil("Both count") { TabStore.active!!.entry.route == "/history" }
        app.screen.waitForRest("Sample video 25", place)
    }

    @Test fun theSettingsGoBackBeforeThePage() {
        app.launch()
        app.open("/history")
        app.screen.click(label("Settings.Settings"))
        val appearance = label("Settings.Categories.Appearance")
        app.screen.click(appearance)
        val row = label("Settings.Categories.Layout")
        val before = app.screen.waitForRest(row).bounds

        start()
        progress(0.6f)
        app.screen.waitFor("The menu below") { it.isNamed(label("Settings.Categories.Focus")) }
        cancel()
        app.screen.waitForRest(row, before)
        app.screen.waitUntilGone(label("Settings.Categories.Focus"))

        // Something opens while the page slides back.
        start()
        progress(0.6f)
        app.onActivity {
            it.onBackPressedDispatcher.dispatchOnBackCancelled()
            SettingsPlace.current.openTab("layout")
        }
        app.screen.waitForRest(label("Settings.General Settings.Mobile Layout.Mobile Layout"))

        start()
        progress(0.6f)
        commit()
        app.screen.waitUntilGone(row)
        val menu = app.screen.waitForRest(appearance).bounds
        start()
        progress(0.6f)
        cancel()
        app.screen.waitForRest(appearance, menu)
        commit()
        waitUntil("The window closes") { !SettingsWindow.isOpen }
        assertEquals("The page below", "/history", app.route)
        app.screen.waitUntilGone(appearance)
    }

    @Test fun theFirstPageAsksBeforeItEndsTheApp() {
        app.launch()
        app.screen.back()
        app.screen.waitFor(label("Close Confirmation.Title"))
        app.screen.back()
        app.screen.waitUntilGone(label("Close Confirmation.Title"))

        app.set("confirmCloseApp", false)
        // Android shows what is behind the app only while the app has no use for Back.
        waitUntil("Android gets Back") { !(CoreHostActivity.shown as MainActivity).onBackPressedDispatcher.hasEnabledCallbacks() }
        app.open("/history")
        waitUntil("The app takes Back again") { (CoreHostActivity.shown as MainActivity).onBackPressedDispatcher.hasEnabledCallbacks() }
        assertFalse(onMain { SettingsWindow.isOpen })
    }
}
