package org.opentubex.app

import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.stage.PlayerStage.Place

/** What a tab goes on with: the place in the video, and the next one of a playlist. */
class PlaybackProgressTest {
    @get:Rule(order = 0) internal val device = TestDevice()
    @get:Rule(order = 1) internal val app = NativeApp()

    @Test fun aVideoGoesOnWhereItWasAfterARestart() {
        val route = app.player.addDownload()
        app.launch()
        app.set("defaultPlayback", 0.25)
        app.open(route)
        app.player.awaitPlaying()
        onMain { WatchSessions.player.seekTo(14.0) }
        app.player.awaitProgress()

        // Android may end the app at any time once it is out of sight.
        device.turnScreenOff()
        waitUntil("The app saves the place", isOnMain = false) {
            app.library.saved("history").any { it["videoId"]?.jsonPrimitive?.content == "localvideo1" && it.getValue("watchProgress").jsonPrimitive.double >= 14 }
        }
        device.turnScreenOn()
        app.restart()
        app.open(route)
        app.player.awaitPlaying()
        assertTrue("The video starts at ${app.player.position}", app.player.position in 14.0..25.0)
    }

    @Test fun aPlaylistGoesOnWithItsNextVideoOnAndOffTheScreen() {
        for (number in 1..3) app.player.addDownload("localvideo$number", "Local video $number")
        app.launch()
        // The app shows the video first that was added last.
        app.library.addPlaylist("Sample playlist", List(3) { TestLibrary.Video("localvideo${3 - it}", "Local video ${3 - it}", seconds = 30) })
        app.open(app.library.playlistRoute("Sample playlist", "localvideo1"))
        app.player.awaitPlaying("localvideo1")

        fun end() = onMain { WatchSessions.player.seekTo(29.0) }
        end()
        app.screen.waitFor(label("Video.Player.Play now"))
        app.player.awaitPlaying("localvideo2")
        assertTrue("The tab stays in the playlist: ${app.route}", app.route.startsWith("/watch/localvideo2") && "playlistItemId=item-localvideo2" in app.route)
        assertEquals(Place.Inline, app.player.place)

        device.turnScreenOff()
        end()
        app.player.awaitPlaying("localvideo3")
        app.player.awaitNotification("Local video 3")
        assertTrue("The screen stays off", device.isScreenOff)
        device.turnScreenOn()
        assertTrue("The tab stays in the playlist: ${app.route}", app.route.startsWith("/watch/localvideo3") && "playlistItemId=item-localvideo3" in app.route)
        assertEquals(Place.Inline, app.player.place)
    }
}
