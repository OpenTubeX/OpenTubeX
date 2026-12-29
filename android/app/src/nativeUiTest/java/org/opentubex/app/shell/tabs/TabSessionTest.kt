package org.opentubex.app.shell.tabs

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

private fun session(vararg ids: String, active: String = ids.last(), change: (Tab) -> Tab = { it }) =
    TabSession(ids.map { change(createTab("/watch/$it", "Video $it", it).copy(load = TabLoad.Loaded, isLoading = false)) }, active)

private val TabSession.ids get() = tabs.map(Tab::id)

class TabSessionTest {
    @Test
    fun restoresValidTabsAndLoadsThemAgain() {
        val saved = TabSession(
            listOf(createTab("/home", "Home", "a"), createTab("/watch/x", "X", "a"), Tab("b", "", emptyList()), createTab("/watch/y", "Y", "c").copy(load = TabLoad.Unloaded)),
            activeTabId = "gone",
            closedTabs = (1..12).map { createTab("/watch/$it", id = "closed$it") },
        )
        val restored = restoreSession(saved, "/home")
        assertEquals(listOf("a", "c"), restored.ids)
        assertEquals("a", restored.activeTabId)
        assertEquals(TabLoad.Mounting, restored.tabs[0].load)
        assertEquals(TabLoad.Unloaded, restored.tabs[1].load)
        assertEquals((3..12).map { "closed$it" }, restored.closedTabs.map(Tab::id))
    }

    @Test
    fun startsWithOneTabWithoutSavedOnes() {
        val restored = restoreSession(null, "/subscriptions") { "new" }
        assertEquals(listOf("new"), restored.ids)
        assertEquals("/subscriptions", restored.active.entry.route)
    }

    @Test
    fun dropsTheHistoryUnlessItIsRemembered() {
        val tab = createTab("/home", id = "a").pushing("/history").pushing("/watch/x", "X").going(-1)!!
        val saved = TabSession(listOf(tab), "a")
        assertEquals(listOf("/history"), restoreSession(saved, "/home", rememberHistory = false).active.history.map(HistoryEntry::route))
        assertEquals(1, restoreSession(saved, "/home", rememberHistory = true).active.historyIndex)
    }

    @Test
    fun addsTabsBehindTheOpenerInTheOrderTheyWereOpened() {
        var current = session("a", "b", active = "a")
        for (id in listOf("first", "second")) current = current.adding(createTab("/watch/$id", id = id), makeActive = false, position = "afterCurrentInOrder")
        assertEquals(listOf("a", "first", "second", "b"), current.ids)
        assertEquals("a", current.activeTabId)
        assertEquals(listOf("a", "last", "first", "second", "b"), current.adding(createTab("/home", id = "last"), position = "afterCurrent").ids)
        assertEquals("end", current.adding(createTab("/home", id = "end")).tabs.last().id)
    }

    @Test
    fun neverAddsATabBeforePinnedOnes() {
        val current = session("pin", "other", active = "pin").pinning("pin", true).pinning("other", true)
        assertEquals(listOf("pin", "other", "new"), current.adding(createTab("/home", id = "new"), position = "afterCurrent").ids)
    }

    @Test
    fun closingKeepsRegularTabsAndForgetsIncognitoOnes() {
        val current = session("a", "b", "c", active = "b") { if (it.id == "c") it.copy(isIncognito = true) else it }
        val closed = current.closing("b", "/home")
        assertEquals("c", closed.activeTabId)
        assertEquals(listOf("b"), closed.closedTabs.map(Tab::id))
        assertEquals(listOf("b"), closed.closing("c", "/home").closedTabs.map(Tab::id))
        assertEquals(current.selectionRevision + 1, closed.selectionRevision)
    }

    @Test
    fun theLastTabBecomesTheLandingPage() {
        val closed = session("a").closing("a", "/subscriptions")
        assertEquals(listOf("a"), closed.ids)
        assertEquals("/subscriptions", closed.active.entry.route)
        assertTrue(closed.active.mountRevision > 1)
    }

