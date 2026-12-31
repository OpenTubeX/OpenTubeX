package org.opentubex.app

import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.player.stage.PlayerStage

class LocalPlaybackTest {
    @get:Rule internal val app = NativeApp()

    @Test fun videoPausesAndGoesOnInTheMiniPlayer() {
        val route = app.player.addDownload()
        app.launch()
        // The 30 seconds of the video last longer than all steps on a slow device.
        app.set("defaultPlayback", 0.25)
        app.open(route)
        app.player.awaitPlaying()

        app.player.click(label("Video.Player.Controls.Pause"))
        app.player.awaitPaused()
        val pausedAt = app.player.position
        app.player.click(label("Video.Player.Controls.Play"))
        app.player.awaitProgress()

        app.screen.back()
        app.player.awaitPlace(PlayerStage.Place.Mini)
        app.player.awaitProgress()
        app.screen.click(label("Video.Player.Scroll Mini Player.Pause"))
        app.player.awaitPaused()
        val leftAt = app.player.position
        assertTrue("The video goes on from $pausedAt instead of starting again at $leftAt", leftAt > pausedAt)

        // The bar itself leads back to the page.
        app.screen.tap(app.screen.waitFor(label("Video.Player.Scroll Mini Player.Return to Video Tab")).center)
        app.player.awaitPlace(PlayerStage.Place.Inline)
        assertTrue("The page keeps the place of the video", app.player.position >= leftAt)
    }
}
