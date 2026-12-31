package org.opentubex.app.watch

import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CommentsTest {
    @Test
    fun `deleting into a picked mention removes all of it`() {
        val mentions = listOf(Mention("@someone", "UC1"))
        val before = TextFieldValue("Thanks @someone", TextRange(15))
        val after = TextFieldValue("Thanks @someon", TextRange(14))
        assertEquals(TextFieldValue("Thanks ", TextRange(7)), after.withWholeMentions(before, mentions))
    }

    @Test
    fun `deleting elsewhere only removes a letter`() {
        val mentions = listOf(Mention("@someone", "UC1"))
        val before = TextFieldValue("@someone hello", TextRange(14))
        val after = TextFieldValue("@someone hell", TextRange(13))
        assertEquals(after, after.withWholeMentions(before, mentions))
    }

    private val picked = listOf(Mention("@someone", "UC1"))
    private val whole = TextFieldValue("Hi @someone there", TextRange(3))

    @Test
    fun `forward delete and a selection that reaches into a mention remove all of it`() {
        assertEquals(TextFieldValue("Hi  there", TextRange(3)), TextFieldValue("Hi someone there", TextRange(3)).withWholeMentions(whole, picked))
        val selected = whole.copy(selection = TextRange(7, 14))
        assertEquals(TextFieldValue("Hi ere", TextRange(3)), TextFieldValue("Hi @somere", TextRange(7)).withWholeMentions(selected, picked))
    }

    @Test
    fun `the cursor rests beside a mention, not in it`() {
        fun moved(from: Int, to: Int) = whole.copy(selection = TextRange(to)).withWholeMentions(whole.copy(selection = TextRange(from)), picked).selection.start
        assertEquals(3, moved(from = 17, to = 5))
        assertEquals(11, moved(from = 17, to = 9))
        assertEquals(11, moved(from = 17, to = 11))
        // Steps from its edges cross it.
        assertEquals(11, moved(from = 3, to = 4))
        assertEquals(3, moved(from = 11, to = 10))
    }

    @Test
    fun `only a whole handle is a mention`() {
        assertEquals(listOf(0 to 8), mentionRanges("@someone. a@someone @someoneelse", picked).map { it.start to it.end })
        val both = picked + Mention("@someone.else", "UC2")
        assertEquals(listOf("UC2", "UC1"), mentionRanges("(@someone.else) @someone", both).map { it.mention.channelId })
    }

    @Test
    fun `a mention is typed up to the cursor only`() {
        fun typed(text: String) = TextFieldValue(text, TextRange(text.length)).typedMention(picked)
        assertEquals(TypedMention(3, "so"), typed("Hi @so"))
        assertNull(typed("Hi @\n"))
        assertNull(typed("Hi @someone"))
    }
}
