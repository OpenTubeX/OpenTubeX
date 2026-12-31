package org.opentubex.app

import android.net.Uri
import android.provider.DocumentsContract
import androidx.documentfile.provider.DocumentFile
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class DownloadsTest {
    @get:Rule(order = 0) internal val device = TestDevice()
    @get:Rule(order = 1) internal val app = NativeApp()
    private val server by lazy { TestServer(app.network) }
    private val video = TestServer.media("demo.webm")
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val folder = DocumentsContract.buildTreeDocumentUri("${InstrumentationRegistry.getInstrumentation().context.packageName}.documents", "root")

    @After fun closeServer() = server.close()

    @Test fun aDownloadPausesGoesOnPlaysOfflineAndTakesItsFileAlong() {
        launch()
        server.hold(100_000)
        val url = download("sample")
        app.screen.waitFor(label("Downloads.Pause Download"))
        waitUntil("A part of the file arrives", DOWNLOAD_MS) { record(url).optDouble("percent") > 0 }
        app.screen.click(label("Downloads.Pause Download"))
        app.screen.waitFor(label("Downloads.Paused"))
        waitUntil("yt-dlp ends") { record(url).getString("status") == "paused" }

        val before = server.requests.size
        server.release()
        app.screen.click(label("Downloads.Resume Download"))
        app.screen.waitFor(label("Downloads.Play Download"), DOWNLOAD_MS)
        assertTrue("The download goes on where it stopped", server.requests.drop(before).any { it.header("range")?.startsWith("bytes=0-") == false })
        assertEquals("The file arrives as it is", listOf(video.size.toLong()), files())

        app.set("defaultPlayback", 0.25)
        app.network.goOffline()
        app.screen.click(label("Downloads.Play Download"))
        app.player.awaitPlaying()
        app.screen.back()

        openDownloads()
        app.screen.click(label("Video.More Options"), within = { row -> row.contains(url) })
        app.screen.click(label("Downloads.Remove File"))
        app.screen.waitFor(label("Downloads.Remove File Confirmation"))
        app.screen.click(label("Downloads.Remove File"))
        app.screen.waitFor(label("Downloads.No Downloads"))
        assertEquals("The file is gone", emptyList<Long>(), files())
    }

    @Test fun downloadsFinishWhileTheAppIsHiddenOrClosed() {
        launch()
        server.hold(100_000)
        val hidden = download("hidden")
        waitUntil("A part of the file arrives", DOWNLOAD_MS) { record(hidden).optDouble("percent") > 0 }
        device.hideApp()
        server.release()
        waitUntil("The download ends", DOWNLOAD_MS) { record(hidden).getString("status") == "completed" }
        device.openApp()
        app.screen.waitFor(label("Downloads.Play Download"))

        server.hold(100_000)
        val closed = download("closed")
        waitUntil("A part of the file arrives", DOWNLOAD_MS) { record(closed).optDouble("percent") > 0 }
        app.close()
        server.release()
        waitUntil("The download ends", DOWNLOAD_MS) { record(closed).getString("status") == "completed" }
        app.launch()
        openDownloads()
        app.screen.click(label("Downloads.Play Download"), within = { row -> row.contains(closed) && !row.contains(hidden) })
        app.player.awaitPlaying()
        assertEquals(List(2) { video.size.toLong() }, files())
    }

    private fun launch() {
        YtDlpDownloadsTest.grant(context, folder)
        app.launch()
        app.set("ytDlpDownloadFolderPath", folder.toString())
        openDownloads()
    }

    private fun openDownloads() {
        app.screen.click(label("Settings.Quick Settings.Quick Settings"))
        app.screen.click(label("Settings.Download Settings.Download Settings"))
        app.screen.waitFor(label("Downloads.Add Download"))
    }

    /** Pastes the address of a video like a user. Returns it, as the download has no other title. */
    private fun download(name: String): String {
        val url = "http://media.test/$name.webm"
        server.add(url, video, "video/webm")
        app.screen.click(label("Downloads.Add Download"))
        app.screen.fill(label("Form Inputs.Video URL"), url)
        app.screen.click(label("Video.Next"))
        app.screen.click(label("Downloads.Download"))
        app.screen.click(label("Close"))
        return url
    }

    private fun Screen.Element.contains(name: String) = this@DownloadsTest.app.screen.elements().any { it.isNamed(name) && bounds.contains(it.bounds) }

    private fun record(url: String): JSONObject {
        val list = YtDlpDownloads.get(context).list()
        return List(list.length(), list::getJSONObject).single { it.getString("title") == url }
    }

    /** The sizes of what lies in the folder for downloads. */
    private fun files() = DocumentFile.fromTreeUri(context, folder)!!.listFiles().map(DocumentFile::length)

    private companion object {
        /** The first download also unpacks yt-dlp. */
        const val DOWNLOAD_MS = 180_000L
    }
}
