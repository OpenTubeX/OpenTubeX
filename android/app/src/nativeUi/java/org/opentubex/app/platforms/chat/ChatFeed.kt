package org.opentubex.app.platforms.chat

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.util.UUID
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.decodeFromJsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.CoreTransport

/** @param reader names the panel, as one beside a fullscreen video shows the same chat as the page behind it */
@Serializable
private class ChatReader(val sessionId: String, val reader: String)

/** The messages of a chat, which the core sends as changes to the list that is here. New ones wait in the core while no panel shows them. */
@Stable
internal class ChatFeed(sessionId: String) {
    private val input = ChatReader(sessionId, UUID.randomUUID().toString())
    var messages: List<ChatMessage> by mutableStateOf(emptyList())
        private set

    /** Removed messages that the user asked to see. */
    val revealed = mutableStateMapOf<String, Unit>()

    /** Keeps the list current until it is cancelled, which stops the changes. */
    suspend fun run() {
        try {
            while (true) followUntilGap()
        } catch (error: CoreException) {
            // The page closed, or the core restarts and opens it again under another name.
            if (!error.isRestart) android.util.Log.w("TwitchChat", "The chat stopped: ${error.message}")
        } finally {
            Core.launch("twitchChat.close", input)
        }
    }

    /** Opens the chat and applies its changes, until one is missing. */
    private suspend fun followUntilGap() = coroutineScope {
        val changes = Channel<ChatChange>(Channel.UNLIMITED)
        // Listens before it opens, so that no change gets lost in between.
        val listener = launch(Dispatchers.Default, CoroutineStart.UNDISPATCHED) {
            CoreTransport.events.filter { it.name == "twitchChat.changes" }.collect { event ->
                val change = Core.json.decodeFromJsonElement<ChatChange>(event.data)
                if (change.sessionId == input.sessionId) changes.send(change)
            }
        }
        val opened = Core.call<ChatReader, OpenedChat>("twitchChat.open", input)
        messages = opened.messages
        var revision = opened.revision
        for (change in changes) {
            if (change.revision <= revision) continue
            if (change.revision != revision + 1) break
            revision = change.revision
            val before = messages
            messages = withContext(Dispatchers.Default) { change.applyTo(before) }
        }
        listener.cancel()
    }
}
