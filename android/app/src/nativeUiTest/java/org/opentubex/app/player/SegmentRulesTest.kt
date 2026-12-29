package org.opentubex.app.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.opentubex.app.player.sponsorblock.Segment
import org.opentubex.app.player.sponsorblock.SegmentRules

class SegmentRulesTest {
    private fun segment(uuid: String, start: Double, end: Double, behavior: Segment.Behavior = Segment.Behavior.AutoSkip, category: String = "sponsor", actionType: String = "skip") =
        Segment(uuid = uuid, category = category, actionType = actionType, startTime = start, endTime = end, behavior = behavior)

    private fun skip(segments: List<Segment>, position: Double, end: Double = 600.0, kept: Set<String> = emptySet()) = SegmentRules.skipFrom(segments, position, end, kept)

    @Test
    fun `segments that touch are skipped at once`() {
        val segments = listOf(segment("a", 10.0, 20.0), segment("b", 20.1, 30.0), segment("c", 31.0, 40.0))
        val skip = skip(segments, 10.0)
        assertEquals(30.0, skip!!.target, 0.0)
        assertEquals(listOf("a", "b"), skip.segments.map(Segment::uuid))
        assertNull("Nothing is in the way before the first one", skip(segments, 9.9))
        assertNull(skip(segments, 30.5))
    }

    @Test
    fun `only what the settings skip by themselves is skipped, and never what the viewer kept`() {
        val asks = segment("a", 10.0, 20.0, Segment.Behavior.PromptToSkip)
        val mute = segment("b", 10.0, 20.0, actionType = "mute")
        val skips = segment("c", 10.0, 20.0)
        assertNull(skip(listOf(asks, mute), 12.0))
        assertNull(skip(listOf(skips), 12.0, kept = setOf("c")))
        assertEquals("c", SegmentRules.nextAutomatic(listOf(asks, mute, skips), 5.0, emptySet())?.uuid)
    }

    @Test
    fun `a segment up to the end lets the video end`() {
        val outro = segment("a", 590.0, 599.5)
        assertEquals(600.0, skip(listOf(outro), 590.0)!!.target, 0.0)
        assertNull("The video ends by itself", skip(listOf(outro), 599.2))
    }

    @Test
    fun `the highlight is offered until playback is there`() {
        val highlight = segment("a", 100.0, 100.0, Segment.Behavior.PromptToSkip, category = "poi_highlight", actionType = "poi")
        assertEquals("a", SegmentRules.highlight(listOf(highlight), 10.0)?.uuid)
        assertNull(SegmentRules.highlight(listOf(highlight), 99.8))
    }

    @Test
    fun `the next video is offered once the content of this one is over`() {
        val early = segment("a", 100.0, 110.0, category = "outro")
        val last = segment("b", 560.0, 599.5, category = "outro")
        assertEquals("Nothing marks the end", 590.0, SegmentRules.upNextStart(600.0, emptyList(), listOf(early))!!, 0.0)
        assertEquals(560.0, SegmentRules.upNextStart(600.0, listOf(580.0), listOf(early, last))!!, 0.0)
        assertEquals(580.0, SegmentRules.upNextStart(600.0, listOf(580.0, 585.0), emptyList())!!, 0.0)
        assertNull(SegmentRules.upNextStart(8.0, emptyList(), emptyList()))
    }
}
