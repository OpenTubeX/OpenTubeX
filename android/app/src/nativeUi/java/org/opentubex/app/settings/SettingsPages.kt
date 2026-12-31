package org.opentubex.app.settings

import android.util.Log
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.floatOrNull
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t

/** Which rows, sections and tabs show and can change, see `settings.states` in src/nativeCore/api/settingsRows.js. */
@Immutable
@Serializable
internal class RowStates(
    val hidden: Set<String> = emptySet(),
    val disabled: Set<String> = emptySet(),
    val undescribed: Set<String> = emptySet(),
    val untipped: Set<String> = emptySet(),
    val unnoticed: Set<String> = emptySet(),
    val hiddenSections: Set<String> = emptySet(),
    val hiddenTabs: Set<String> = emptySet(),
)

@Serializable
internal data class StatesInput(val tabletLayout: Boolean, val systemReducedMotion: Boolean)

/** Texts with values, which take the place of a row's plain ones. */
@Immutable
@Serializable
internal class RowTexts(val label: String? = null, val description: String? = null, val tooltip: String? = null)

@Immutable
@Serializable
internal class SettingMarks(
    /** The settings that can sync right now, and whether they do. */
    val synced: Map<String, Boolean> = emptyMap(),
    val ofProfile: Set<String> = emptySet(),
    val profile: String = "",
    val hasOwnSettings: Boolean = false,
    val hasOwnData: Boolean = false,
)

@Immutable
@Serializable
internal class RowChoices(val value: JsonElement = JsonNull, val options: List<CoreOption> = emptyList())

@Immutable
@Serializable
internal class CoreOption(
    val value: JsonPrimitive,
    val label: String,
    val icon: String? = null,
    val swatch: String? = null,
    val disabled: Boolean = false,
    /** Chosen, and stays so. */
    val locked: Boolean = false,
)

@Serializable
internal data class RowInput(val row: String)

@Serializable
private class ChangeInput(val row: String, val setting: String?, val value: JsonElement)

@Serializable
private class PresetInput(val row: String, val preset: String)

@Serializable
private class ResetInput(val settings: List<String>, val row: String? = null)

@Serializable
private class SyncedInput(val settings: List<String>, val synced: Boolean)

@Serializable
private class SeenInput(val settings: List<String>?)

@Serializable
private class ShownInput(val shown: Boolean)

/**
 * What the core says about the rows. The last values stay for the life of the
 * process, so that the settings open with them. Main thread only.
 */
internal object SettingsPages {
    /** Null until the core has told which rows show. Nothing may show before that. */
    var states: RowStates? by mutableStateOf(null)
        private set
    var marks by mutableStateOf(SettingMarks())
        private set
    var presets: Map<String, String> by mutableStateOf(emptyMap())
        private set
    var defaults: Map<String, JsonElement> by mutableStateOf(emptyMap())
        private set
    /** Those that newer versions added and the user has not seen yet. */
    var newSettings: Set<String> by mutableStateOf(emptySet())
        private set
    private val texts = mutableStateMapOf<String, RowTexts>()

    fun texts(row: String): RowTexts? = texts[row]

    /** Keeps everything current for as long as the settings show. */
    suspend fun follow(input: StatesInput): Unit = coroutineScope {
        launch { if (defaults.isEmpty()) defaults = Core.call("settings.defaults") }
        collect(Core.slice<StatesInput, RowStates?>("settings.states", input)) { states = it }
        collect(Core.slice<SettingMarks?>("settings.marks")) { marks = it }
        collect(Core.slice<Set<String>?>("settings.newSettings")) { newSettings = it }
        collect(Core.slice<Map<String, String>?>("settings.presets")) { presets = it }
        collect(Core.slice<Map<String, RowTexts>?>("settings.texts")) { next ->
            texts.keys.retainAll(next.keys)
            texts.putAll(next)
        }
        Core.launch("settings.setShown", ShownInput(true))
        try {
            kotlinx.coroutines.awaitCancellation()
        } finally {
            Core.launch("settings.setShown", ShownInput(false))
        }
    }

    /** The core sends null until the part of it that knows the settings pages has loaded. */
    private fun <Value : Any> kotlinx.coroutines.CoroutineScope.collect(values: Flow<Value?>, use: (Value) -> Unit) {
        launch { values.collect { value -> if (value != null) withContext(Dispatchers.Main.immediate) { use(value) } } }
    }

    /** @param settings all of them without a list */
    fun markSeen(settings: List<String>? = null) = Core.launch("settings.markNewSettingsSeen", SeenInput(settings))

    fun isChanged(setting: String): Boolean {
        val default = defaults[setting] ?: return false
        return Settings.values[setting].let { it != null && it != default }
    }
}

/** The last values of slices, so that a page that opens again starts with them. Main thread only. */
@PublishedApi
internal object SliceCache {
    private const val SIZE = 48
    val values = object : LinkedHashMap<String, Any>(SIZE, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Any>) = size > SIZE
    }
}

/**
 * A slice of the core while its reader is on screen. It is null until the first value. The value of the last
 * [input] stays until that of the next arrives, so that a list keeps its place during a search or while it
 * loads more. A reader that shows something else with another input needs a `key` for it.
 */
