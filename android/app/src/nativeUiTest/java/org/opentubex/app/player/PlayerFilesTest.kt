package org.opentubex.app.player

import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.opentubex.app.player.captions.CaptionStyle
import org.opentubex.app.player.captions.Cue
import org.opentubex.app.player.captions.CueList
import org.opentubex.app.player.captions.Span
import org.opentubex.app.player.controls.Storyboard

class PlayerFilesTest {
    @Test
    fun `reads the frames of a storyboard up to the end of the video`() {
        val storyboard = Storyboard.parse(
            """
            WEBVTT

            00:00:00.000 --> 00:00:05.000
            sheets/0.jpg#xywh=0,0,160,90

            00:05.000 --> 00:10.000
            https://example.com/1.jpg#xywh=160,90,160,90

            01:00:00.000 --> 01:00:05.000
            https://example.com/2.jpg#xywh=0,0,160,90
            """.trimIndent().replace("\n", "\r\n"),
            base = "https://media.example.com/video/storyboard.vtt", length = 10.0,
        )
        assertEquals(2, storyboard.frames.size)
        assertEquals("https://media.example.com/video/sheets/0.jpg", storyboard.at(0.0)?.sheet)
        val last = storyboard.at(500.0)!!
        assertEquals("https://example.com/1.jpg", last.sheet)
        assertEquals(IntOffset(160, 90), last.offset)
        assertEquals(IntSize(160, 90), last.size)
        assertNull(storyboard.at(-1.0))
        assertTrue(Storyboard.parse("Not found").frames.isEmpty())
    }

    @Test
    fun `finds captions that overlap, also behind long ones`() {
        fun cue(start: Double, end: Double, text: String) = Cue(start, end, listOf(Span(text)))
        val cues = CueList(listOf(cue(5.0, 6.0, "short"), cue(0.0, 100.0, "sign"), cue(50.0, 52.0, "late"), cue(51.0, 53.0, "later")))
        fun at(time: Double) = cues.at(time).map { it.spans.single().text }
        assertEquals(listOf("sign", "short"), at(5.5))
        assertEquals("A caption ends right before the next one", listOf("sign"), at(6.0))
        assertEquals(listOf("sign", "late", "later"), at(51.5))
        assertEquals(emptyList<String>(), at(100.0))
        assertEquals(emptyList<String>(), at(-1.0))
    }

    /** The setting syncs with other devices, which tell its versions apart by the names in it. */
    @Test
    fun `caption styles keep every name of the shared setting`() {
        val saved = """{"fontFamily":"PROPORTIONAL_SERIF","fontColor":"#ff0","fontOpacity":0.5,"fontScaleFactor":1.5,"backgroundColor":"","backgroundOpacity":null,"characterEdgeStyle":"OUTLINE","positionArea":"TOP_CENTER"}"""
        val style = CaptionStyle.parse(saved)
        assertEquals(Json.parseToJsonElement(saved), Json.parseToJsonElement(CaptionStyle.encode(style)))
        assertEquals(CaptionStyle(), CaptionStyle.parse("not a style"))
        assertEquals(4f, CaptionStyle.parse("""{"fontScaleFactor":99}""").fontScaleFactor)
        assertEquals(JsonNull, Json.parseToJsonElement(CaptionStyle.encode(CaptionStyle())).jsonObject["fontOpacity"])
    }
}
