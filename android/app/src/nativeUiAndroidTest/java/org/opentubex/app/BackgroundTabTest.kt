package org.opentubex.app

import android.app.ActivityManager
import android.content.ComponentCallbacks2
import androidx.core.content.getSystemService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assume.assumeFalse
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.core.tCount
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.stage.PlayerStage.Place
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.tabs.TabStore

class BackgroundTabTest {
    @get:Rule internal val app = NativeApp()

    @Test fun aVideoOpensInTheBackgroundAndAMessageTells() {
        app.launch()
        app.library.addHistory(app.library.videos(2))
        app.open("/history")
        app.screen.longClick("Sample video 1")
        app.screen.click(label("Context Menu.Open in a Background Tab"))
        app.awaitMessage(label("Context Menu.Opened in a Background Tab"))
        waitUntil("The tab opens") { TabStore.session!!.tabs.size == 2 }
        assertEquals("The page on screen", "/history", app.route)
        app.dismissToasts()
        onMain { TabStore.activateNext(1) }
        waitUntil("It has the page of the video") { TabStore.active!!.entry.route.startsWith("/watch/sample00001") }
    }

    /** The last move and the release arrive together. */
    @Test fun aSwipedMessageGoesOrComesBack() {
        app.launch()
        onMain { ShellOverlays.toast(Toast("Sample message", durationMs = Toast.PERSISTENT)) }
        val message = app.screen.waitForRest("Sample message")

        DispatchedFinger(message.center).apply {
            moveBy(60.dp, 0)
            moveBy(-35.dp, 0, lifts = true)
        }
        app.screen.waitForRest("Sample message", message.bounds)
        DispatchedFinger(message.center).moveBy(90.dp, 0, lifts = true)
        app.screen.waitUntilGone("Sample message")
    }

    /** Android tells every app that is out of view for a while to trim its memory. */
    @Test fun aTabUnloadsOnlyWhenMemoryIsShort() {
        app.launch()
        app.library.addHistory(app.library.videos(3))
        app.open("/history")
        val background = onMain { TabStore.active!!.id }
        onMain { TabStore.create("/userplaylists") }
        app.screen.waitUntilGone("Sample video 1")
        val memory = app.onActivity { activity -> ActivityManager.MemoryInfo().also(activity.getSystemService<ActivityManager>()!!::getMemoryInfo) }
        assumeFalse("The device itself is short of memory", memory.lowMemory)

        for (level in listOf(ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN, @Suppress("DEPRECATION") ComponentCallbacks2.TRIM_MEMORY_BACKGROUND, @Suppress("DEPRECATION") ComponentCallbacks2.TRIM_MEMORY_COMPLETE)) {
            app.onActivity { it.onTrimMemory(level) }
            assertFalse("The tab unloads at level $level", onMain { TabStore.session!!.tab(background)!!.isUnloaded })
        }
        @Suppress("DEPRECATION") app.onActivity { it.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL) }
        app.awaitMessage(onMain { tCount("Tabs Unloaded To Free Memory", 1L) })
        waitUntil("The tab unloads") { TabStore.session!!.tab(background)!!.isUnloaded }
        onMain { TabStore.activate(background) }
        app.screen.waitFor("Sample video 1")
    }

    /** Without its tab, the video would end. */
    @Test fun theTabOfAPausedMiniPlayerStaysWhenMemoryIsShort() {
        val route = app.player.addDownload()
        app.launch()
        app.open(route)
        app.player.awaitPlaying()
        val video = onMain { TabStore.active!!.id }
        val other = onMain { TabStore.create("/history")!! }
        app.player.awaitPlace(Place.Mini)
        onMain { WatchSessions.player.pause() }
        waitUntil("The tab no longer plays") { TabStore.session!!.tab(video)!!.let { !it.isPlaying && !it.isLoading } }
        onMain { TabStore.create("/userplaylists") }
        waitUntil("The other pages have loaded") { TabStore.session!!.tabs.none { it.isLoading } }

        app.set("autoUnloadTabPercentage", 100)
        @Suppress("DEPRECATION") app.onActivity { it.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL) }
        waitUntil("The other tab unloads") { TabStore.session!!.tab(other)!!.isUnloaded }
        assertFalse("The tab of the video stays", onMain { TabStore.session!!.tab(video)!!.isUnloaded })
        assertEquals(Place.Mini, app.player.place)
    }
}
