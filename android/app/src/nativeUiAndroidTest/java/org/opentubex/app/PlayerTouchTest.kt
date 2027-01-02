package org.opentubex.app

import android.graphics.Point
import android.os.SystemClock
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.engine.PlayerState.Phase
import org.opentubex.app.player.stage.PlayerStage.Place

class PlayerTouchTest {
    @get:Rule internal val app = NativeApp()

    private val server by lazy { TestServer(app.network) }

    @After fun closeServer() = server.close()

    private val controls get() = WatchSessions.current!!.model.controls
    private val camera get() = WatchSessions.current!!.model.vrCamera
    private val seeking get() = WatchSessions.current!!.model.seeking

    /** A place in the player, from 0 to 1 in both directions. */
    private fun place(x: Float, y: Float) = app.player.bounds.let { Point(it.left + (it.width() * x).toInt(), it.top + (it.height() * y).toInt()) }

    private fun awaitControls(areShown: Boolean) = waitUntil("The controls ${if (areShown) "show" else "hide"}") { controls.isShown == areShown }

    /** Two taps right after each other pause instead. */
    private fun tapAlone(at: Point) {
        val last = lastTapMs
        waitUntil("The last tap is over") { SystemClock.uptimeMillis() - last > DOUBLE_TAP_MS }
        app.screen.tap(at)
        lastTapMs = SystemClock.uptimeMillis()
    }

    private var lastTapMs = 0L

    @Test fun tapsShowTheControlsOfMusicWithoutPausingIt() {
        val route = app.player.addDownload("localmusic1", "Local test song", "demo-audio.mp3", seconds = 4)
        app.launch()
        app.set("playingInterfaceHideDelay", 60)
        app.set("fullscreenLandscapeRotation", "never")
        app.set("autoplayVideos", false)
        app.open(route)
        waitUntil("The song waits") { app.player.state.phase == Phase.READY }
        onMain {
            // It only lasts four seconds.
            WatchSessions.player.setLooping(true)
            WatchSessions.player.play()
        }
        waitUntil("The song plays") { app.player.state.isPlaying }

        for (place in listOf(Place.Inline, Place.Fullscreen)) {
            if (place == Place.Fullscreen) app.player.click(label("Settings.Interface Customizer.Fullscreen"))
            app.player.awaitPlace(place)
            onMain { controls.show() }
            for (shows in listOf(false, true)) {
                tapAlone(place(0.5f, 0.2f))
                awaitControls(shows)
                assertTrue("The song goes on", app.player.state.isPlaybackIntended)
            }
            tapAlone(place(0.5f, 0.5f))
            app.player.awaitPaused()
            tapAlone(place(0.5f, 0.5f))
            waitUntil("The button plays the song again") { app.player.state.isPlaying }
        }
    }

    @Test fun aHeldFingerSpeedsUpUntilItLeaves() {
        val route = app.player.addDownload()
        app.launch()
        app.set("defaultPlayback", 0.25)
        app.set("playingInterfaceHideDelay", 60)
        app.open(route)
        app.player.awaitPlaying()

        for (place in listOf(Place.Inline, Place.Fullscreen)) {
            if (place == Place.Fullscreen) app.player.click(label("Settings.Interface Customizer.Fullscreen"))
            app.player.awaitPlace(place)
            onMain { controls.hide() }
            // Where the play button is while the controls show.
            app.screen.hold(place(0.5f, 0.5f)) { waitUntil("The video plays faster") { app.player.state.speed == 0.5f } }
            waitUntil("The video plays at its speed again") { app.player.state.speed == 0.25f }
            assertFalse("The controls stay away", onMain { controls.isShown })
            app.player.awaitProgress(seconds = 0.2)
        }
    }

    @Test fun theControlsStayUnderAFinger() {
        val route = app.player.addDownload()
        app.launch()
        app.set("defaultPlayback", 0.25)
        app.set("playingInterfaceHideDelay", HIDE_DELAY_SECONDS)
        app.set("useQuickPlaybackSpeedBar", true)
        app.set("fullscreenLandscapeRotation", "never")
        app.open(route)
        app.player.awaitPlaying()
        // Lifting the finger from a speed picks it, and the video would soon end.
        onMain { WatchSessions.player.setLooping(true) }
        app.player.click(label("Settings.Interface Customizer.Fullscreen"))
        app.player.awaitPlace(Place.Fullscreen)

        val speed = label("Video.Player.Normal")
        for (scrolls in listOf(true, false)) {
            app.player.withControls {
                val at = app.screen.waitFor(speed).center
                app.screen.hold(at) {
                    onMain { controls.isHeld = false }
                    if (scrolls) moveTo(Point(at.x - 60.dp, at.y))
                    SystemClock.sleep(HIDE_DELAY_SECONDS * 2500L)
                    assertTrue("The controls stay under the finger", onMain { controls.isShown })
                }
            }
            awaitControls(false)
            // Touches go through the controls while they fade out.
            app.screen.waitUntilGone(speed)
        }

        onMain { controls.show() }
        app.screen.hold(place(0.5f, 0.3f)) {
            waitUntil("The video plays faster") { seeking.isHoldingSpeed }
            awaitControls(false)
        }
    }

