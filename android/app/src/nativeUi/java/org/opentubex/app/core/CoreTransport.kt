package org.opentubex.app.core

import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement

/** An error the core reported for a call. Its message is translated where the shared code translates it. */
class CoreException(message: String, val name: String = "Error", val code: String? = null) : Exception(message) {
    /** The core's page ended before it answered. Reads can run again, writes may have happened. */
    val isRestart get() = name == RESTARTED
    /** The page that the call was for closed meanwhile, see src/nativeCore/watch/sessions.js. */
    val isPageClosed get() = name == "WatchPageClosed"

    companion object {
        const val RESTARTED = "CoreRestarted"
    }
}

class CoreEvent(val name: String, val data: JsonElement)

/** Calls, results and events between the interface and the core's page. Safe to use from any thread. */
object CoreTransport {
    /** The event after which the IDs that the core gave its toasts and requests mean nothing anymore. */
    const val ENDED = "ended"

    val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

    @Serializable
    private class Failure(val message: String, val name: String = "Error", val code: String? = null)

    @Serializable
    private class Incoming(
        val id: Long? = null,
        val result: JsonElement = JsonNull,
        val error: Failure? = null,
        val event: String? = null,
        val data: JsonElement = JsonNull,
    )

    @Serializable
    private class SliceValue(val id: String, val value: JsonElement = JsonNull)

    @Serializable
    private class Outgoing(val id: Long, val method: String? = null, val input: JsonElement? = null, val cancel: Boolean? = null)

    private val nextId = AtomicLong(1)
    private val pending = ConcurrentHashMap<Long, CompletableDeferred<JsonElement>>()
    private val sender = MutableStateFlow<((String) -> Unit)?>(null)
    private val mutableConnections = MutableStateFlow(0)

    /** Counts the pages connected so far. */
    val connections: StateFlow<Int> = mutableConnections.asStateFlow()

    // Unlimited, so that a busy collector neither loses events nor holds up the others.
    private val eventFlow = MutableSharedFlow<CoreEvent>(extraBufferCapacity = Int.MAX_VALUE)
    val events: SharedFlow<CoreEvent> = eventFlow.asSharedFlow()

    /** Takes the values of open slices, which are most of what the core sends, by their IDs. Called on the port's thread. */
    internal val slices = ConcurrentHashMap<String, (JsonElement) -> Unit>()

    fun connect(send: (String) -> Unit) {
        sender.value = send
        mutableConnections.value++
    }

    /** The page ended. Its calls fail, and new ones wait for the next page. [ENDED] follows its last event. */
    fun disconnect() {
        sender.value = null
        eventFlow.tryEmit(CoreEvent(ENDED, JsonNull))
        for (id in pending.keys) {
            pending.remove(id)?.completeExceptionally(CoreException("The core restarted", CoreException.RESTARTED))
        }
    }

    fun onMessage(text: String) {
        val message = json.decodeFromString<Incoming>(text)
        if (message.event == "slice") {
            val slice = json.decodeFromJsonElement<SliceValue>(message.data)
            slices[slice.id]?.invoke(slice.value)
            return
        }
        if (message.event != null) {
            eventFlow.tryEmit(CoreEvent(message.event, message.data))
            return
        }
        val call = message.id?.let(pending::remove) ?: return
        if (message.error == null) call.complete(message.result)
        else call.completeExceptionally(CoreException(message.error.message, message.error.name, message.error.code))
    }

    /** Waits for a connected page. Cancelling the coroutine also stops the work in the core. */
    suspend fun call(method: String, input: JsonElement = JsonObject(emptyMap())): JsonElement {
        val send = sender.first { it != null }!!
        val id = nextId.getAndIncrement()
        val result = CompletableDeferred<JsonElement>()
        pending[id] = result
        try {
            send(encode(Outgoing(id, method, input)))
            // The page may have ended between reading the sender and registering the call.
            if (sender.value !== send) pending.remove(id)?.completeExceptionally(CoreException("The core restarted", CoreException.RESTARTED))
            return result.await()
        } catch (error: CancellationException) {
            if (pending.remove(id) != null) send(encode(Outgoing(id, cancel = true)))
            throw error
        }
    }

    /** A call that nobody waits for. Without a page, there is nothing to tell. */
    internal fun post(method: String, input: JsonElement) {
        sender.value?.invoke(encode(Outgoing(nextId.getAndIncrement(), method, input)))
    }

    private fun encode(message: Outgoing) = json.encodeToString(Outgoing.serializer(), message)
}
