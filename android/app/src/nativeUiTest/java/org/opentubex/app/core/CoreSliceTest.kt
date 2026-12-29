package org.opentubex.app.core

import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

class CoreSliceTest {
    @After
    fun disconnect() = Core.disconnect()

    /** A page of the core that gets [onCall] for each method, with the ID of the slice that it is about. */
    private fun connect(answers: Boolean = true, onCall: (method: String, slice: String) -> Unit) = CoreTransport.connect { text ->
        val message = CoreTransport.json.parseToJsonElement(text).jsonObject
        val method = message["method"]?.jsonPrimitive?.content ?: return@connect
        onCall(method, message.getValue("input").jsonObject.getValue("id").jsonPrimitive.content)
        if (answers) CoreTransport.onMessage("""{"id":${message["id"]},"result":null}""")
    }

    private fun sendValue(slice: String, value: Int) = CoreTransport.onMessage("""{"event":"slice","data":{"id":"$slice","value":$value}}""")

    /** A page that misses the only value of a slice would load forever. */
    @Test
    fun theFirstValueIsNotLostWhenTheCoreAnswersAtOnce() = runBlocking {
        connect { method, slice -> if (method == "slice.open") sendValue(slice, 1) }
        Core.generation.value = 1
        // A race loses only a few values.
        val lost = (1..50).sumOf {
            List(20) { async(Dispatchers.Default) { withTimeoutOrNull(1_000) { Core.sliceRaw("test").first() } } }.awaitAll().count { it == null }
        }
        assertEquals(0, lost)
    }

    /** What the core opens after the slice has closed would stay open for good. */
    @Test
    fun aSliceThatClosesWhileItOpensIsNotOpenedAfterwards() = runBlocking {
        val closed = ConcurrentHashMap.newKeySet<String>()
        val late = ConcurrentHashMap.newKeySet<String>()
        connect { method, slice -> if (method == "slice.close") closed += slice else if (slice in closed) late += slice }
        Core.generation.value = 1
        // A race leaves only a few slices open.
        repeat(100) { round ->
            List(50) { index ->
                val collector = Core.scope.launch { Core.sliceRaw("test").collect {} }
                launch(Dispatchers.Default) {
                    val end = System.nanoTime() + (round * 50 + index) % 200 * 1_000
                    while (System.nanoTime() < end) Thread.onSpinWait()
                    collector.cancelAndJoin()
                }
            }.forEach { it.join() }
        }
        assertEquals(emptySet<String>(), late)
    }

    /** Android ends the page at any moment, and an uncaught error ends the app. */
    @Test
    fun aSliceGoesOnWithTheNextPageOfTheCore() = runBlocking {
        val opened = CompletableDeferred<Unit>()
        connect(answers = false) { _, _ -> opened.complete(Unit) }
        Core.generation.value = 1
        val value = CompletableDeferred<Int>()
        val collector = Core.scope.launch { Core.slice<Int>("test").collect(value::complete) }
        withTimeout(5_000) { opened.await() }
        Core.disconnect()
        connect { method, slice -> if (method == "slice.open") sendValue(slice, 2) }
        Core.generation.value = 2
        assertEquals(2, withTimeoutOrNull(5_000) { value.await() })
        collector.cancelAndJoin()
    }

    /** The main thread is busy with frames most of the time while a page opens. */
    @Test
    fun aBusyCollectorNeitherHoldsUpTheOthersNorLosesEvents() = runBlocking {
        val isFree = CompletableDeferred<Unit>()
        val seen = Channel<Int>(Channel.UNLIMITED)
        val busy = launch(start = CoroutineStart.UNDISPATCHED) {
            CoreTransport.events.collect {
                isFree.await()
                seen.send((it.data as JsonPrimitive).content.toInt())
            }
        }
        val other = async(start = CoroutineStart.UNDISPATCHED) { CoreTransport.events.take(40).toList().size }
        for (number in 1..40) CoreTransport.onMessage("""{"event":"test","data":$number}""")
        assertEquals(40, withTimeoutOrNull(5_000) { other.await() })
        isFree.complete(Unit)
        assertEquals((1..40).toList(), withTimeout(5_000) { List(40) { seen.receive() } })
        busy.cancelAndJoin()
    }

    /** An update can change the shape of what the last run saved, and the page would load forever. */
    @Test
    fun anUnreadableValueDoesNotKeepLaterOnesAway() = runBlocking {
        val saved = Core.json.parseToJsonElement("""{"list":"an older shape"}""")
        val live = Core.json.parseToJsonElement("""{"list":["new"]}""")
        assertEquals(mapOf("list" to listOf("new")), withTimeout(5_000) { Core.decode<Map<String, List<String>>>(flowOf(saved, live)).first() })
    }
}