    @Test fun swipesSeekInFullscreenOnly() {
        val route = app.player.addDownload()
        app.launch()
        app.set("enableMobileFullscreenSeek", true)
        app.set("fullscreenLandscapeRotation", "never")
        // A swipe that is not steep must not do this as well.
        app.set("mobileLeftSwipeAction", "speed")
        app.set("mobileRightSwipeAction", "speed")
        app.open(route)
        app.player.awaitPlaying()
        onMain { WatchSessions.player.pause() }
        app.player.awaitPaused()

        fun swipe(from: Float, to: Float, whileHeld: InjectedFinger.() -> Unit = {}) = app.screen.hold(place(from, 0.4f)) {
            moveTo(place(to, 0.4f))
            whileHeld()
        }

        app.player.seekTo(15.0)
        // Over the page, it is no gesture of the video.
        swipe(0.25f, 0.45f) { assertEquals(null, onMain { seeking.target }) }
        assertEquals(15.0, app.player.position, 0.0)

        app.player.click(label("Settings.Interface Customizer.Fullscreen"))
        app.player.awaitPlace(Place.Fullscreen)
        swipe(0.25f, 0.45f) {
            waitUntil("The swipe shows where it goes") { seeking.target == 21.0 }
            assertEquals("Only the end of the swipe seeks", 15.0, app.player.position, 0.0)
        }
        waitUntil("The video goes there") { app.player.position == 21.0 }
        assertFalse("It stays paused", app.player.state.isPlaybackIntended)
        assertEquals("The speed stays", 1f, app.player.state.speed)

        app.player.seekTo(15.0)
        swipe(0.75f, 0.55f) {
            waitUntil("The swipe shows where it goes") { seeking.target == 9.0 }
            join(place(0.3f, 0.6f))
            waitUntil("A second finger ends the swipe") { seeking.target == null }
        }
        assertEquals("The video stays where it was", 15.0, app.player.position, 0.0)

        app.player.seekTo(29.0)
        swipe(0.25f, 0.45f)
        waitUntil("The video goes to its last picture") { app.player.position > 29.5 && !app.player.state.isBuffering }
        assertEquals("It does not end", Phase.READY, app.player.state.phase)
    }

    /** The page must not scroll below the finger, which only looks around, and taps work as in any other video. */
    @Test fun aFingerLooksAroundInAPanorama() {
        val instance = TestInstance(app, server)
        instance.addVideo("panorama001", "Test panorama", projection = "EQUIRECTANGULAR", related = 10)
        app.network.plugins["YtDlp.extract"] = "() => ({ stdout: '{}', stderr: '' })"
        app.launch()
        instance.use()
        app.set("defaultVideoFormat", "legacy")
        app.set("defaultPlayback", 0.25)
        app.set("playingInterfaceHideDelay", 60)
        app.set("fullscreenLandscapeRotation", "never")
        app.open("/watch/panorama001")
        app.player.awaitPlaying()
        // A slow device needs longer than the video lasts, and its end screen would cover the panorama.
        onMain { WatchSessions.player.setLooping(true) }

        for (place in listOf(Place.Inline, Place.Fullscreen, Place.Inline)) {
            if (place != app.player.place) app.player.click(label("Settings.Interface Customizer.Fullscreen"))
            app.player.awaitPlace(place)
            onMain { controls.hide() }
            for (shows in listOf(true, false, true)) {
                tapAlone(place(0.5f, 0.2f))
                awaitControls(shows)
            }
            val before = app.player.bounds
            onMain { camera.reset() }
            app.screen.hold(place(0.3f, 0.5f)) { moveTo(place(0.4f, 0.1f)) }
            assertEquals("The page stays where it is", before, app.player.bounds)
            waitUntil("The view follows the finger to the left and down") { camera.view.yaw < -5 && camera.view.pitch < -5 }
            assertTrue("The controls stay", onMain { controls.isShown })
        }
        app.screen.hold(place(0.3f, 0.5f)) {
            join(place(0.6f, 0.5f))
            moveTo(place(0.1f, 0.5f))
        }
        waitUntil("Two fingers zoom in") { camera.view.fieldOfView < 70 }
        assertEquals("The page stays where it is", Place.Inline, app.player.place)
    }

    private companion object {
        /** Longer than the time for a double tap. */
        const val DOUBLE_TAP_MS = 500L
        const val HIDE_DELAY_SECONDS = 1
    }
}
