package org.opentubex.app

import android.content.Intent
import android.net.Uri
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.shell.tabs.ReadTab
import org.opentubex.app.shell.tabs.SyncedSession
import org.opentubex.app.shell.tabs.SyncedTab
import org.opentubex.app.shell.tabs.TabSession
import org.opentubex.app.shell.tabs.applying
import org.opentubex.app.shell.tabs.createTab
import org.opentubex.app.shell.tabs.newIdsFor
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
        val readTabs = synced.tabs.map { ReadTab(it.id, it.url) }
        val applied = current.applying(synced, readTabs)
        assertEquals(current.tabs.toSet(), applied.tabs.toSet())
        assertEquals("file", applied.activeTabId)

        // Another device still has the page that the tab showed before the file, now in another session.
        val other = SyncedSession("other", 2, "file", listOf(SyncedTab("file", syncUrl("/watch/z"), "Z")))
        val moved = current.applying(other, readTabs, current.newIdsFor(other))
        assertEquals(current.tab("file"), moved.tab("file"))
        assertEquals("file", moved.activeTabId)
        assertEquals(listOf("/watch/z"), moved.tabs.filter { it.id != "file" }.map { it.entry.route })
    }

    @Test fun downloadsAndLocalFilesKeepTheAccessThatTheOtherNeeds() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val file = addVideo("Holiday.webm")
        YtDlpDownloadsTest.grant(context, file)
        fun isKept() = context.contentResolver.persistedUriPermissions.any { it.uri == file }
        val local = LocalFiles.get(context)
        val id = local.add(file).getString("id")
        local.remember(listOf(id), emptyList())
        val downloads = YtDlpDownloads.get(context)
        val download = downloads.addLocalTwitchVod(file, "webm", 5, file, JSONObject().put("videoId", "2000000001").put("title", "Holiday"))
        downloads.clear(JSONArray().put(download))
        assertTrue("The recent file still opens after a restart", isKept())

        val again = downloads.addLocalTwitchVod(file, "webm", 5, file, JSONObject().put("videoId", "2000000001").put("title", "Holiday"))
        local.keepOnly(emptyList())
        assertTrue("The download still plays after a restart", isKept())
        downloads.clear(JSONArray().put(again))
        assertFalse(isKept())
    }
}
