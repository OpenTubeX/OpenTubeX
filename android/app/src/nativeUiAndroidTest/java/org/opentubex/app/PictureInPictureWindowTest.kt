package org.opentubex.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.player.engine.session.PlaybackService
import org.opentubex.app.player.stage.PlayerStage.Place

class PictureInPictureWindowTest {
    @get:Rule(order = 0) internal val device = TestDevice()
    @get:Rule(order = 1) internal val app = NativeApp()

    private fun play() {
        val route = app.player.addDownload()
        app.launch()
        app.set("defaultPlayback", 0.25)
        app.open(route)
        app.player.awaitPlaying()
    }

    @Test fun leavingTheAppMovesTheVideoIntoAWindow() {
        play()
        val start = app.player.position
        device.goHome()
        app.player.awaitPlace(Place.PictureInPicture)
        app.player.awaitProgress()

        // The buttons of the app, which show where the system finds no media session.
        PlaybackService.control(device.activity, PlaybackService.PAUSE).send()
        app.player.awaitPaused()
        PlaybackService.control(device.activity, PlaybackService.PLAY).send()
        app.player.awaitPlaying()

        device.openApp()
        app.player.awaitPlace(Place.Inline)
        app.player.awaitProgress()
        assertTrue("The video goes on", app.player.position > start)
    }

    @Test fun theVideoReturnsToWhereItWas() {
        play()
        app.player.click(label("KeyboardShortcutPrompt.Picture in Picture"))
        app.player.awaitPlace(Place.PictureInPicture)
        device.openApp()
        app.player.awaitPlace(Place.Inline)

        app.player.click(label("Settings.Interface Customizer.Fullscreen"))
        device.awaitDisplay(isLandscape = true)
        app.player.awaitPlace(Place.Fullscreen)
        app.player.awaitProgress()
        device.goHome()
        app.player.awaitPlace(Place.PictureInPicture)
        device.openApp()
        // The display is upright until it turns for the video again.
        app.player.awaitPlace(Place.Fullscreen)
        device.awaitDisplay(isLandscape = true)
        assertEquals(Place.Fullscreen, app.player.place)

        app.screen.back()
        app.player.awaitPlace(Place.Inline)
        device.awaitDisplay(isLandscape = false)
        app.screen.back()
        app.player.awaitPlace(Place.Mini)
        app.player.awaitProgress()
        device.goHome()
        app.player.awaitPlace(Place.PictureInPicture)
        device.openApp()
        app.player.awaitPlace(Place.Mini)
        app.player.awaitProgress()
    }

    @Test fun theAppFillsTheScreenAfterItEndedInAWindow() {
        play()
        val route = app.route
        device.goHome()
        app.player.awaitPlace(Place.PictureInPicture)
        app.leave()

        app.launch()
        app.open(route)
        app.player.awaitPlaying()
        assertEquals(Place.Inline, app.player.place)
    }

    @Test fun aPausedVideoOpensNoWindow() {
        play()
        app.player.click(label("Video.Player.Controls.Pause"))
        app.player.awaitPaused()
        val position = app.player.position
        device.hideApp()
        assertFalse(onMain { device.activity.isInPictureInPictureMode })
        device.openApp()
        assertEquals(Place.Inline, app.player.place)
        app.player.awaitPaused()
        assertEquals(position, app.player.position, 0.1)
    }
}
