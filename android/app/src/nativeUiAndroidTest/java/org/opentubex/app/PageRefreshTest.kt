package org.opentubex.app

import android.graphics.Point
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.shell.tabs.TabStore

class PageRefreshTest {
    @get:Rule(order = 0) internal val device = TestDevice()
    @get:Rule(order = 1) internal val app = NativeApp()

    private val loads get() = onMain { TabStore.active!!.mountRevision }

    @Test fun aPullAtTheTopLoadsThePageAnew() {
        app.launch()
        app.library.addHistory(app.library.videos(40))
        app.open("/history")
        app.screen.scrollTo("Sample video 10")
        val middle = app.screen.width / 2
        val before = loads
        // Leads the list back to its top, and nowhere beyond it.
        app.screen.scrollTo("Sample video 1", forward = false)
        app.screen.swipe(Point(middle, app.screen.height / 3), Point(middle, app.screen.height / 3 + 40.dp))
        app.screen.waitFor("Sample video 1")
        app.screen.hold(Point(middle, app.screen.height / 2)) {
            moveTo(Point(middle, app.screen.height / 2 - 100.dp))
            moveTo(Point(middle, app.screen.height * 9 / 10))
        }
        app.screen.waitFor("Sample video 1")
        assertEquals("Neither scrolling back to the top and on nor a short pull loads the page", before, loads)

        app.set("enablePullToRefresh", false)
        app.screen.swipe(Point(middle, app.screen.height / 3), Point(middle, app.screen.height * 4 / 5))
        app.screen.waitFor("Sample video 1")
        assertEquals("The setting turns it off", before, loads)

        app.set("enablePullToRefresh", true)
        app.screen.swipe(Point(middle, app.screen.height / 3), Point(middle, app.screen.height * 4 / 5))
        waitUntil("The page loads once more") { TabStore.active!!.mountRevision == before + 1 && !TabStore.active!!.isLoading }
        app.screen.waitFor("Sample video 1")
        assertEquals("The page", "/history", app.route)
    }

    /** Not where the finger is on the video, whose own gestures go down as well. */
    @Test fun aPullBelowAVideoLoadsItsPageAnew() {
        app.player.addDownload()
        app.launch()
        app.set("defaultPlayback", 0.25)
        // The display gets wide below.
        app.set("enterFullscreenOnDisplayRotate", false)
        app.library.addPlaylist("Sample playlist", app.library.videos(40) + TestLibrary.Video("localvideo1", "Local test video"))
        app.open(app.library.playlistRoute("Sample playlist", "localvideo1"))
        app.player.awaitPlaying()
        val before = loads
        fun pull(from: Point) = app.screen.swipe(from, Point(from.x, app.screen.height * 9 / 10))
        pull(app.screen.waitFor("The title below the video") { it.isNamed("Local test video") }.center)
        waitUntil("The page loads once more") { TabStore.active!!.mountRevision == before + 1 && !TabStore.active!!.isLoading }
        app.player.awaitPlaying()
        assertTrue("The page", app.route.startsWith("/watch/"))

        // Where the playlist stands beside the video.
        device.resize(1280, 1200, density = 160)
        val row = app.screen.waitForRest("Sample video 40").bounds
        assertTrue("The playlist is beside the video", row.left > app.screen.width / 2)
        pull(Point(row.centerX(), row.centerY()))
        app.screen.waitFor("Sample video 40")
        assertEquals("The list keeps a pull at its top", before + 1, loads)
        pull(app.screen.waitFor("The title below the video") { it.isNamed("Local test video") && it.bounds.right < row.left && it.bounds.top > app.screen.height / 4 }.center)
        waitUntil("The page loads once more") { TabStore.active!!.mountRevision == before + 2 && !TabStore.active!!.isLoading }
    }

    @Test fun aShortKeepsAPull() {
        val route = app.player.addDownload()
        app.launch()
        app.set("defaultPlayback", 0.25)
        // Where the title is below the video, which leaves the page more than fits.
        device.resize(800, 1000, density = 160)
        app.open("$route&short=true")
        app.player.awaitPlaying()
        app.screen.waitFor("The page scrolls") { it.isScrollable && it.canScroll(forward = true) }
        val before = loads
        // On the video, a swipe leads to another one.
        val beside = app.screen.width - 24
        app.screen.swipe(Point(beside, app.screen.height / 3), Point(beside, app.screen.height * 9 / 10))
        app.player.awaitProgress()
        assertEquals("The Short goes on", before, loads)
    }
}
