package org.opentubex.app.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.opentubex.app.shell.keys.KeyPress
import org.opentubex.app.shell.keys.SequenceMatch
import org.opentubex.app.shell.keys.hintLabels
import org.opentubex.app.shell.keys.matchSequence

class KeyboardTest {
    @Test
    fun matchesShortcutsInAnySpelling() {
        val press = KeyPress("t", "t", ctrl = true, shift = true)
        assertTrue(press.matches("Shift+Ctrl+T"))
        assertTrue(press.matches("ctrl+shift+T"))
        assertFalse(press.matches("ctrl+T"))
        assertFalse(press.matches("shift+T"))
        assertFalse(press.matches(""))
    }

    @Test
    fun keepsShortcutsOnOtherLayouts() {
        // The key of Q types an A on a French keyboard.
        assertTrue(KeyPress("a", "q", ctrl = true).matches("ctrl+q"))
        assertTrue(KeyPress("a", "q", ctrl = true).matches("ctrl+a"))
    }

    @Test
    fun impliesShiftForSymbolsThatNeedIt() {
        assertTrue(KeyPress("?", shift = true).matches("shift+?"))
        assertTrue(KeyPress("<", shift = true).matches("<"))
        assertFalse(KeyPress("?").matches("shift+?"))
        assertTrue(KeyPress("plus", ctrl = true, shift = true).matches("ctrl+plus"))
    }

    @Test
    fun matchesRangesOfDigits() {
        assertTrue(KeyPress("4", "4", ctrl = true).matches("ctrl+1-9"))
        assertFalse(KeyPress("0", "0", ctrl = true).matches("ctrl+1-9"))
        assertFalse(KeyPress("arrowup", ctrl = true).matches("ctrl+1-9"))
    }

    @Test
    fun followsSequences() {
        val g = KeyPress("g", "g")
        assertEquals(SequenceMatch.Prefix, matchSequence(listOf(g), "g g"))
        assertEquals(SequenceMatch.Complete, matchSequence(listOf(g, g), "g g"))
        assertNull(matchSequence(listOf(g, KeyPress("y", "y")), "g g"))
        assertNull(matchSequence(listOf(g, g), "g"))
    }

    @Test
    fun givesHintsThatNoneIsTheStartOfAnother() {
        assertEquals(listOf("s", "a", "d"), hintLabels(3))
        val labels = hintLabels(20)
        assertEquals(20, labels.toSet().size)
        assertTrue(labels.all { it.length == 2 })
        assertTrue(labels.zipWithNext().all { (one, next) -> one[0] != next[0] })
    }
}
