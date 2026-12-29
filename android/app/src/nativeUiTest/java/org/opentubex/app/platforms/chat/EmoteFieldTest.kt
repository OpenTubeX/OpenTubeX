package org.opentubex.app.platforms.chat

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import org.junit.Assert.assertEquals
import org.junit.Test

class EmoteFieldTest {
    private val images = mapOf("Kappa" to "kappa.png", "LUL" to "lul.png")
    private val text = "Kappa hi LUL!"

    @Test
    fun `keeps a word as text until it is complete`() {
        assertEquals(emptyList<EmoteWord>(), emoteWords("hi Kappa", images, typingEnd = 8))
        assertEquals(listOf(EmoteWord(3, 8, "kappa.png")), emoteWords("hi Kappa ", images, typingEnd = 9))
        assertEquals(listOf(EmoteWord(0, 5, "kappa.png")), emoteWords(text, images, -1))
    }

    @Test
    fun `maps the caret around emotes`() {
        val emotes = emoteWords("a Kappa LUL b", images, -1)
        val shown = EmoteGaps(emotes, 6f).filter(AnnotatedString("a Kappa LUL b"))
        assertEquals("a \u00A0 \u00A0 b", shown.text.text)
        val offsets = shown.offsetMapping
        for (index in 0..shown.text.length) assertEquals(index, offsets.originalToTransformed(offsets.transformedToOriginal(index)))
        assertEquals(listOf(0, 1, 2, 7, 8, 11, 12, 13), (0..shown.text.length).map(offsets::transformedToOriginal))
        assertEquals("a caret inside an emote goes behind it", 3, offsets.originalToTransformed(4))
    }

    @Test
    fun `deletes an emote as a whole`() {
        val before = "hi Kappa you"
        val emotes = emoteWords(before, images, -1)
        assertEquals(TextFieldValue("hi  you", TextRange(3)), withoutHalfEmotes(before, TextFieldValue("hi Kapp you", TextRange(7)), emotes))
        val other = TextFieldValue("hi Kappa yo", TextRange(11))
        assertEquals(other, withoutHalfEmotes(before, other, emotes))
    }
}
