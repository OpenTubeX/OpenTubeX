package org.opentubex.app

import android.graphics.Point
import androidx.activity.BackEventCompat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.player.stage.PlayerStage.Place
import org.opentubex.app.shell.tabs.TabStore

/** What a finger does with the mini player. LocalPlaybackTest has its buttons. */
class MiniPlayerTest {
    @get:Rule internal val app = NativeApp()

    /** On the picture of the video, beside every button. */
    private val bar: Point
        get() = app.screen.waitForRest(label("Video.Player.Scroll Mini Player.Return to Video Tab")).bounds.run { Point(left + 40.dp, top + 30.dp) }

    private fun play(): String {
        val route = app.player.addDownload()
        app.launch()
        app.set("defaultPlayback", 0.25)
        app.open("/history")
        app.open(route)
        app.player.awaitPlaying()
        return route
    }

    @Test fun aShortSwipeDownClosesTheBarAndAShorterOneDoesNot() {
        play()
        app.screen.back()
        app.player.awaitPlace(Place.Mini)
        val start = bar

        // Its upper edge is the progress of the video.
        val edge = app.screen.waitFor(label("Video.Player.Scroll Mini Player.Return to Video Tab")).bounds
        DispatchedFinger(Point(edge.width() / 5, edge.top)).moveBy(edge.width() / 2, 0, lifts = true)
        waitUntil("The video goes on where the finger left its progress") { WatchSessions.player.position in 19.0..26.0 }

        DispatchedFinger(start).moveBy(0, 40.dp, lifts = true)
        awaitBarAt(start)
        DispatchedFinger(start).apply {
            moveBy(0, 80.dp)
            cancel()
        }
        awaitBarAt(start)
        assertEquals("The bar stays", Place.Mini, app.player.place)
        app.player.awaitProgress()

        DispatchedFinger(start).moveBy(0, 68.dp, lifts = true)
        waitUntil("The video ends") { WatchSessions.current == null }
        app.screen.waitUntilGone(label("Video.Player.Scroll Mini Player.Return to Video Tab"))
        assertEquals("The page below", "/history", app.route)
    }

    private fun awaitBarAt(place: Point) {
        app.screen.waitFor("The bar at its place") { it.label == label("Video.Player.Scroll Mini Player.Return to Video Tab") && it.bounds.top == place.y - 30.dp }
    }

    /** Its gesture leads the video like a finger that drags it. */
    @Test fun backMovesTheVideoStraightBetweenItsPageAndTheBar() {
        play()
        val onPage = onMain { PlayerStage.slot!!.bounds }
        fun assertOnTheWay() {
            val (moving, inBar) = onMain { PlayerStage.mini.currentBounds() to PlayerStage.mini.run { pictureInBar.translate(barBounds.topLeft) } }
            assertTrue("$moving is on the way from $inBar to $onPage", moving.left in onPage.left..inBar.left && moving.right in inBar.right..onPage.right && moving.top in onPage.top..inBar.top)
        }
        fun startBack() {
            app.onActivity { it.onBackPressedDispatcher.dispatchOnBackStarted(BackEventCompat(0f, 900f, 0f, BackEventCompat.EDGE_LEFT)) }
            for (part in listOf(0f, 0.5f)) app.onActivity { it.onBackPressedDispatcher.dispatchOnBackProgressed(BackEventCompat(app.screen.width * part, 900f, part, BackEventCompat.EDGE_LEFT)) }
            waitUntil("The video follows the gesture") { PlayerStage.mini.isMoving && PlayerStage.mini.progress == 0.5f }
            assertOnTheWay()
        }
        startBack()
        app.onActivity { it.onBackPressedDispatcher.dispatchOnBackCancelled() }
        app.player.awaitPlace(Place.Inline)
        assertEquals("The place of the video", onPage, onMain { PlayerStage.slot!!.bounds })
        assertTrue("The page of the video stays", app.route.startsWith("/watch/"))
        app.player.awaitProgress()
        startBack()
        app.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        app.player.awaitPlace(Place.Mini)
        assertEquals("The page below", "/history", app.route)

        val finger = DispatchedFinger(bar)
        finger.moveBy(0, -300.dp)
        waitUntil("The video follows the finger") { PlayerStage.mini.isMoving && PlayerStage.mini.progress < 0.8f }
        assertOnTheWay()
        finger.lift()
        app.player.awaitPlace(Place.Inline)
        assertEquals("The place of the video", onPage, onMain { PlayerStage.slot!!.bounds })
        app.player.awaitProgress()
    }

    @Test fun whatEndsADragEarlyLeavesTheVideoWhereItWas() {
        val route = play()
        val video = onMain { PlayerStage.slot!!.bounds.run { Point(center.x.toInt(), top.toInt() + 40.dp) } }
        DispatchedFinger(video).apply {
            moveBy(0, 120.dp)
            waitUntil("The video follows the finger") { PlayerStage.mini.isMoving }
            cancel()
        }
        app.player.awaitPlace(Place.Inline)
        assertTrue("The page of the video stays", app.route.startsWith("/watch/"))
        app.player.awaitProgress()

        // The page loads anew below the finger.
        DispatchedFinger(video).apply {
            moveBy(0, 120.dp)
            waitUntil("The video follows the finger") { PlayerStage.mini.isMoving }
            onMain { TabStore.reload(TabStore.active!!.id) }
            app.player.awaitPlace(Place.Inline)
            lift()
        }
        app.player.awaitPlaying()

        // Another device closes the tab of the video while a finger pulls it out of the bar.
        val tab = onMain { TabStore.active!!.id }
        onMain { TabStore.create("/history") }
        app.player.awaitPlace(Place.Mini)
        DispatchedFinger(bar).apply {
            moveBy(0, -120.dp)
            waitUntil("The video follows the finger") { PlayerStage.mini.isMoving }
            onMain { TabStore.close(tab) }
            app.player.awaitPlace(Place.Hidden)
            lift()
        }
        app.open(route)
        app.player.awaitPlaying()
        app.player.awaitPlace(Place.Inline)
    }
}
