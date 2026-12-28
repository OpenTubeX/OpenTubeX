package org.opentubex.app.core

import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

class SettingsTest {
    @After
    fun clear() = Settings.values.clear()

    @Test
    fun wholeNumbersAreAlsoReadFromFractions() {
        Settings.values["fullscreenDockWidth"] = JsonPrimitive(412.67)
        assertEquals(413, Settings.get<Int>("fullscreenDockWidth", 0))
        Settings.values["fullscreenDockWidth"] = JsonPrimitive("a word")
        assertEquals(7, Settings.get<Int>("fullscreenDockWidth", 7))
    }
}
