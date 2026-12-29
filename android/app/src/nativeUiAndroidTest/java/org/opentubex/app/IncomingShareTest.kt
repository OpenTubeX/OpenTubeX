package org.opentubex.app

import android.content.Intent
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.core.Core

class IncomingShareTest {
    @get:Rule internal val app = NativeApp()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test fun linkSharedWithTheClosedAppOpensWithItsTimeAndPlaylist() {
        app.launch()
        app.close()
        app.launch(share("A shared video\n$LINK"))
        app.screen.waitFor(LINK)
        app.screen.click(label("Share.Open in Player"))
        waitUntil("The video opens") { app.route.startsWith("/watch/abcdefghijk") }
        val route = app.route
        for (part in listOf("timestamp=42", "playlistId=PL-share-test")) assertEquals("$part in $route", true, part in route)
        // A link that was dealt with must not open again with the app.
        app.open("/history")
        app.restart()
        assertEquals("/history", onMain { app.route })
        app.screen.waitUntilGone(LINK)
    }

    @Test fun linkSharedWithTheOpenAppIsQueuedOrListedAndOtherTextIsRefused() {
        app.network.answer("/youtubei/v1/player", """
            { "videoDetails": { "videoId": "abcdefghijk", "title": "Shared video", "author": "Sample channel", "channelId": "UC0000000000000000000000", "lengthSeconds": "120" } }
        """)
        app.launch()
        app.library.addPlaylist("Sample list", app.library.videos(1))

        context.startActivity(share(LINK))
        app.screen.click(label("Video.Add to Queue"))
        app.screen.waitUntilGone(LINK)
        assertEquals(listOf("Shared video"), queue())

        context.startActivity(share(LINK))
        app.screen.click(label("User Playlists.Add to Playlist"))
        app.screen.click("Sample list")
        app.screen.click(label("User Playlists.AddVideoPrompt.Save"))
        waitUntil("The playlist has the video", isOnMain = false) { app.library.videosOf("Sample list").any { it["videoId"] == JsonPrimitive("abcdefghijk") } }
        app.screen.waitUntilGone(LINK)

        // Without an answer the question stays open for another try, and Back still ends it.
        app.network.answer("/youtubei/v1/player", "{}", status = 500)
        context.startActivity(share(LINK))
        app.screen.click(label("Video.Add to Queue"))
        app.screen.waitFor(label("Share.Video Information Failed"), timeoutMs = 90_000)
        app.screen.back()
        app.screen.waitUntilGone(LINK)
        assertEquals(listOf("Shared video"), queue())

        // Text without a link also ends the question about an earlier one.
        context.startActivity(share(LINK))
        app.screen.waitFor(LINK)
        context.startActivity(share("https://youtu.be/invalid"))
        app.screen.waitFor(label("Share.No YouTube Link"))
        app.screen.waitUntilGone(LINK)
    }

    private fun queue() = app.script("JSON.parse(localStorage.getItem('opentubex-watch-queue') ?? '[]').map(({ title }) => title)")
        ?.let { Core.json.decodeFromString<List<String>>(it.toString()) }

    private fun share(text: String) = Intent(context, MainActivity::class.java)
        .setAction(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    private companion object {
        const val LINK = "https://youtu.be/abcdefghijk?t=42&list=PL-share-test"
    }
}
