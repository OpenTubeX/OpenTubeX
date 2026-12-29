package org.opentubex.app

import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.shell.SettingsTarget
import org.opentubex.app.shell.SettingsWindow

class SettingsSearchTest {
    @get:Rule internal val app = NativeApp()

    @Test fun settingIsFoundWhileTheKeyboardStillComposesTheWord() {
        app.launch()
        onMain { SettingsWindow.open() }
        app.screen.click(label("Settings.Search Settings"))
        val keyboard = keyboard()

        val roundness = label("Settings.Theme Settings.UI Roundness")
        for (text in listOf(roundness.dropLast(4), roundness)) {
            keyboard.compose(text)
            app.screen.waitFor(roundness)
            app.screen.waitUntilGone(label("Settings.General Settings.General Settings"))
        }
        keyboard.compose("zzzzzz")
        app.screen.waitFor(label("Settings.No Settings Found"))
        keyboard.compose("")
        app.screen.waitFor(label("Settings.General Settings.General Settings"))

        val scale = label("Settings.Theme Settings.UI Scale")
        onMain { keyboard.commitText(scale, 1) }
        app.screen.waitUntilGone(label("Settings.General Settings.General Settings"))
        app.screen.click(scale) { it.isClickable && !it.isEditable }
        // The page of the setting, with the setting in view, and not the search any more.
        app.screen.waitUntilGone(label("Settings.No Settings Found"))
        app.screen.waitFor(label("Settings.Categories.Layout"))
        app.screen.waitFor("The setting on its page") { it.isNamed(scale) && !it.isEditable }
    }

    /** Replaces the word that is being typed. The real keyboard, which has the focus as well, can end it at any time. */
    private fun InputConnection.compose(text: String) = onMain {
        assertTrue(setComposingRegion(0, getTextBeforeCursor(100, 0)!!.length))
        assertTrue(setComposingText(text, 1))
    }

    /** What a keyboard types with, as most of them only mark a word as typed once it is complete. */
    private fun keyboard(): InputConnection {
        var connection: InputConnection? = null
        waitUntil("The search takes text") {
            connection = connection ?: app.onActivity { it.currentFocus?.takeIf { view -> view.onCheckIsTextEditor() }?.onCreateInputConnection(EditorInfo()) }
            connection != null
        }
        return connection!!
    }
}
