package org.opentubex.app

import android.content.Intent
import android.net.Uri
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.shell.tabs.ReadTab
import org.opentubex.app.shell.tabs.SyncedTab
import org.opentubex.app.shell.tabs.TabSession
import org.opentubex.app.shell.tabs.applying
import org.opentubex.app.shell.tabs.createTab
import org.opentubex.app.shell.tabs.syncUrl
import org.opentubex.app.shell.tabs.toSynced

class LocalFilesTest {
    @get:Rule(order = 0) internal val files = TestFiles()
    @get:Rule(order = 1) internal val app = NativeApp()

    private fun addVideo(name: String): Uri = files.add(name, InstrumentationRegistry.getInstrumentation().context.assets.open("demo.webm").use { it.readBytes() })

    @Test fun aChosenFilePlaysAndGoesOnFromTheRecentFilesAfterARestart() {
        files.picked = addVideo("Holiday.webm")
        app.launch()
        app.core { callRaw("shell.openFile") }
        app.screen.click(label("Local Files.Choose Files"))
        app.player.awaitPlaying()
        app.player.awaitPlace(PlayerStage.Place.Inline)
        onMain { WatchSessions.player.seekTo(10.0) }
        waitUntil("The video goes on from there") { WatchSessions.player.position > 10 }

        app.open("/history")
        app.restart()
        assertTrue("The history has no entry of it", app.screen.describe().lineSequence().none { "Holiday" in it })
        app.core { callRaw("shell.openFile") }
        app.screen.click("Holiday")
        app.player.awaitPlaying()
        assertTrue("The file goes on where it was left instead of at ${app.player.position}", app.player.position >= 10)
    }

    @Test fun aFileThatAnotherAppOpensPlays() {
        val file = addVideo("Holiday.webm")
        app.launch(Intent(InstrumentationRegistry.getInstrumentation().targetContext, MainActivity::class.java).setAction(Intent.ACTION_VIEW).setDataAndType(file, "video/webm"))
        app.player.awaitPlaying()
    }

    @Test fun filesOfThisDeviceNeverSync() {
        val current = TabSession(
            listOf(
                createTab("/watch/x", "X", "shared"),
                createTab("/external-media?url=local%3Aabc", "Holiday", "file"),
                createTab("/watch/y?downloadId=7&downloadFilePath=%2Fstorage%2FClip.mp4&playlistId=PL1", "Y", "download"),
            ),
            "file",
        )
        val synced = current.toSynced("phone", 1)
        assertEquals(listOf(SyncedTab("shared", syncUrl("/watch/x"), "X"), SyncedTab("download", syncUrl("/watch/y?playlistId=PL1"), "Y")), synced.tabs)
        assertEquals("shared", synced.activeTabId)
        // The same tabs come back from the server.
        val applied = current.applying(synced, synced.tabs.map { ReadTab(it.id, it.url) })
        assertEquals(current.tabs.toSet(), applied.tabs.toSet())
        assertEquals("file", applied.activeTabId)
    }
}