    @Test
    fun reopensTheLatestOrAGivenClosedTab() {
        val closed = session("a", "b", "c", active = "a").closing("b", "/home").closing("c", "/home")
        val latest = closed.reopening { "new" }
        assertEquals(listOf("a", "new"), latest.ids)
        assertEquals("/watch/c", latest.active.entry.route)
        assertEquals("/watch/b", closed.reopening("b") { "new" }.active.entry.route)
        assertSame(closed, closed.reopening("missing"))
    }

    @Test
    fun movesTabsOnlyWithinTheirGroup() {
        val current = session("pin", "a", "b", "c").pinning("pin", true)
        assertEquals(listOf("pin", "c", "a", "b"), current.moving("c", 0).ids)
        assertEquals(listOf("pin", "b", "c", "a"), current.moving("a", 9).ids)
        assertSame(current, current.moving("pin", 3))
    }

    @Test
    fun ignoresTheEndOfAnOutdatedMount() {
        val current = session("a").unloading("a").loading("a")
        assertEquals(TabLoad.Mounting, current.active.load)
        assertSame(current, current.completingMount("a", current.active.mountRevision - 1))
        assertEquals(TabLoad.Loaded, current.completingMount("a", current.active.mountRevision).active.load)
    }

    @Test
    fun reloadingDropsThePagesSavedState() {
        val current = session("a")
        val reloaded = current.reloading("a")
        assertNotEquals(current.active.entry.key, reloaded.active.entry.key)
        assertEquals(current.active.entry.route, reloaded.active.entry.route)
    }

    @Test
    fun savesNoIncognitoTabs() {
        val current = session("a", "b", active = "b") { if (it.id == "b") it.copy(isIncognito = true) else it }
        val saved = current.persisted(rememberHistory = true)
        assertEquals(listOf("a"), saved.ids)
        assertEquals("a", saved.activeTabId)
    }

    /** A restored tab continues at the position in the history, which is newer than that of its last reload. */
    @Test
    fun savesNoPositionOfAReload() {
        val current = session("a", "b", active = "a").updating("a") { it.replacing("/external-media?url=https%3A%2F%2Fexample.com%2Fv&oneTimeTimestamp=42") }.updating("b") { it.replacing("/watch/b?oneTimeTimestamp=7") }
        assertEquals(listOf("/external-media?url=https%3A%2F%2Fexample.com%2Fv", "/watch/b"), current.persisted(rememberHistory = true).tabs.map { it.entry.route })
    }

    @Test
    fun closingAnOpenedTabContinuesWithItsSiblingsAndThenTheOpener() {
        var current = session("home", "other", active = "home")
        for (id in listOf("v1", "v2")) current = current.adding(createTab("/watch/$id", id = id), makeActive = false, position = "afterCurrentInOrder")
        current = current.copy(tabs = current.tabs.map { it.copy(load = TabLoad.Loaded) }).activating("v1")
        assertEquals("v2", current.replacementFor("v1", "lastActiveTab", listOf("v1", "home")))
        val next = current.activating("v2").closing("v1", "/home")
        assertEquals("home", next.replacementFor("v2", "lastActiveTab", listOf("v2", "v1", "home")))
    }

    @Test
    fun closingFollowsTheFocusSettingAndPrefersLoadedTabs() {
        val current = session("a", "b", "c", "d", active = "b")
        assertEquals("d", current.replacementFor("b", "lastActiveTab", listOf("b", "d")))
        assertEquals("a", current.replacementFor("b", "previousTab", listOf("b", "d")))
        assertEquals("c", current.replacementFor("b", "nextTab", listOf("b", "d")))
        assertEquals("d", current.unloading("c").replacementFor("b", "nextTab", listOf("b")))
        assertEquals("d", current.replacementFor("b", "nextTab", listOf("b"), excluded = setOf("c")))
    }

    @Test
    fun unloadedStateSurvivesASaveAndLoad() {
        val saved = session("a", "b").unloading("a", automatically = true).persisted(rememberHistory = false)
        assertTrue(saved.tabs[0].isUnloaded && saved.tabs[0].automaticallyUnloaded)
        assertFalse(saved.tabs[1].isUnloaded)
    }
}
