package org.opentubex.app

import android.app.NotificationManager
import android.media.MediaDataSource
import android.media.MediaExtractor
import androidx.test.platform.app.InstrumentationRegistry
import java.util.Base64
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** Devices on the network play the video of the page, and the app takes it back. */
class CastingTest {
    @get:Rule(order = 0) internal val device = TestDevice()
    @get:Rule(order = 1) internal val app = NativeApp()
    private val server by lazy { TestServer(app.network) }
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @After fun closeServer() = server.close()

    @Test fun aTelevisionPlaysTheFileOfAPrivateInstanceWithoutItsPassword() = TestTelevision(NAME).use { television ->
        play("dlna")
        castTo(NAME)
        app.player.awaitPaused()
        waitUntil("The television goes on where the app was") { television.actions == listOf("SetAVTransportURI", "Play", "Seek") }
        waitUntil("The television gets the video") { television.received.isNotEmpty() }
        assertArrayEquals(video, television.received.first())
        assertEquals("The instance gets its password", TestInstance.AUTHORIZATION, server.requests.last { it.url == STREAM }.header("authorization"))
        assertEquals("The television does not", emptyList<String>(), television.passwords)

        device.hideApp()
        television.load()
        waitUntil("The television goes on loading while the app is hidden") { television.received.size == 2 }
        device.openApp()

        app.screen.click(label("Video.Player.DLNA.Stop"))
        app.player.awaitPlaying()
        waitUntil("The television stops") { television.actions.last() == "Stop" }
        waitUntil("The app no longer serves the video") { !television.canLoad() }
        waitUntil("The app no longer keeps the device awake") { !DlnaCastService.isRunning() }
    }

    @Test fun aTelevisionPlaysMergedTracksUntilTheNotificationStopsIt() = TestTelevision(NAME).use { television ->
        play("dlna", tracks = true)
        castTo(NAME)
        app.player.awaitPaused()
        waitUntil("The television gets the video") { television.received.isNotEmpty() }
        assertEquals("With sound and in full quality", listOf("video/avc 1080", "audio/mp4a-latm 0"), tracks(television.received.first()))

        val stop = context.getString(R.string.media_stop)
        context.getSystemService(NotificationManager::class.java).activeNotifications
            .firstNotNullOf { shown -> shown.notification.actions?.find { it.title == stop } }.actionIntent.send()
        app.screen.waitUntilGone(label("Video.Player.DLNA.Stop"))
        waitUntil("The television stops") { television.actions.last() == "Stop" }
        assertEquals("Nothing starts it again", 1, television.actions.count { it == "Play" })
        app.player.awaitPaused()
    }

    @Test fun aTelevisionGetsTheWholeFileWhenItsTracksDoNotMerge() = TestTelevision(NAME).use { television ->
        play("dlna", tracks = true, audio = byteArrayOf(0))
        castTo(NAME)
        waitUntil("The television gets the video") { television.received.isNotEmpty() }
        assertArrayEquals(video, television.received.first())
        assertEquals(2, television.actions.count { it == "Play" })
        assertTrue(app.screen.isShown(label("Video.Player.DLNA.Stop")))
    }

    @Test fun aReceiverFollowsTheRemoteControl() = TestReceiver(NAME).use { receiver ->
        play("fcast")
        castTo(NAME)
        app.player.awaitPaused()
        assertEquals(TITLE, receiver.title)

        app.screen.click(label("Video.Player.Controls.Pause"))
        waitUntil("The receiver pauses") { receiver.isPaused }
        app.screen.click(label("Video.Player.Controls.Play"))
        waitUntil("The receiver plays") { !receiver.isPaused }

        openCastMenu()
        app.screen.click(label("Video.Player.Google Cast.Forward"))
        waitUntil("The receiver moves on") { receiver.position >= 10 }
        val position = receiver.position
        app.screen.click(label("Video.Player.Google Cast.Return"), within = { it.bounds.top > app.screen.height / 2 })
        waitUntil("The receiver stops") { receiver.isStopped }
        app.player.awaitPlaying()
        assertTrue("The app goes on at $position, not at ${app.player.position}", app.player.position >= position)
        assertFalse(CastService.isRunning())
    }

    /** @param tracks whether yt-dlp finds a better picture and its sound in files of their own */
    private fun play(protocol: String, tracks: Boolean = false, audio: ByteArray = Base64.getMimeDecoder().decode(TestServer.media("post-live-audio.m4a.b64"))) {
        val instance = TestInstance(app, server)
        instance.addVideo(ID, TITLE)
        val formats = JSONArray()
        if (tracks) {
            server.add("http://media.test/video.mp4", TestServer.media("hls-1080.mp4"), "video/mp4")
            server.add("http://media.test/audio.m4a", audio, "audio/mp4")
            formats.put(JSONObject(mapOf("url" to "http://media.test/video.mp4", "format_id" to "299", "protocol" to "http", "ext" to "mp4", "vcodec" to "avc1.640028", "acodec" to "none", "height" to 1080)))
            formats.put(JSONObject(mapOf("url" to "http://media.test/audio.m4a", "format_id" to "140", "protocol" to "http", "ext" to "m4a", "vcodec" to "none", "acodec" to "mp4a.40.2")))
        }
        // yt-dlp would ask YouTube.
        val info = JSONObject.quote(JSONObject(mapOf("id" to ID, "is_live" to false)).put("formats", formats).toString())
        app.network.plugins["YtDlp.extract"] = "() => ({ stdout: $info, stderr: '' })"
        app.launch()
        instance.use()
        app.set("castProtocols", listOf(protocol))
        app.set("defaultVideoFormat", "legacy")
        // The 30 seconds of the video last longer than all steps on a slow device.
        app.set("defaultPlayback", 0.25)
        app.open("/watch/$ID")
        app.player.awaitPlaying()
    }

    private fun openCastMenu() {
        app.screen.click(label("Video.More Options"), within = { it.bounds.top > app.screen.height / 4 })
        app.screen.click(label("Video.Player.Cast"))
    }

    private fun castTo(device: String) {
        openCastMenu()
        app.screen.click(device)
        app.screen.waitFor(label("Video.Player.Google Cast.Connected", "device" to device), 60_000)
    }

    private fun tracks(bytes: ByteArray): List<String> {
        val extractor = MediaExtractor()
        try {
            extractor.setDataSource(object : MediaDataSource() {
                override fun getSize() = bytes.size.toLong()
                override fun close() {}
                override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
                    val count = minOf(size, bytes.size - position.toInt())
                    if (count <= 0) return -1
                    bytes.copyInto(buffer, offset, position.toInt(), position.toInt() + count)
                    return count
                }
            })
            return List(extractor.trackCount) { extractor.getTrackFormat(it) }.map { "${it.getString("mime")} ${it.getInteger("height", 0)}" }
        } finally {
            extractor.release()
        }
    }

    private companion object {
        /** Emulators that run tests at the same time find the devices of each other. */
        val NAME = "Sample device ${UUID.randomUUID().toString().take(8)}"
        const val ID = "castvideo01"
        const val TITLE = "Sample video"
        const val STREAM = "${TestInstance.URL}/stream/$ID.mp4"
        val video by lazy { TestServer.media("demo.webm") }
    }
}
