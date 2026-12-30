package org.opentubex.app

import androidx.test.filters.LargeTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.TestSyncServer.Companion.text
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.shell.SettingsTarget
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.tabs.TabStore

/** Sync between this phone and a laptop, which is what the test does on the server. */
@LargeTest
class SyncTest {
    @get:Rule internal val app = NativeApp()

    @Test
    fun devicesGetTheDataOfEachOtherAndTheServerCannotReadIt() {
        val server = TestSyncServer(app)
        app.launch()
        app.library.addHistory(app.library.videos(1, "Phone video"))
        app.library.addPlaylist("Phone list", app.library.videos(2, "Listed video"))
        app.library.addSubscriptions(mapOf("UC0000000000000000000001" to "Phone channel"))
        server.signIn()

        for ((collection, name) in mapOf("history" to "Phone video 1", "playlists" to "Phone list", "subscriptions" to "Phone channel")) {
            assertTrue("$collection has $name", name in server.document(collection).toString())
        }
        val sent = app.network.requests.filter { it.url.startsWith(TestSyncServer.URL) }.joinToString { "${it.url} ${it.headers} ${it.body}" }
        for (private in listOf("Phone video", "sample00001", "Phone list", "Phone channel", "UC0000000000000000000001", TestSyncServer.PASSPHRASE)) {
            assertTrue("The server got $private", private !in sent)
        }

        // The laptop goes on, and the phone hears of it by itself.
        server.addCopy("history", "sample00001" to "laptop00001", "Phone video 1" to "Laptop video")
        server.addCopy("subscriptions", "UC0000000000000000000001" to "UC0000000000000000000002", "Phone channel" to "Laptop channel")
        onMain { SettingsWindow.close() }
        awaitLaptop()
        app.restart()
        awaitLaptop()

        // It is still signed in, and sends nothing but what is new.
        app.dismissToasts()
        server.uploads.clear()
        app.library.addHistory(listOf(TestLibrary.Video("sample00009", "Later video")))
        onMain { SettingsWindow.open(SettingsTarget(section = "sync")) }
        app.screen.scrollTo(label("Settings.Sync Settings.Sync Now"))
        app.screen.click(label("Settings.Sync Settings.Sync Now"))
        waitUntil("The new video is synced") { "Later video" in server.document("history").toString() }
        assertTrue("Laptop video" in server.document("history").toString())
        assertTrue("${server.uploads}", "subscriptions" !in server.uploads && "playlists" !in server.uploads)
    }

    private fun awaitLaptop() {
        app.open("/history")
        app.screen.waitFor("Laptop video")
        app.screen.waitFor("Phone video 1")
        val saved = app.library.saved("profiles").toString()
        assertTrue(saved, "Laptop channel" in saved && "Phone channel" in saved)
    }

    @Test
    fun signingOutAnotherDeviceDeletesItsTabsAndKeepsThoseOfThePhone() {
        val server = TestSyncServer(app)
        server.addDevice("laptop-login", LAPTOP, "Sample laptop")
        server.put("sessionsV2", buildJsonObject {
            put("version", 1)
            put("mode", "separate")
            putJsonObject("devices") {
                putJsonObject(LAPTOP) {
                    put("platform", "desktop")
                    putJsonArray("sessions") {
                        addJsonObject {
                            put("sessionId", "laptop-window")
                            put("updatedAt", System.currentTimeMillis())
                            put("activeTabId", "laptop-tab")
                            putJsonArray("tabs") { addJsonObject { put("id", "laptop-tab"); put("url", "app://bundle/index.html#/history"); put("title", "Tab of the laptop") } }
                        }
                    }
                }
            }
            putJsonArray("shared") {}
        })
        app.launch()
        val tabs = onMain { TabStore.session!!.tabs.map { it.id } }
        server.signIn()
        assertEquals(setOf(LAPTOP, server.phoneId), server.devicesWithTabs())

        app.screen.scrollTo("Sample laptop")
        val button = label("Settings.Sync Settings.Revoke Session")
        // Every device has such a button. That of the phone, which comes first, is above the name of the laptop.
        val isOfLaptop = { found: Screen.Element -> app.screen.elements().none { it.isNamed("Sample laptop") && it.bounds.top > found.bounds.top } }
        app.screen.scrollTo(button, within = isOfLaptop)
        app.screen.click(button, within = isOfLaptop)
        app.screen.click(label("Settings.Sync Settings.Confirm Revoke Session"))
        waitUntil("The laptop is signed out") { server.devices.none { it.deviceId == LAPTOP } }
        app.screen.waitUntilGone("Sample laptop")
        assertEquals(setOf(server.phoneId), server.devicesWithTabs())
        assertEquals(tabs, onMain { TabStore.session!!.tabs.map { it.id } })
    }

    private fun TestSyncServer.devicesWithTabs() = document("sessionsV2")!!.jsonObject["devices"]!!.jsonObject.filterValues { it.jsonObject["sessions"]!!.jsonArray.isNotEmpty() }.keys

    @Test
    fun videoGoesOnAtItsPositionOnAnotherDeviceAndBack() {
        val server = TestSyncServer(app)
        server.addDevice("laptop-login", LAPTOP, "Sample laptop")
        val route = app.player.addDownload(title = "Shared video")
        app.launch()
        server.signIn()
        onMain { SettingsWindow.close() }
        app.open(route)
        app.player.awaitPlaying()
        // A slow device would only find the button after the last seconds of the video, when it plays it again.
        onMain { WatchSessions.player.pause() }
        app.player.awaitPaused()
        app.player.seekTo(20.0)
        val position = app.player.position

        // Its name goes on with the number of tabs.
        app.screen.tap(app.screen.waitFor("The tab organizer's button") { it.label?.startsWith("${label("Tab Organizer.Title")}:") == true }.center)
        // The tab on screen is selected, which makes it no button for a screen reader.
        val tab = app.screen.waitForRest("Shared video").center
        app.screen.drag(tab, tab)
        app.screen.click(label("Settings.Sync Settings.Open On Device"))
        app.screen.click("Sample laptop")
        waitUntil("The video is sent") { server.sentEvents.isNotEmpty() }
        val sent = server.sentEvents.single()
        assertEquals("localvideo1", sent.text("videoId"))
        assertEquals(LAPTOP, sent.text("recipient"))
        assertEquals(position, sent.text("position").toDouble(), 1.0)

        // The laptop sends it back from another place. What the history knows of it is older.
        server.send(JsonObject(sent + buildJsonObject {
            put("recipient", server.phoneId)
            put("position", 8)
            put("expiresAt", System.currentTimeMillis() + 3_600_000)
        }))
        waitUntil("The video arrives") { TabStore.session!!.tabs.any { "timestamp=8" in it.entry.route } }
    }

    private companion object {
        /** IDs are 16 random bytes. */
        const val LAPTOP = "BAQEBAQEBAQEBAQEBAQEBA"
    }
}
