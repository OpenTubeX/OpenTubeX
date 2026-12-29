package org.opentubex.app.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

class SettingsTest {
    @After
    fun clear() {
        Settings.values.clear()
        Core.disconnect()
    }

    @Test
    fun wholeNumbersAreAlsoReadFromFractions() {
        Settings.values["fullscreenDockWidth"] = JsonPrimitive(412.67)
        assertEquals(413, Settings.get<Int>("fullscreenDockWidth", 0))
        Settings.values["fullscreenDockWidth"] = JsonPrimitive("a word")
        assertEquals(7, Settings.get<Int>("fullscreenDockWidth", 7))
    }

    /** The core saved neither change, so the one in between must not stay on screen. */
    @Test
    fun changesThatFailLeaveTheSavedValue() = runBlocking {
        Settings.values["playNextVideo"] = JsonPrimitive(false)
        // They wait for the core, so all of them are on their way at once.
        Settings.update("playNextVideo", true)
        Settings.update("playNextVideo", false)
        Settings.update("neverSaved", 1)
        CoreTransport.connect { text ->
            CoreTransport.onMessage("""{"id":${CoreTransport.json.parseToJsonElement(text).jsonObject["id"]},"error":{"message":"The disk is full"}}""")
        }
        Core.mutableState.value = Core.State.Ready
        until { "neverSaved" !in Settings.values }
        assertEquals(JsonPrimitive(false), Settings.values["playNextVideo"])
    }

    @Test
    fun aChangeThatFailsLeavesTheOneSavedBefore() = runBlocking {
        Settings.values["defaultQuality"] = JsonPrimitive("720")
        Settings.update("defaultQuality", "1080")
        Settings.update("defaultQuality", "1440")
        CoreTransport.connect { text ->
            val message = CoreTransport.json.parseToJsonElement(text).jsonObject
            val answer = if ("1440" in text) "error" to """{"message":"The disk is full"}""" else "result" to "null"
            CoreTransport.onMessage("""{"id":${message["id"]},"${answer.first}":${answer.second}}""")
        }
        Core.mutableState.value = Core.State.Ready
        until { Settings.values["defaultQuality"] != JsonPrimitive("1440") }
        assertEquals(JsonPrimitive("1080"), Settings.values["defaultQuality"])
    }
}
