package org.opentubex.app

import android.content.pm.ActivityInfo
import android.graphics.Point
import android.graphics.Rect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.player.stage.PlayerStage.Place

class FullscreenTest {
    @get:Rule(order = 0) internal val device = TestDevice()
    @get:Rule(order = 1) internal val app = NativeApp()

    private val fullscreenButton get() = label("Settings.Interface Customizer.Fullscreen")

    /** Opens a video that lasts longer than all steps on a slow device. */
    private fun play(route: String, settings: NativeApp.() -> Unit = {}) {
        app.launch()
        app.set("defaultPlayback", 0.25)
        app.settings()
        app.open(route)
        app.player.awaitPlaying()
    }

    private fun swipeVideo(isUp: Boolean) {
        val video = app.player.bounds
        val (from, to) = if (isUp) 0.8f to 0.2f else 0.2f to 0.8f
        app.screen.swipe(Point(video.centerX(), video.top + (video.height() * from).toInt()), Point(video.centerX(), video.top + (video.height() * to).toInt()))
    }

    private fun awaitDocks(what: String, vararg panels: String) = waitUntil(what) { PlayerStage.docks.open.toList() == panels.toList() }

    @Test fun turningTheDisplayOpensAndClosesFullscreen() {
        val route = app.player.addDownload()
        app.launch()
        device.turn(isLandscape = false)
        app.set("defaultPlayback", 0.25)
        app.open(route)
        app.player.awaitPlaying()
        assertEquals(Place.Inline, app.player.place)

        device.turn(isLandscape = true)
        app.player.awaitPlace(Place.Fullscreen)
        app.player.awaitProgress()
        assertNotEquals("The viewer can still turn the display back", ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, onMain { device.activity.requestedOrientation })

        device.turn(isLandscape = false)
        app.player.awaitPlace(Place.Inline)
        app.player.awaitProgress()
    }

    @Test fun aSwipeStaysUprightUntilTheButtonTurnsTheDisplay() {
        val route = app.player.addDownload()
        val next = app.player.addDownload("localvideo2", "Another local video")
        play(route) { set("fullscreenLandscapeRotation", "button") }

        // Also from a button, which sees the finger first.
        app.player.withControls {
            val button = app.screen.waitFor(label("Video.Player.Controls.Pause")).center
            app.screen.swipe(button, Point(button.x, app.player.bounds.top))
        }
        app.player.awaitPlace(Place.Fullscreen)
        app.player.awaitProgress()
        assertTrue("A swipe leaves the display as it is", !device.isDisplayWide)
        swipeVideo(isUp = false)
        app.player.awaitPlace(Place.Inline)

        swipeVideo(isUp = true)
        app.player.awaitPlace(Place.Fullscreen)
        app.open(next)
        app.player.awaitPlaying("localvideo2")
        assertEquals("The next video goes on in fullscreen", Place.Fullscreen, app.player.place)
        assertTrue("The next video leaves the display as it is", !device.isDisplayWide)

        app.player.click(label("Video.Player.Rotate to Landscape"))
        device.awaitDisplay(isLandscape = true)
        assertEquals("The button turns the display first", Place.Fullscreen, app.player.place)
        app.player.click(fullscreenButton)
        app.player.awaitPlace(Place.Inline)
        device.awaitDisplay(isLandscape = false)

        app.player.click(fullscreenButton)
        device.awaitDisplay(isLandscape = true)
        app.player.awaitPlace(Place.Fullscreen)
        app.player.awaitProgress()
    }

    @Test fun theStatusBarComesAndGoesWithTheControls() {
        play(app.player.addDownload())
        app.player.click(fullscreenButton)
        app.player.awaitPlace(Place.Fullscreen)
        waitUntil("The status bar hides with the controls") { !device.isStatusBarShown }

        device.openNotifications()
        device.closeNotifications()
        waitUntil("The status bar hides again behind the notifications") { !device.isStatusBarShown }
        assertEquals(Place.Fullscreen, app.player.place)

        val video = app.player.bounds
        app.screen.tap(Point(video.centerX(), video.top + video.height() / 4))
        waitUntil("The status bar shows with the controls") { device.isStatusBarShown }
        app.screen.back()
        app.player.awaitPlace(Place.Inline)
        waitUntil("The status bar stays on the page") { device.isStatusBarShown }
        app.player.awaitProgress()
    }

    @Test fun panelsCloseBeforeFullscreenDoes() {
        app.player.addDownload()
        app.launch()
        app.set("defaultPlayback", 0.25)
        app.set("fullscreenLandscapeRotation", "never")
        val videos = app.library.videos(40)
        app.library.addPlaylist("Sample playlist", videos + TestLibrary.Video("localvideo1", "Local test video"))
        app.open(app.library.playlistRoute("Sample playlist", "localvideo1"))
        app.player.awaitPlaying()
        app.player.click(fullscreenButton)
        app.player.awaitPlace(Place.Fullscreen)

        val playlist = label("Playlist.Playlist")
        app.player.click(playlist)
        awaitDocks("The playlist opens", "playlist")
        app.screen.scrollTo("Sample video 30")
        val sheet = app.screen.waitFor(label("Playlist.Close Playlist")).bounds
        app.screen.swipe(Point(app.screen.width / 3, sheet.centerY()), Point(app.screen.width / 3, app.screen.height * 9 / 10))
        awaitDocks("A swipe down closes the playlist")
        assertEquals("The video still fills the display", Place.Fullscreen, app.player.place)

        app.player.click(playlist)
        awaitDocks("The playlist opens again", "playlist")
        app.screen.back()
        awaitDocks("Back closes the playlist")
        assertEquals("The video still fills the display", Place.Fullscreen, app.player.place)

        device.turn(isLandscape = true)
        app.player.click(playlist)
        awaitDocks("The playlist opens beside the video", "playlist")
        // Its button stays in reach.
        app.player.click(playlist)
        awaitDocks("The button closes the playlist")
        app.player.awaitProgress()
        app.screen.back()
        app.player.awaitPlace(Place.Inline)
    }

    @Test fun aResizedWindowKeepsTheVideoGoing() {
        play(app.player.addDownload()) { set("fullscreenLandscapeRotation", "never") }
        val activity = device.activity
        app.player.click(fullscreenButton)
        app.player.awaitPlace(Place.Fullscreen)
        val start = app.player.position
        // The second only changes the density, like the display size in Android's settings.
        for ((width, height, density) in listOf(Triple(1600, 2560, 320), Triple(1600, 2560, 240), Triple(2560, 1600, 240))) {
            device.resize(width, height, density)
            // First, as the video can still be where the last size had it.
            app.player.awaitProgress()
            app.screen.waitFor("The video over $width by $height pixels at $density dpi") { it.isNamed(app.player.name) && it.bounds == Rect(0, 0, width, height) }
        }
        assertSame("The app goes on", activity, device.activity)
        assertTrue("The video does not start over", app.player.position > start)
        assertEquals(Place.Fullscreen, app.player.place)
    }
}
