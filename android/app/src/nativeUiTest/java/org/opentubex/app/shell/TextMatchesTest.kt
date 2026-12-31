package org.opentubex.app.shell

import org.junit.Assert.assertEquals
import org.junit.Test
import org.opentubex.app.shell.find.findMatches

class TextMatchesTest {
    @Test
    fun findsTextWhateverItsCaseAndAccents() {
        assertEquals(listOf(0..3, 6..9), findMatches("Café, cafe", "CAFE"))
        assertEquals(listOf(0..5), findMatches("Straße", "strasse"))
    }

    @Test
    fun marksTheLettersOfTheOriginalText() {
        assertEquals(listOf(4..4), findMatches("The æon", "ae"))
        assertEquals(listOf(0..1, 2..3), findMatches("aaaa", "aa"))
        assertEquals(listOf(0..0, 4..4), findMatches("ß X s", "s"))
        assertEquals(emptyList<IntRange>(), findMatches("text", "  "))
    }
}
