package org.opentubex.app.shell.tabs

import java.io.File
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.core.Core
import org.opentubex.app.core.FakeCore
import org.opentubex.app.core.Settings
import org.opentubex.app.core.until

class TabStoreTest {
    @get:Rule
    val tabs = TabsRule()

    private val main get() = tabs.main
    private val file get() = tabs.file
    private suspend fun start() = tabs.start()

    private fun webViewTabs(updatedAt: Long, vararg ids: String): JsonElement = Core.json.parseToJsonElement(
        """{"tabs":[${ids.joinToString { """{"id":"$it","title":"$it","route":{"path":"/history","fullPath":"/history"}}""" }}],"activeTabId":"${ids[0]}","updatedAt":$updatedAt}""",
    )

    private fun coreWith(saved: JsonElement) = FakeCore { method, _ -> if (method == "shell.savedTabs") saved else JsonNull }

    private fun save(updatedAt: Long, vararg ids: String) {
        val session = TabSession(ids.map { createTab("/history", id = it) }, ids[0])
        SavedTabsFile(file).write(SavedTabs(session, updatedAt = updatedAt))
    }

    private fun ids() = TabStore.session?.tabs?.map(Tab::id)
    private fun JsonObject.syncSession() = Core.json.decodeFromJsonElement<SyncedSession>(getValue("syncSessions").jsonArray.single())
    private fun FakeCore.syncedIds() = calls("shell.setTabs").lastOrNull()?.syncSession()?.tabs?.map(SyncedTab::id)

    /** This start loads the whole library, so Android may well end the core's page. */
    @Test
    fun theTabsOfTheWebViewInterfaceSurviveACoreThatEndsMeanwhile() = runBlocking {
        var ends = true
        val core = FakeCore { method, _ ->
            if (method == "shell.savedTabs" && ends) {
                ends = false
                Core.disconnect()
            }
            if (method == "shell.savedTabs") webViewTabs(5, "taken", "over") else JsonNull
        }
        start()
        core.connect()
        until { !ends && Core.state.value is Core.State.Starting }
        core.connect()
        until { ids() == listOf("taken", "over") }
        until { SavedTabsFile(file).read()?.session?.tabs?.map(Tab::id) == listOf("taken", "over") }
        Unit
    }

    /** Sync keeps the newer tabs, so a change that carries the date of the one before is undone. */
    @Test
    fun aChangeReachesSyncWithItsOwnDate() = runBlocking {
        val core = coreWith(webViewTabs(5, "a", "b"))
        start()
        core.connect()
        until { core.syncedIds() == listOf("a", "b") && file.exists() }
        delay(20)
        val before = System.currentTimeMillis()
        withContext(main) { TabStore.close("b") }
        until { core.syncedIds() == listOf("a") }
        val changed = core.calls("shell.setTabs").last { it.syncSession().tabs.size == 1 }.syncSession()
        assertTrue("${changed.updatedAt} is not after $before", changed.updatedAt!! >= before)
        // What does not change the tabs does not make them newer.
        withContext(main) { TabStore.setPlaying("a", true) }
        until { core.calls("shell.setTabs").last().getValue("tabs").jsonArray.single().jsonObject["isPlaying"] == JsonPrimitive(true) }
        assertEquals(changed.updatedAt, core.calls("shell.setTabs").last().syncSession().updatedAt)
    }

    /** Sync would close them on every device that shares its tabs. */
    @Test
    fun tabsThatAreTurnedOffAreNotClosed() = runBlocking {
        val core = coreWith(webViewTabs(5, "a", "b"))
        start()
        core.connect()
        until { core.syncedIds() == listOf("a", "b") }
        withContext(main) { Settings.values["enableMobileTabs"] = JsonPrimitive(false) }
        until { core.calls("shell.setTabs").last().getValue("tabs").jsonArray.size == 1 }
        assertEquals(listOf("a", "b"), core.syncedIds())
    }

    /** The user can go back to the WebView interface, and a new phone only gets its storage. */
    @Test
    fun theInterfaceThatRanLastHasTheTabs() = runBlocking {
        save(10, "own")
        val older = coreWith(webViewTabs(9, "web"))
        start()
        older.connect()
        val copy = until { older.calls("shell.saveTabs").lastOrNull() }
        assertEquals(listOf("own"), ids())
        assertEquals("own", copy.getValue("tabs").jsonArray.single().jsonObject.getValue("id").jsonPrimitive.content)
        until { SavedTabsFile(file).read()?.updatedAt == copy.getValue("updatedAt").jsonPrimitive.long }
        tabs.stop()

        save(10, "own")
        start()
        coreWith(webViewTabs(11, "web", "more")).connect()
        until { ids() == listOf("web", "more") }
        Unit
    }

