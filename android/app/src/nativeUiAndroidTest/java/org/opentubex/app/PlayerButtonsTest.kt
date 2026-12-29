package org.opentubex.app

import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.player.stage.PlayerStage.Place

class PlayerButtonsTest {
    @get:Rule internal val app = NativeApp()

    @Test fun buttonsWithoutRoomStayInReachInTheMenu() {
        val route = app.player.addDownload()
        app.launch()
        app.set("defaultPlayback", 0.25)
        app.set("playingInterfaceHideDelay", 60)
        // Together they need more room than an upright phone has.
        app.set("useQuickPlaybackSpeedBar", true)
        app.set("enableTimestampNotes", true)
        app.set("controlBarButtons", listOf("timestampMarker", "pictureInPicture", "menu", "fullscreen"))
        app.set("hiddenPlayerMenuControls", listOf("sleepTimer"))
        app.open(route)
        app.player.awaitPlaying()

        val window = label("KeyboardShortcutPrompt.Picture in Picture")
        val fullscreen = label("Settings.Interface Customizer.Fullscreen")
        app.screen.waitFor(fullscreen)
        assertFalse("The bar has no room for it", app.screen.isShown(window))
        app.player.click(label("Video.More Options"))
        app.screen.waitFor(label("Settings.Player Settings.Playback Speed"))
        app.screen.scrollTo(window)
        assertFalse("The viewer hid this entry", app.screen.isShown(label("Video.Player.Sleep Timer.Sleep Timer")))
        app.screen.back()

        app.player.click(fullscreen)
        app.player.awaitPlace(Place.Fullscreen)
        app.screen.waitFor(window)
        app.set("controlBarButtons", listOf("pictureInPicture", "menu"))
        app.screen.waitUntilGone(fullscreen)
        app.player.click(window)
        app.player.awaitPlace(Place.PictureInPicture)
    }
}
