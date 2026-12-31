package org.opentubex.app.shell

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.replaceStartText

/**
 * What the bars last showed, so that the next start draws them before the core
 * has loaded. The core's values replace it as they arrive.
 */
internal object ShellCache {
    private val values = ConcurrentHashMap<String, JsonElement>()
    private var file: File? = null
    private val writer = Dispatchers.IO.limitedParallelism(1)
    /** The next write to the file has yet to start. */
    private val isWriting = AtomicBoolean()

    /** Whether an earlier run left something to draw. */
    val isFilled: Boolean get() = values.isNotEmpty()

    fun restore(context: Context) {
        val saved = File(context.noBackupFilesDir, "native-ui-shell.json").also { file = it }
        if (saved.exists()) runCatching { values.putAll(Core.json.decodeFromString<Map<String, JsonElement>>(saved.readText())) }.onFailure { saved.delete() }
    }

    operator fun get(name: String): JsonElement? = values[name]

    /** Main thread only. */
    fun put(name: String, value: JsonElement) {
        if (values.put(name, value) == value) return
        val target = file ?: return
        if (isWriting.getAndSet(true)) return
        Core.scope.launch(writer) {
            // Together with what else changes until then.
            delay(1000)
            isWriting.set(false)
            target.replaceStartText(Core.json.encodeToString(values.toMap()))
        }
    }

    /** Applies what the user changed to a value that the core sends again only later. Main thread only. */
    inline fun <reified Value : Any> update(name: String, change: (Value) -> Value) {
        val value = get(name)?.let { runCatching { Core.json.decodeFromJsonElement<Value>(it) }.getOrNull() } ?: return
        put(name, Core.json.encodeToJsonElement(change(value)))
    }
}

/** @property isCurrent whether it comes from the core of this visit, and not from the cache, which can be outdated */
internal class CachedSlice<Value>(val value: Value, val isCurrent: Boolean)

/** Like [rememberSlice], but starts with the value of the last visit or run. */
@Composable
internal inline fun <reified Value : Any> rememberCachedSlice(name: String, initial: Value): CachedSlice<Value> {
    val cached = androidx.compose.runtime.remember(name) {
        ShellCache[name]?.let { runCatching { Core.json.decodeFromJsonElement<Value>(it) }.getOrNull() } ?: initial
    }
    val sent = rememberSlice<Value?>(name, null)
    val value = sent ?: cached
    // At once, so that what [ShellCache.update] changes from here on applies to it.
    if (sent != null) LaunchedEffect(value) { ShellCache.put(name, Core.json.encodeToJsonElement(value)) }
    return CachedSlice(value, isCurrent = sent != null)
}
