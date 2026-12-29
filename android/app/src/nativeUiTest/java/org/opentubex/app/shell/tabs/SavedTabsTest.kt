package org.opentubex.app.shell.tabs

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SavedTabsTest {
    @Test
    fun importsTheTabsOfTheWebViewInterface() {
        val saved = parseWebViewTabs(
            Json.parseToJsonElement(
                """
                {"tabs":[
                  {"id":"a","title":"Home - OpenTubeX","isPinned":true,"route":{"name":"home","path":"/home","params":{},"query":{},"hash":"","fullPath":"/home"},
                   "placementOpenerTabId":null,"isUnloaded":false,"automaticallyUnloaded":false},
                  {"id":"b","title":"A video","isPinned":false,"route":{"path":"/watch/abc","fullPath":"/watch/abc?timestamp=5","query":{"timestamp":"5"}},
                   "history":[{"route":{"path":"/home","fullPath":"/home"},"title":"Home","scroll":{"left":0,"top":40}},{"route":{"fullPath":"/watch/abc"},"title":"Old"}],
                   "historyIndex":1,"placementOpenerTabId":"a","isUnloaded":true,"automaticallyUnloaded":true},
                  {"id":"","route":{}}, null, {"id":"c"}],
                 "closedTabs":[{"id":"x","title":"","route":{"path":"/history","fullPath":"/history"}}],
                 "activeTabId":"b","selectionRevision":7,"updatedAt":1700000000000,"syncSessionId":"shared-1"}
                """
            )
        )!!
        assertEquals(listOf("a", "b"), saved.session.tabs.map(Tab::id))
        assertEquals("Home", saved.session.tabs[0].title)
        assertTrue(saved.session.tabs[0].isPinned)
        val video = saved.session.tabs[1]
        assertEquals(listOf("/home", "/watch/abc?timestamp=5"), video.history.map(HistoryEntry::route))
        assertEquals("A video", video.entry.title)
        assertTrue(video.isUnloaded && video.automaticallyUnloaded)
        assertEquals("History", saved.session.closedTabs.single().title)
        assertEquals("b", saved.session.activeTabId)
        assertEquals("shared-1", saved.syncSessionId)
        assertEquals(1700000000000, saved.updatedAt)
    }

    @Test
    fun ignoresMissingAndBrokenTabs() {
        assertNull(parseWebViewTabs(Json.parseToJsonElement("null")))
        assertNull(parseWebViewTabs(Json.parseToJsonElement("""{"tabs":"no"}""")))
        assertNull(parseWebViewTabs(Json.parseToJsonElement("""{"tabs":[]}""")))
    }

    @Test
    fun savedTabsReadTheSameAgain() {
        val session = TabSession(listOf(createTab("/home", id = "a").pushing("/history")), "a")
        val saved = SavedTabs(session.persisted(rememberHistory = true), "mobile", 5)
        assertEquals(saved, Json.decodeFromString<SavedTabs>(Json.encodeToString(SavedTabs.serializer(), saved)))
    }
}

class SyncedTabsTest {
    private val session = TabSession(
        listOf(createTab("/home", id = "a"), createTab("/watch/x", "X", "b"), createTab("/history", id = "private").copy(isIncognito = true)),
        activeTabId = "a",
    )
    private val read = session.toSynced("mobile", 1).tabs.map { ReadTab(it.id, it.url) }

    @Test
    fun readsTheRoutesOfEveryPlatform() {
        assertEquals("/watch/x?timestamp=5", syncRoute("app://bundle/index.html#/watch/x?timestamp=5"))
        assertEquals("/history", syncRoute("https://localhost/history"))
        assertEquals("/", syncRoute("app://bundle/index.html"))
        assertEquals("/watch/x", syncRoute("/watch/x"))
        assertEquals("/", syncRoute(""))
    }

    @Test
    fun neverSharesIncognitoTabs() {
        assertEquals(listOf("a", "b"), session.toSynced("mobile", 1).tabs.map(SyncedTab::id))
        assertEquals("a", session.activating("private").toSynced("mobile", 1).activeTabId)
    }

    @Test
    fun takesOverChangesButKeepsWhatTheUserDidMeanwhile() {
        val changed = session.adding(createTab("/stats", id = "new")).updating("b") { it.pushing("/watch/y", "Y") }
        val synced = SyncedSession("mobile", 2, "c", listOf(SyncedTab("b", syncUrl("/watch/z"), "Z", isPinned = true), SyncedTab("c", syncUrl("/popular"), "Popular")))
        val applied = changed.applying(synced, read)
        // "a" closed on the other device; "b" and "new" changed here since.
        assertEquals(listOf("b", "c", "private", "new"), applied.tabs.map(Tab::id))
        assertEquals("/watch/y", applied.tab("b")!!.entry.route)
        assertTrue(applied.tab("b")!!.isPinned)
        assertTrue(applied.tab("c")!!.isUnloaded)
        assertEquals("new", applied.activeTabId)
    }

    @Test
    fun followsTheSelectionOfTheOtherDevice() {
        val synced = SyncedSession("mobile", 2, "c", listOf(SyncedTab("a", syncUrl("/home")), SyncedTab("c", syncUrl("/popular"), "Popular")))
        val applied = session.applying(synced, read)
        assertEquals("c", applied.activeTabId)
        assertEquals(TabLoad.Mounting, applied.active.load)
        assertEquals(session.tab("a")!!.entry.key, applied.tab("a")!!.entry.key)
    }

    @Test
    fun anEmptySessionChangesNothing() {
        assertEquals(session, session.applying(SyncedSession(tabs = emptyList()), read))
    }
}
