package org.opentubex.app

import android.graphics.Point
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.player.stage.PlayerStage.Place
import org.opentubex.app.shell.organizer.description
import org.opentubex.app.shell.tabs.TabStore

/** A phone on its side has its pages in a rail, and with enough room its tabs in a strip. */
class RotationTest {
    @get:Rule(order = 0) internal val device = TestDevice()
    @get:Rule(order = 1) internal val app = NativeApp()

    private val returns get() = label("Video.Player.Scroll Mini Player.Return to Video Tab")
    /** On its picture, beside its buttons. */
    private fun tapBar() = app.screen.tap(app.screen.waitForRest(returns).bounds.run { Point(left + 40.dp, top + 30.dp) })

    @Test fun tabsAndTheMiniPlayerStayWithinReachOnTheSide() {
        val route = app.player.addDownload()
        app.launch()
        app.library.addHistory(app.library.videos(3))
        app.set("defaultPlayback", 0.25)
        app.open(route)
        app.player.awaitPlaying()
        val video = onMain { TabStore.active!!.id }
        val history = onMain { TabStore.create("/history")!! }
        app.screen.waitFor("Sample video 1")
        val name = onMain { TabStore.active!!.description() }
        app.player.awaitPlace(Place.Mini)

        device.turn(isLandscape = true)
        val rail = app.screen.waitFor("The rail") { it.isNamed(label("Playlists")) && it.bounds.right < app.screen.width / 4 }.bounds
        app.screen.waitFor("The mini player beside the rail") { it.label == returns && it.bounds.left >= rail.right && it.bounds.right <= app.screen.width && it.bounds.bottom <= app.screen.height }
        app.player.awaitProgress()
        tapBar()
        waitUntil("The tab of the video shows") { TabStore.active!!.id == video }
        app.player.awaitPlace(Place.Inline)
        app.player.awaitProgress()

        // Which larger phones have by themselves.
        app.set("capacitorLayoutMode", "tablet")
        app.screen.click(name) { it.isClickable && it.bounds.top < 48.dp }
        waitUntil("The tab in the strip shows") { TabStore.active!!.id == history }
        app.player.awaitPlace(Place.Mini)
        app.set("capacitorLayoutMode", "auto")
        device.turn(isLandscape = false)
        app.screen.waitFor("Sample video 1")
        app.player.awaitPlace(Place.Mini)
        tapBar()
        app.player.awaitPlace(Place.Inline)
        app.player.awaitProgress()
    }
}
