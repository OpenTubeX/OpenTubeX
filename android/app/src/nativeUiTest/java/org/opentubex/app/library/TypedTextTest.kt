package org.opentubex.app.library

import org.junit.Assert.assertEquals
import org.junit.Test

/** Fields whose text the core keeps too must not lose keys that were typed before its answer. */
class TypedTextTest {
    private val sent = ArrayList<String>()
    private val text = TypedText("") { sent += it }

    @Test
    fun ignoresAnswersToEarlierKeys() {
        text.type("a")
        text.type("ab")
        text.follow("a")
        assertEquals("ab", text.value)
        text.follow("ab")
        assertEquals("ab", text.value)
        assertEquals(listOf("a", "ab"), sent)
    }

    @Test
    fun takesOverWhatChangedElsewhere() {
        text.type("ab")
        text.follow("ab")
        // Such as when following the address in the field emptied it.
        text.follow("")
        assertEquals("", text.value)
        assertEquals(listOf("ab"), sent)
    }
}
