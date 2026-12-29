package org.opentubex.app.shell

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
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

    /** Whether an earlier run left something to draw. */
    val isFilled: Boolean get() = values.isNotEmpty()

    fun restore(context: Context) {
        val saved = File(context.noBackupFilesDir, "native-ui-shell.json").also { file = it }
        if (saved.exists()) runCatching { values.putAll(Core.json.decodeFromString<Map<String, JsonElement>>(saved.readText())) }.onFailure { saved.delete() }
    }

    operator fun get(name: String): JsonElement? = values[name]

    fun put(name: String, value: JsonElement) {
        if (values.put(name, value) == value) return
        val target = file ?: return
        synchronized(this) { target.replaceStartText(Core.json.encodeToString(values.toMap())) }
    }
}

/** Like [rememberSlice], but starts with the value of the last run. */
@Composable
internal inline fun <reified Value : Any> rememberCachedSlice(name: String, initial: Value): Value {
    val cached = androidx.compose.runtime.remember(name) {
        ShellCache[name]?.let { runCatching { Core.json.decodeFromJsonElement<Value>(it) }.getOrNull() } ?: initial
    }
    val value = rememberSlice(name, cached)
    if (value !== cached) LaunchedEffect(value) {
        delay(1000)
        withContext(Dispatchers.IO) { ShellCache.put(name, Core.json.encodeToJsonElement(value)) }
    }
    return value
}
