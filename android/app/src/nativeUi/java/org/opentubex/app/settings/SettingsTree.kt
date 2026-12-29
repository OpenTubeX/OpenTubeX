package org.opentubex.app.settings

import android.content.Context
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromStream
import org.opentubex.app.R

/**
 * All settings with their texts and controls, as _scripts/android/settingsTree.mjs
 * writes them. Which rows show and what they hold comes from the core.
 */
@Immutable
@Serializable
internal class SettingsTree(val categories: List<Category>) {
    @Immutable
    @Serializable
    class Category(
        val id: String,
        val titleKey: String,
        val descriptionKey: String? = null,
        val icon: String,
        val hue: Float,
        val group: Int,
        val tabs: List<Tab>,
    )

    @Immutable
    @Serializable
    class Tab(val id: String, val labelKey: String? = null, val icon: String? = null, val sections: List<Section>)

    @Immutable
    @Serializable
    class Section(
        val id: String,
        val titleKey: String? = null,
        val titleSuffixKey: String? = null,
        val icon: String? = null,
        val hideTitle: Boolean = false,
        val introKeys: List<String> = emptyList(),
        val hintKeys: List<String> = emptyList(),
        val noticeKeys: List<String> = emptyList(),
        val relatedSettingsTopic: String? = null,
        val rows: List<Row> = emptyList(),
    )

    @Immutable
    @Serializable
    class Subpage(val id: String, val titleKey: String, val icon: String? = null, val sections: List<Section> = emptyList())

    @Immutable
    @Serializable
    data class Row(
        val id: String,
        val control: String,
        val settingId: String? = null,
        val settingIds: List<String> = emptyList(),
        /** The field of a setting that holds JSON. */
        val jsonKey: String? = null,
        val labelKey: String? = null,
        val descriptionKey: String? = null,
        val tooltipKey: String? = null,
        val icon: String? = null,
        val iconFromOption: Boolean = false,
        val advanced: Boolean = false,
        val groupTitleKey: String? = null,
        val groupTitle: String? = null,
        val groupTooltipKey: String? = null,
        val options: List<Option> = emptyList(),
        /** The core lists the options, see [rememberChoices]. */
        val coreOptions: Boolean = false,
        val optionsSameAs: String? = null,
        val searchable: Boolean = false,
        val emptyLabelKey: String? = null,
        val min: Float = 0f,
        val max: Float = 0f,
        val step: Float = 1f,
        val unit: String = "",
        val displayFactor: Float = 1f,
        val minValueLabelKey: String? = null,
        val placeholder: String? = null,
        val placeholderKey: String? = null,
        val supportingTextKey: String? = null,
        val commitOn: String? = null,
        val maxLength: Int = Int.MAX_VALUE,
        val minInputLength: Int = 0,
        val suggestions: List<String> = emptyList(),
        val inverted: Boolean = false,
        /** The choice of a preset that counts as unchanged. */
        val defaultPreset: String = "off",
        /** Whether the settings that it changes have rows beside it, which have their sync marks. */
        val syncsElsewhere: Boolean = false,
        /** The row of its subpage whose sync mark also shows beside this button. */
        val marksOf: String? = null,
        /** What its sync mark does, for something else than a setting. */
        val enableSyncLabelKey: String? = null,
        val disableSyncLabelKey: String? = null,
        /** Whether it changes, resets and syncs without marks, as in the WebView interface. */
        val unmarked: Boolean = false,
        val showTagsSetting: String? = null,
        val href: String? = null,
        val buttonLabelKey: String? = null,
        val hintKey: String? = null,
        /** Follows the text of a row that only tells something. */
        val warningKey: String? = null,
        val disabledTextKey: String? = null,
        val skipLabelKey: String? = null,
        val relatedSettingsTopicAfter: String? = null,
        val placement: String? = null,
        val performanceImpact: PerformanceImpact? = null,
        val chips: List<HideChip> = emptyList(),
        val buttons: List<ActionButton> = emptyList(),
        val exportFormats: List<ExportFormat> = emptyList(),
        val details: List<Row> = emptyList(),
        val subpages: List<Subpage> = emptyList(),
    ) {
        /** The settings that its marks and its reset are about. */
        val settings: List<String> get() = settingIds.ifEmpty { listOfNotNull(settingId) }
    }

    @Immutable
    @Serializable
    class Option(
        val value: JsonPrimitive,
        val label: String? = null,
        val labelKey: String? = null,
        val icon: String? = null,
        val groupLabelKey: String? = null,
        val swatch: String? = null,
    )

    @Immutable
    @Serializable
    class PerformanceImpact(val level: String, val resources: List<String> = emptyList())

    @Immutable
    @Serializable
    class HideChip(val settingId: String, val labelKey: String, val shortLabelKey: String? = null, val tooltipKey: String? = null)

    @Immutable
    @Serializable
    class ActionButton(
        val labelKey: String,
        val accessibleLabelKey: String? = null,
        val icon: String? = null,
        val variant: String? = null,
        val theme: String? = null,
        val confirm: Confirmation? = null,
    )

    @Immutable
    @Serializable
    class Confirmation(val labelKey: String, val effectKeys: List<String> = emptyList(), val confirmKey: String)

    @Immutable
    @Serializable
    class ExportFormat(val value: String, val labelKey: String, val suffix: String = "", val icon: String? = null)

    fun category(id: String?): Category? = categories.find { it.id == id }

    private val rows: Map<String, Row> by lazy {
        buildMap {
            fun add(sections: List<Section>) {
                for (row in sections.flatMap { it.rows }) {
                    put(row.id, row)
                    row.details.forEach { put(it.id, it) }
                    row.subpages.forEach { add(it.sections) }
                }
            }
            categories.forEach { category -> category.tabs.forEach { add(it.sections) } }
        }
    }

    fun row(id: String): Row? = rows[id]

    companion object {
        private val json = Json { ignoreUnknownKeys = true }
        private val loading = Mutex()
        var loaded: SettingsTree? by mutableStateOf(null)
            private set

        /** Reads the tree once per process, away from the main thread. */
        suspend fun load(context: Context): SettingsTree = loaded ?: loading.withLock {
            loaded ?: withContext(Dispatchers.IO) {
                @OptIn(ExperimentalSerializationApi::class)
                context.resources.openRawResource(R.raw.settings_tree).use { json.decodeFromStream<SettingsTree>(it) }
            }.also { loaded = it }
        }

        internal fun parse(text: String): SettingsTree = json.decodeFromString(text)
    }
}

internal typealias SettingsRow = SettingsTree.Row