    /** Android can end the app, or the user leave it, before the core has read the tabs of the other interface. */
    @Test
    fun aStartThatEndsEarlyDoesNotMakeItsTabsNewer() = runBlocking {
        save(10, "own")
        start()
        delay(400)
        withContext(main) { TabStore.flush() }
        delay(100)
        assertEquals(10L, SavedTabsFile(file).read()?.updatedAt)
        tabs.stop()

        start()
        coreWith(webViewTabs(11, "web", "more")).connect()
        until { ids() == listOf("web", "more") }
        Unit
    }

    /** Whether their videos start once they show is a setting of its own. */
    @Test
    fun pagesThatLoadInHiddenTabsAreUnseen() = runBlocking {
        save(10, "shown", "hidden", "other")
        Settings.values["startupBehavior"] = JsonPrimitive("loadAllTabs")
        start()
        withContext(main) {
            assertEquals(listOf(false, true, true), listOf("shown", "hidden", "other").map(TabStore::takeUnseen))
            TabStore.activate("hidden")
            TabStore.activate("shown")
            assertFalse(TabStore.takeUnseen("hidden"))
            TabStore.reload("hidden")
            TabStore.reload("shown")
            assertEquals(listOf(false, true), listOf("shown", "hidden").map(TabStore::takeUnseen))
            TabStore.unload("other")
            assertFalse(TabStore.takeUnseen("other"))
            TabStore.load("other")
            assertTrue(TabStore.takeUnseen("other"))
        }
    }

    /** A link can open the app, long before the core has read the tabs. */
    @Test
    fun aPageThatOpensWhileTheCoreStartsStays() = runBlocking {
        save(10, "own", "other")
        start()
        withContext(main) { TabStore.open("/playlists", newTab = true) }
        val opened = TabStore.session!!.activeTabId
        val core = coreWith(webViewTabs(11, "web", "more"))
        core.connect()
        until { ids()?.contains("web") }
        until { core.syncedIds()?.size == 3 }
        assertEquals(setOf("web", "more", opened), ids()?.toSet())
        assertEquals("/playlists", TabStore.session!!.active.entry.route)
        tabs.stop()

        save(10, "web")
        start()
        withContext(main) { TabStore.open("/playlists") }
        val next = coreWith(webViewTabs(11, "web", "more"))
        next.connect()
        until { next.syncedIds()?.size == 2 }
        assertEquals("/playlists", TabStore.session!!.active.entry.route)
        assertEquals("web", TabStore.session!!.activeTabId)
        tabs.stop()

        // A filter replaces the route of the page that stays open.
        SavedTabsFile(file).write(SavedTabs(TabSession(listOf(createTab("/search/cats", id = "web")), "web"), updatedAt = 10))
        start()
        withContext(main) { TabStore.replace("web", "/search/cats?type=channel") }
        val last = coreWith(webViewTabs(11, "web", "more"))
        last.connect()
        until { last.syncedIds()?.size == 2 }
        assertEquals("/search/cats?type=channel", TabStore.session!!.tab("web")!!.entry.route)
    }

    /** Sync would take the page from the devices that have it. */
    @Test
    fun aSyncedPageThatThisDeviceDoesNotHaveStaysUntilItShows() = runBlocking {
        save(10, "own")
        start()
        withContext(main) {
            val synced = listOf(SyncedTab("own", syncUrl("/history")), SyncedTab("other", syncUrl("/removed-videos"), "Removed Videos"))
            assertTrue(TabStore.applySynced(SyncedSession("mobile", 11, "own", synced), readTabs = null))
            assertEquals("/removed-videos", TabStore.session!!.tab("other")!!.entry.route)
            TabStore.activate("other")
            assertEquals("/home", TabStore.active!!.entry.route)
        }
    }

    /** The storage can be full for a while. */
    @Test
    fun tabsThatCouldNotBeSavedAreSavedLater() = runBlocking {
        save(10, "own")
        start()
        // The tabs are first written to a file of this name.
        val blocker = File("${file.path}.new").apply { resolve("folder").mkdirs() }
        withContext(main) { TabStore.open("/playlists") }
        delay(600)
        assertFalse("/playlists" in file.readText())
        blocker.deleteRecursively()
        withContext(main) { TabStore.flush() }
        until { "/playlists" in file.readText() }
        Unit
    }
}
