package org.opentubex.app.platforms.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class ChatChangeTest {
    private fun messages(vararg ids: String) = ids.map { ChatMessage(it) }
    private fun List<ChatMessage>.ids() = map(ChatMessage::id)

    @Test
    fun oldMessagesLeaveAndNewOnesFollow() {
        val change = ChatChange("s", 1, add = messages("d", "e"), drop = 2)
        assertEquals(listOf("c", "d", "e"), change.applyTo(messages("a", "b", "c")).ids())
    }

    @Test
    fun changedMessagesStayInTheirPlace() {
        val change = ChatChange("s", 1, update = listOf(ChatMessage("b", isDeleted = true)))
        val result = change.applyTo(messages("a", "b", "c"))
        assertEquals(listOf("a", "b", "c"), result.ids())
        assertEquals(listOf(false, true, false), result.map(ChatMessage::isDeleted))
    }

    /** Such as when the messages from before the chat opened arrive after the first live ones. */
    @Test
    fun anOrderPutsMessagesBeforeKnownOnes() {
        val change = ChatChange("s", 1, add = messages("x", "y"), update = listOf(ChatMessage("a", isDeleted = true)), order = listOf("x", "a", "y"))
        val result = change.applyTo(messages("a", "b"))
        assertEquals(listOf("x", "a", "y"), result.ids())
        assertEquals(true, result[1].isDeleted)
    }
}
