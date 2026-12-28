package org.opentubex.app.player.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.opentubex.app.player.engine.source.Soundtrack

class SoundtrackTest {
    @Test
    fun aShortVideoRepeatsUntilItsSoundEnds() {
        val parts = Soundtrack(videoUs = 4_000_000, audioUs = 10_000_000).parts()
        assertEquals(listOf(0L..4_000_000L, 4_000_000L..8_000_000L, 8_000_000L..10_000_000L), parts)
    }

    @Test
    fun filesOfAboutTheSameLengthPlayOnce() {
        assertNull(Soundtrack(videoUs = 10_000_000, audioUs = 10_400_000).parts())
        assertNull(Soundtrack(videoUs = 10_000_000, audioUs = 9_000_000).parts())
        assertNull("Too many parts", Soundtrack(videoUs = 1_000, audioUs = 3_600_000_000).parts())
        assertNull("Too many parts", Soundtrack(videoUs = 1_000_000, audioUs = 3_600_000_000).parts())
    }
}
