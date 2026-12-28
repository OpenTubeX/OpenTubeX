package org.opentubex.app.core

import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Answers the interface in place of the core's page. A page that calls [Core.disconnect] in [answer] ends without one. */
internal class FakeCore(private val answer: (method: String, input: JsonObject) -> JsonElement = { _, _ -> JsonNull }) {
    class Call(val method: String, val input: JsonObject)

    private val calls = CopyOnWriteArrayList<Call>()

    fun calls(method: String): List<JsonObject> = calls.filter { it.method == method }.map(Call::input)

    fun connect() {
        CoreTransport.connect { text ->
            val message = CoreTransport.json.parseToJsonElement(text).jsonObject
            val method = message["method"]?.jsonPrimitive?.content ?: return@connect
            val input = message.getValue("input").jsonObject
            calls += Call(method, input)
            CoreTransport.onMessage("""{"id":${message["id"]},"result":${answer(method, input)}}""")
        }
        Core.mutableState.value = Core.State.Ready
    }
}

/** Waits for something that nothing announces. */
internal suspend fun <Value : Any> until(check: () -> Value?): Value = withTimeout(10_000) {
    while (true) check().takeUnless { it == false }?.let { return@withTimeout it } ?: delay(5)
    @Suppress("UNREACHABLE_CODE") error("Never")
}