@Composable
internal inline fun <reified Input, reified Value : Any> rememberSlice(name: String, input: Input): State<Value?> {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val encoded = remember(input) { Core.json.encodeToJsonElement(input) }
    val key = "$name $encoded"
    return produceState(SliceCache.values[key] as? Value, key, lifecycle) {
        value = SliceCache.values[key] as? Value ?: value
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            Core.decode<Value?>(Core.sliceRaw(name, encoded)).collect { next ->
                if (next != null) {
                    SliceCache.values[key] = next
                    value = next
                }
            }
        }
    }
}

@Serializable
internal object NoInput

@Composable
internal inline fun <reified Value : Any> rememberSlice(name: String): State<Value?> = rememberSlice<NoInput, Value>(name, NoInput)

/** Runs what a control does. A failure shows as a toast, and restores what the control showed. */
internal class SettingsActions(private val showError: (String) -> Unit) {
    /** Runs to its end even when the page closes. */
    fun run(onError: () -> Unit = {}, action: suspend () -> Unit) {
        Core.scope.launch(Dispatchers.Main.immediate) {
            try {
                action()
            } catch (error: CancellationException) {
                throw error
            } catch (error: CoreException) {
                onError()
                if (!error.isRestart) showError(error.message.orEmpty())
            } catch (error: Exception) {
                // Pickers and files fail in many ways, which the user has to hear about.
                Log.w("OpenTubeXSettings", "An action failed", error)
                onError()
                showError(error.message ?: error.toString())
            }
        }
    }

    /** Saves the value of a row, which shows at once. */
    fun change(row: SettingsRow, value: JsonElement) {
        val shown = row.settingId?.takeIf { !row.coreOptions && row.jsonKey == null && row.settingIds.isEmpty() }
        if (shown != null) Settings.show(shown, value)
        run({ if (shown != null) Settings.finish(shown, value, isSaved = false) }) {
            Core.call<ChangeInput, JsonElement>("settings.change", ChangeInput(row.id, row.settingId, value))
            if (shown != null) Settings.finish(shown, value, isSaved = true)
        }
    }

    fun change(row: SettingsRow, value: Boolean) = change(row, JsonPrimitive(value))

    /** Saves what was typed, and tells what was made of it, or throws why it can't be used. */
    suspend fun saveText(row: SettingsRow, text: String): String? =
        Core.call<ChangeInput, String?>("settings.change", ChangeInput(row.id, row.settingId, JsonPrimitive(text)))

    fun applyPreset(row: String, preset: String) = run { Core.call<PresetInput, JsonElement>("settings.applyPreset", PresetInput(row, preset)) }

    fun reset(settings: List<String>, row: String? = null) = run { Core.call<ResetInput, JsonElement>("settings.resetAll", ResetInput(settings, row)) }

    fun setSynced(settings: List<String>, synced: Boolean) = run { Core.call<SyncedInput, JsonElement>("settings.setSynced", SyncedInput(settings, synced)) }

    fun useShared(settings: List<String>) = run { Core.call<ResetInput, JsonElement>("settings.useShared", ResetInput(settings)) }
}

// --- What rows read

@Composable
internal fun rememberHidden(row: String): State<Boolean> = remember(row) { derivedStateOf { SettingsPages.states?.hidden?.contains(row) != false } }

@Composable
internal fun rememberDisabled(row: String): State<Boolean> = remember(row) { derivedStateOf { SettingsPages.states?.disabled?.contains(row) == true } }

/** The value of a setting as JSON, for controls that only compare it. */
@Composable
internal fun rememberValue(setting: String?): State<JsonElement> = remember(setting) { derivedStateOf { Settings.values[setting] ?: JsonNull } }

internal val JsonElement.text: String get() = (this as? JsonPrimitive)?.contentOrNull.orEmpty()
internal val JsonElement.number: Float? get() = (this as? JsonPrimitive)?.floatOrNull
internal val JsonElement.isOn: Boolean get() = (this as? JsonPrimitive)?.booleanOrNull == true

/** The setting whose dot a row shows. One that opens a page stands for the setting there, if that is the only one. */
internal val SettingsRow.dotSetting: String? get() = settingId ?: subpages.singleOrNull()?.sections?.singleOrNull()?.rows?.singleOrNull()?.settingId

internal val SettingsRow.isNew: Boolean get() = dotSetting in SettingsPages.newSettings

internal fun SettingsRow.label(): String = SettingsPages.texts(id)?.label ?: labelKey?.let { t(it) }.orEmpty()

internal fun SettingsRow.description(): String? {
    if (SettingsPages.states?.undescribed?.contains(id) == true) return null
    // Texts with values wait for those.
    return (SettingsPages.texts(id)?.description ?: descriptionKey?.let { t(it) }?.takeIf { '{' !in it })?.takeIf(String::isNotEmpty)
}

internal fun SettingsRow.tooltip(): String? {
    if (SettingsPages.states?.untipped?.contains(id) == true) return null
    return SettingsPages.texts(id)?.tooltip ?: tooltipKey?.let { t(it) }?.takeIf { '{' !in it }
}

internal fun SettingsTree.Option.name(): String = label ?: labelKey?.let { t(it) } ?: value.contentOrNull.orEmpty()
