package org.opentubex.app

import android.content.ClipboardManager
import android.graphics.BitmapFactory
import android.net.Uri
import android.view.KeyEvent
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.player.WatchSessions

class ScreenshotCopyTest {
    @get:Rule internal val app = NativeApp()

    /** Apps such as a messenger read a pasted picture when they send it, which can be after the next one was copied. */
    @Test
    fun copiedScreenshotStaysAsItWasAfterTheNextOne() {
        val route = app.player.addDownload()
        app.launch()
        app.set("enableScreenshot", true)
        app.set("screenshotMode", "clipboard")
        app.open(route)
        app.player.awaitPlaying()
        // On a slow device, finding the button can take until the end of the video.
        onMain { WatchSessions.player.pause() }
        app.player.awaitPaused()
        val first = copy(previous = null)
        val picture = read(first)
        assertEquals(BitmapFactory.decodeByteArray(picture, 0, picture.size).width, onMain { WatchSessions.player.state.value.video!!.width })
        app.player.seekTo(25.0)
        val second = copy(previous = first)
        assertArrayEquals(picture, read(first))
        assertFalse(picture.contentEquals(read(second)))
    }

    private fun copy(previous: Uri?): Uri {
        app.dismissToasts()
        // The key for it on a hardware keyboard. Its button is in a menu, which would stay open.
        app.screen.pressKey(KeyEvent.KEYCODE_U)
        app.awaitMessage(label("Screenshot Clipboard Success"))
        val clipboard = InstrumentationRegistry.getInstrumentation().targetContext.getSystemService(ClipboardManager::class.java)
        waitUntil("The picture is copied") { clipboard.primaryClip?.getItemAt(0)?.uri.let { it != null && it != previous } }
        return onMain { clipboard.primaryClip!!.getItemAt(0).uri }
    }

    private fun read(picture: Uri) = InstrumentationRegistry.getInstrumentation().targetContext.contentResolver.openInputStream(picture)!!.use { it.readBytes() }
}
