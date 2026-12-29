package org.opentubex.app

import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.player.engine.PlayerState.Phase
import org.opentubex.app.player.stage.PlayerStage.Place
import org.opentubex.app.shell.tabs.TabStore

/** The video goes on without the app on screen, or stops there, as the viewer wants it. */
class BackgroundPlaybackTest {
    @get:Rule(order = 0) internal val device = TestDevice()
    @get:Rule(order = 1) internal val app = NativeApp()

    /** Holds back what the page of a video waits for before it plays a download. */
    private val metadata = CountDownLatch(1)

    @After fun answerAll() = metadata.countDown()

    private fun holdMetadata() {
        // Without them, it is unknown whether the video is family friendly, so nothing plays until the request has failed.
        app.set("showFamilyFriendlyOnly", true)
        app.network.answer { if ("//www.youtube.com/" in it.url) metadata.await(); null }
    }

    private fun awaitMetadataRequest() = waitUntil("The page asks for its video") { app.network.requests.any { "//www.youtube.com/" in it.url } }

    @Test fun theQueueOfTheMiniPlayerPlaysOnWhileTheScreenIsOff() {
        val route = app.player.addDownload()
        app.player.addDownload("localmusic1", "First queued song", "demo-audio.mp3", seconds = 4)
        app.player.addDownload("localmusic2", "Second queued song", "demo-audio.mp3", seconds = 4)
        app.launch()
        app.set("autoplayVideos", false)
        app.library.addHistory(listOf(TestLibrary.Video("localmusic1", "First queued song", seconds = 4), TestLibrary.Video("localmusic2", "Second queued song", seconds = 4))) { 0 }
        app.open("/history")
        for (title in listOf("First queued song", "Second queued song")) {
            app.screen.longClick(title)
            app.screen.click(label("Video.Add to Queue"))
            app.dismissToasts()
        }
        app.open(route)
        waitUntil("The video waits") { app.player.state.phase == Phase.READY }
        assertFalse("It does not start by itself", app.player.state.isPlaybackIntended)
        app.player.click(label("Video.Player.Controls.Play"))
        app.player.awaitPlaying()
        app.screen.back()
        app.player.awaitPlace(Place.Mini)
        val played = CopyOnWriteArrayList<String>()
        // A busy device can take longer than a song until the test looks again.
        val record = CoroutineScope(Dispatchers.Main.immediate).launch {
            WatchSessions.player.state.filter { it.isPlaying }.mapNotNull { it.videoId }.distinctUntilChanged().toList(played)
        }

        // The rest of the video takes longer than Android lets an app that has just left the screen start services.
        device.turnScreenOff()
        waitUntil("The queue ends", timeoutMs = 90_000) { app.player.state.let { it.videoId == "localmusic2" && it.phase == Phase.ENDED } }
        app.player.awaitNotification("Second queued song")
        assertTrue("The screen stays off", device.isScreenOff)
        device.turnScreenOn()
        assertEquals("The page stays", "/history", app.route)
        assertEquals("Nothing plays again", "localmusic2", app.player.state.videoId)
        record.cancel()
        assertEquals("What played", listOf("localvideo1", "localmusic1", "localmusic2"), played)
    }

    @Test fun aVideoThatStillLoadsStartsWhileTheScreenIsOff() {
        val route = app.player.addDownload()
        app.launch()
        holdMetadata()
        app.open(route)
        awaitMetadataRequest()
        device.turnScreenOff()
        metadata.countDown()
        app.player.awaitPlaying("localvideo1")
        app.player.awaitNotification("Local test video")
        assertTrue("The screen stays off", device.isScreenOff)
    }

    /** On a slow device, a video can load before its page shows. */
    @Test fun aVideoThatStartsByItselfTakesThePlayerFromTheOneOfAnotherTab() {
        val route = app.player.addDownload()
        val other = app.player.addDownload("localvideo2", "Another local video")
        app.launch()
        app.set("defaultPlayback", 0.25)
        app.open(route)
        app.player.awaitPlaying()
        holdMetadata()
        app.network.requests.clear()
        val tab = onMain { TabStore.create(other)!! }
        awaitMetadataRequest()
        waitUntil("The page shows") { tab in PlayerStage.slots }
        onMain { WatchSessions.setPresented(tab, false) }
        metadata.countDown()
        waitUntil("The video loads") { WatchSessions.handle(tab)!!.isWaiting }
        assertEquals("The video of the other tab goes on", "localvideo1", app.player.state.videoId)
        assertTrue(app.player.state.isPlaybackIntended)
        onMain { WatchSessions.setPresented(tab, true) }
        app.player.awaitPlaying("localvideo2")
    }

    @Test fun nothingPlaysInTheBackgroundIfTheViewerDoesNotWantIt() {
        val route = app.player.addDownload()
        val other = app.player.addDownload("localvideo2", "Another local video")
        app.launch()
        app.set("continuePlaybackWhenScreenIsLocked", false)
        app.set("mobileAutoPictureInPicture", false)
        app.set("defaultPlayback", 0.25)
        app.open(route)
        app.player.awaitPlaying()
        device.goHome()
        app.player.awaitPaused()
        val position = app.player.position
        device.openApp()
        app.player.awaitPaused()
        assertEquals("The video waits where it was", position, app.player.position, 0.1)

        holdMetadata()
        app.network.requests.clear()
        app.open(other)
        awaitMetadataRequest()
        device.hideApp()
        metadata.countDown()
        waitUntil("The next video loads") { app.player.state.let { it.videoId == "localvideo2" && it.phase == Phase.READY } }
        assertFalse("It does not start", app.player.state.isPlaybackIntended)
        assertEquals(0.0, app.player.position, 0.0)
    }

    @Test fun theNotificationControlsTheVideoAndGoesWithTheApp() {
        val route = app.player.addDownload()
        app.launch()
        app.open(route)
        app.player.awaitPlaying()
        app.player.awaitNotification("Local test video")
        device.goHome()
        app.player.remote.pause()
        app.player.awaitPaused()
        app.player.remote.play()
        app.player.awaitPlaying()

        // The end of a video and what follows it reach the service right after each other.
        app.player.remote.seekTo(29_500)
        waitUntil("The video ends") { app.player.state.phase == Phase.ENDED }
        app.player.remote.play()
        app.player.awaitPlaying()
        assertTrue("The video starts over", app.player.position < 20)
        app.player.awaitNotification("Local test video")

        app.close()
        waitUntil("The notification goes") { app.player.notification == null }
        assertNull("No video is left", app.player.state.videoId)
    }

    @Test fun closingTheAppStopsAVideoThatStillLoads() {
        val route = app.player.addDownload()
        app.launch()
        holdMetadata()
        app.open(route)
        awaitMetadataRequest()
        app.close()
        metadata.countDown()
        waitUntil("The notification goes") { app.player.notification == null }
        assertNull("No video is left", app.player.state.videoId)
        assertFalse(app.player.state.isPlaybackIntended)
    }
}
