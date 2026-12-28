package org.opentubex.app.player.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.opentubex.app.player.engine.sabr.CaptionCue
import org.opentubex.app.player.engine.sabr.SabrLiveCaptions
import org.opentubex.app.player.engine.sabr.SabrLiveHead
import org.opentubex.app.player.engine.sabr.SabrLiveWindow

/** The cases of tests/unit/sabr-live-window.test.mjs. */
class SabrLiveTest {
    private val start = 1_800_000_000_000L

    /** Five-second segments: 1000 is the newest, and a 500-second window is seekable. */
    private fun head(number: Int, receivedAtMs: Long = start) =
        SabrLiveHead(number, 5_000_000L + (number - 1000) * 5000, (number - 100) * 5000L, (number - 4) * 5000L, receivedAtMs)

    private fun window(head: SabrLiveHead = head(1000)) = SabrLiveWindow(head, 5000.0)

    @Test
    fun `spans the seekable segments and starts where YouTube does`() {
        val window = window()
        assertEquals(4_980_000.0, window.liveEdgeMs(start), 0.0)
        assertEquals(4_500_000.0, window.startMs(start), 0.0)
        assertEquals(1000, window.lastSequenceNumber(start))
    }

    @Test
    fun `stays a segment behind the newest one that SABR delivers`() {
        assertEquals(4_985_000.0, window(head(1000).copy(maxSeekableTimeMs = 4_990_000, minSeekableTimeMs = 4_985_000)).liveEdgeMs(start), 0.0)
        // Without older segments, playback starts with the oldest one.
        assertEquals(4_990_000.0, window(head(1000).copy(maxSeekableTimeMs = 4_990_000, minSeekableTimeMs = 4_990_000)).liveEdgeMs(start), 0.0)
    }

    @Test
    fun `follows reported heads and expects few segments without them`() {
        val window = window()
        assertTrue(window.onHead(head(1002, start + 10_000)))
        assertEquals(1002, window.lastSequenceNumber(start + 10_000))
        assertEquals(4_990_000.0, window.liveEdgeMs(start + 10_000), 0.0)
        assertFalse("A head reported late does not move the window back", window.onHead(head(1001, start + 11_000)))
        assertEquals(4_510_000.0, window.startMs(start + 11_000), 0.0)

        assertFalse(window.takeHeadRefresh(start + 25_000))
        assertEquals(1005, window.lastSequenceNumber(start + 30_000))
        assertTrue("Nothing reports the head of a paused stream", window.takeHeadRefresh(start + 30_000))
        assertFalse(window.takeHeadRefresh(start + 31_000))
        assertTrue(window.onHead(head(1006, start + 30_000)))
        assertEquals(1006, window.lastSequenceNumber(start + 31_000))
        assertFalse(window.takeHeadRefresh(start + 31_000))
    }

    private fun box(type: String, payload: ByteArray) =
        java.nio.ByteBuffer.allocate(8 + payload.size).putInt(8 + payload.size).put(type.toByteArray()).put(payload).array()

    @Test
    fun `captions land on the media timeline of their segment`() {
        // MPEGTS is 200240.5 seconds at 90 kHz, beyond the 33-bit range that HLS wraps at.
        val document = "WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00.000,MPEGTS:18021645000\nKind: captions\n\n" +
            "00:00:00.000 --> 00:00:00.300\nfirst placeholder\n\n1\n00:00:00.350 --> 00:00:02.100 align:start position:0%\nsecond\nplaceholder\n"
        val segment = box("ftyp", ByteArray(16)) + box("moov", ByteArray(0)) + box("moof", ByteArray(0)) + box("mdat", document.toByteArray())
        val expected = listOf(
            CaptionCue(200_240_500, 200_240_800, "first placeholder"),
            CaptionCue(200_240_850, 200_242_600, "second\nplaceholder", "align:start position:0%"),
        )
        assertEquals(expected, SabrLiveCaptions.parse(segment, 200_240_000))
        // A server that wraps the timestamp means the same time.
        val wrapped = document.replace("18021645000", "${18_021_645_000 % (1L shl 33)}")
        assertEquals(expected, SabrLiveCaptions.parse(box("mdat", wrapped.toByteArray()), 200_240_000))

        assertEquals(emptyList<CaptionCue>(), SabrLiveCaptions.parse(box("moof", ByteArray(0)) + box("mdat", ByteArray(0)), 0))
        assertEquals(emptyList<CaptionCue>(), SabrLiveCaptions.parse(ByteArray(0), 0))
        assertThrows(IllegalArgumentException::class.java) { SabrLiveCaptions.parse(segment.copyOf(segment.size - 1), 0) }
    }
}
