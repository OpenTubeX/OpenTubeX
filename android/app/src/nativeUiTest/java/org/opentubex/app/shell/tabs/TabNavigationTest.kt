package org.opentubex.app.shell.tabs

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

private val Tab.routes get() = history.map(HistoryEntry::route)

class TabNavigationTest {
    private val home = createTab("/home", id = "a")

    @Test
    fun openingTheSamePageAgainChangesNothing() {
        assertSame(home, home.pushing("/home"))
    }

    @Test
    fun aPageThatIsLeftWhileItLoadsLeavesNoTabThatLoads() {
        val loading = home.pushing("/search/a").copy(isLoading = true)
        assertTrue(loading.replacing("/search/a?type=video").isLoading)
        assertFalse(loading.pushing("/history").isLoading)
        assertFalse(loading.going(-1)!!.isLoading)
    }

    @Test
    fun openingAPageDropsThoseAhead() {
        val tab = home.pushing("/history").pushing("/stats").going(-2)!!.pushing("/channel/UC1", "Channel")
        assertEquals(listOf("/home", "/channel/UC1"), tab.routes)
        assertEquals("Channel", tab.title)
        assertFalse(tab.canGoForward)
    }

    @Test
    fun aVideoThatNeverGotItsDetailsLeavesTheHistory() {
        val pending = home.pushing("/watch/unresolved01").pushing("/watch/resolved001")
        assertEquals(listOf("/home", "/watch/resolved001"), pending.routes)
        val back = pending.pushing("/history")
        assertEquals(listOf("/home", "/history"), back.routes)

        val titled = home.pushing("/watch/unresolved01")
        val resolved = titled.titled(titled.entry.key, "A title").pushing("/history")
        assertEquals(listOf("/home", "/watch/unresolved01", "/history"), resolved.routes)
        assertEquals(listOf("/home"), titled.going(-1)!!.routes)
    }

    @Test
    fun replacingKeepsAPageThatOnlyChangesItsOwnRoute() {
        val channel = home.pushing("/channel/UC1/videos", "Channel")
        val switched = channel.replacing("/channel/UC1/shorts")
        assertEquals(channel.entry.key, switched.entry.key)
        assertEquals("Channel", switched.title)

        val short = home.pushing("/watch/first000001?short=true", "First")
        assertNotEquals(short.entry.key, short.replacing("/watch/second00001?short=true").entry.key)
        assertNotEquals(channel.entry.key, channel.replacing("/home").entry.key)
    }

    @Test
    fun aLateReplacementDoesNotOverwriteAnotherPage() {
        val left = home.pushing("/channel/UC1", "Channel").going(-1)!!
        assertSame(left, left.replacing("/channel/UC1/about", replacesPath = "/channel/UC1"))
    }

    @Test
    fun historyEndsAtBothSidesAndHoldsAHundredPages() {
        assertNull(home.going(-1))
        assertNull(home.going(1))
        var tab = home
        repeat(150) { tab = tab.pushing("/search/$it") }
        assertEquals(100, tab.history.size)
        assertEquals("/search/149", tab.entry.route)
    }

    @Test
    fun aRouteNeverReplacesATitleTheLinkGave() {
        val tab = home.pushing("/watch/video000001", "Known title")
        assertSame(tab, tab.titled(tab.entry.key, "/watch/video000001"))
        assertEquals("New title", tab.titled(tab.entry.key, "New title").title)
        // A page behind the current one publishes late.
        val ahead = tab.pushing("/history")
        assertEquals("/history".let(::defaultTabTitle), ahead.titled(tab.entry.key, "Late").title)
        assertEquals("Late", ahead.titled(tab.entry.key, "Late").history[1].title)
    }

    @Test
    fun backLeadsToTheVideoThatTheMiniPlayerWentOnTo() {
        val watch = home.pushing("/watch/video000001", "First")
        val tab = watch.pushing("/history").updatingEntry(watch.entry.key, "/watch/video000002", null)
        assertEquals("/history", tab.entry.route)
        val back = tab.going(-1)!!
        assertEquals("/watch/video000002", back.entry.route)
        assertTrue(back.entry.titlePending)
        // Another address of the same video keeps its title.
        val named = tab.titled(watch.entry.key, "Second").updatingEntry(watch.entry.key, "/watch/video000002?playlistId=list", null)
        assertEquals("Second", named.history[1].title)
    }

    @Test
    fun theHistoryMenuCentersOnTheCurrentPage() {
        var tab = home
        repeat(40) { tab = tab.pushing("/search/$it") }
        val middle = tab.going(-20)!!
        val offsets = middle.historyMenu().map(HistoryOption::offset)
        assertEquals((7 downTo -7).toList(), offsets)
        assertEquals(0, tab.historyMenu().first().offset)
        assertTrue(home.historyMenu().single().offset == 0)
    }

    @Test
    fun titlesFollowFromRoutes() {
        assertEquals("Subscriptions", defaultTabTitle("/subscriptions?group=1"))
        assertEquals("black holes", defaultTabTitle("/search/black%20holes?type=video"))
        assertEquals("#tag", defaultTabTitle("/hashtag/TAG"))
        assertEquals("/search/%E0%A4%A", defaultTabTitle("/search/%E0%A4%A"))
        assertEquals("/watch/abc", defaultTabTitle("/watch/abc"))
    }
}
