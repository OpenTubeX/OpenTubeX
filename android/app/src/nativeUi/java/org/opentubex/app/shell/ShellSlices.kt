package org.opentubex.app.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.encodeToJsonElement
import org.opentubex.app.core.Core

/** The value of a slice of the core while the caller is on screen, and [initial] until it arrives. */
@Composable
internal inline fun <reified Value> rememberSlice(name: String, initial: Value): Value =
    rememberRawSlice(name, JsonObject(emptyMap()), initial)

@Composable
internal inline fun <reified Input, reified Value> rememberSlice(name: String, input: Input, initial: Value): Value =
    // Inputs are compared by what they say, as callers create them anew each time.
    rememberRawSlice(name, Core.json.encodeToJsonElement(input), initial)

@Composable
internal inline fun <reified Value> rememberRawSlice(name: String, input: JsonElement, initial: Value): Value {
    val values = remember(name, input) { Core.decode<Value>(Core.sliceRaw(name, input)) }
    val value by values.collectAsStateWithLifecycle(initial)
    return value
}
