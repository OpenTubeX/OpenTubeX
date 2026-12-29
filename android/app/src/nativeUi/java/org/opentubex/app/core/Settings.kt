package org.opentubex.app.core

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import java.io.File
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.double
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonPrimitive

/**
 * The settings of the shared store. They are kept in a file as well, which only
 * serves the first frames of the next start; the core's values replace them.
 */
object Settings {
    val values = mutableStateMapOf<String, JsonElement>()
    private var file: File? = null

    /** Reads the last known settings, before the core has loaded. */
    fun restore(context: Context) {
        val saved = File(context.noBackupFilesDir, "native-ui-settings.json").also { file = it }
        if (!saved.exists()) return
        runCatching { CoreTransport.json.decodeFromString<Map<String, JsonElement>>(saved.readText()) }
            .onSuccess { replace(it, save = false) }
            .onFailure { saved.delete() }
    }

    internal fun replace(settings: Map<String, JsonElement>, save: Boolean = true) {
        synchronized(unconfirmed) {
            for ((id, setting) in unconfirmed) settings[id]?.let { setting.saved = it }
            // One step already, which repeats itself when another thread writes too. In a snapshot of its own that would throw.
            values.putAll(settings)
        }
        Snapshot.sendApplyNotifications()
        if (save) save()
    }

    @Synchronized
    private fun save() {
        val target = file ?: return
        target.replaceStartText(CoreTransport.json.encodeToString(values.toMap()))
    }

    inline fun <reified Value> get(id: String, default: Value): Value {
        val value = values[id]
        if (value == null || value is JsonNull) return default
        return runCatching {
            // JavaScript saves fractions too, such as the width of a dragged panel, which don't decode as whole numbers.
            if (default is Int) value.jsonPrimitive.double.roundToInt() as Value else CoreTransport.json.decodeFromJsonElement<Value>(value)
        }.getOrDefault(default)
    }

    inline fun <reified Value> flow(id: String, default: Value): Flow<Value> =
        snapshotFlow { get(id, default) }.distinctUntilChanged()

    /** Shows the new value at once. The core confirms it, or sends back the value that stays. */
    inline fun <reified Value> update(id: String, value: Value) = send(id, CoreTransport.json.encodeToJsonElement(value))

    /** What the core has of a setting that shows a newer value already. Null while it has none. */
    private class Unconfirmed(var saved: JsonElement?) {
        var updates = 0
    }

    private val unconfirmed = HashMap<String, Unconfirmed>()
    private val sending = Mutex()

    /** Shows a value that something else saves, which calls [finish] once the core has answered. */
    internal fun show(id: String, value: JsonElement) {
        synchronized(unconfirmed) {
            unconfirmed.getOrPut(id) { Unconfirmed(values[id]) }.updates++
            values[id] = value
        }
    }

    /** One after the other, as the last value of a quick series is the one that has to stay. */
    @PublishedApi
    internal fun send(id: String, value: JsonElement) {
        show(id, value)
        // Undispatched, so that they wait in the order in which they were made.
        Core.scope.launch(start = CoroutineStart.UNDISPATCHED) {
            sending.withLock {
                val isSaved = try {
                    withContext(Dispatchers.Default) { Core.callRaw("settings.update", CoreTransport.json.encodeToJsonElement(SettingUpdate(id, value))) }
                    true
                } catch (error: CoreException) {
                    false
                }
                finish(id, value, isSaved)
            }
        }
    }

    internal fun finish(id: String, value: JsonElement, isSaved: Boolean) {
        synchronized(unconfirmed) {
            val setting = unconfirmed.getValue(id)
            if (isSaved) setting.saved = value
            // A newer value shows until the core has answered that one.
            if (--setting.updates > 0) return
            unconfirmed.remove(id)
            if (isSaved) return
            val saved = setting.saved
            if (saved == null) values.remove(id) else values.put(id, saved)
        }
    }
}

@Serializable
class SettingUpdate(val id: String, val value: JsonElement)

/** Recomposes its reader only when this setting changes. */
@Composable
inline fun <reified Value> rememberSetting(id: String, default: Value): State<Value> =
    remember(id) { derivedStateOf { Settings.get(id, default) } }
