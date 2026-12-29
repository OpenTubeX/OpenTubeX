package org.opentubex.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.shell.organizer.TabPreviews

@Immutable
@Serializable
private class StorageUse(
    val total: String = "",
    val parts: List<StoragePart> = emptyList(),
    val items: Map<String, StorageItem> = emptyMap(),
    val descriptions: Map<String, String> = emptyMap(),
)

@Immutable
@Serializable
private class StoragePart(val key: String, val label: String, val hint: String? = null, val color: Int, val bytes: Long, val size: String, val share: String)

@Immutable
@Serializable
private class StorageItem(val size: String = "", val isEmpty: Boolean = false)

/** @property tabPreviews the size of the tabs' pictures, which the app keeps itself */
@Serializable
private class MeasureInput(val tabPreviews: Long)

@Serializable
private class ClearInput(val what: String)

/** What takes the space of the app. It is measured again each time the page shows. */
private object StorageMeasure {
    var use by mutableStateOf<StorageUse?>(null)
    var failed by mutableStateOf<String?>(null)
    /** The cleanup that runs, as only one may at a time. */
    var clearing by mutableStateOf<String?>(null)

    suspend fun measure() {
        try {
            use = Core.call<MeasureInput, StorageUse>("settings.storage", MeasureInput(TabPreviews.size()))
            failed = null
        } catch (error: CoreException) {
            if (!error.isRestart) failed = error.message
        }
    }
}

/** What the destructive button of a row clears, see `settings.clearStorage`. */
private val CLEANUPS = mapOf(
    "unfinishedDownloads" to listOf(null, "partialDownloads"), "subscriptionFeedCache" to listOf("subscriptionFeeds"), "channelIndex" to listOf("channelIndex"),
    "sessionSearchCache" to listOf("sessionSearches"), "browserCaches" to listOf("cache"), "tabImageCache" to listOf(TAB_IMAGES), "languageModels" to listOf(null, "languageModels"),
    "watchHistory" to listOf("watchHistory", "watchStatistics"), "recommendationData" to listOf("recommendations"), "searchHistoryData" to listOf("searchHistory"),
    "subscriptionsAndProfiles" to listOf("subscriptionsAndProfiles"), "playlistsData" to listOf("playlists"), "factoryReset" to listOf(null, FACTORY_RESET),
)
private const val FACTORY_RESET = "factoryReset"
private const val TAB_IMAGES = "tabImages"

// The colors of StorageSettings.css: seven that stay apart beside any other, also with color blindness.
private val LIGHT_COLORS = listOf(0xFF2088C5, 0xFFA85400, 0xFF4BB793, 0xFFD89C39, 0xFFC75991, 0xFF247E54, 0xFF7A4BBA).map(::Color)
private val DARK_COLORS = listOf(0xFF3066CB, 0xFFB34A00, 0xFF027A5A, 0xFFCA9308, 0xFFD15A9F, 0xFF26B976, 0xFF938EFE).map(::Color)

@Composable
private fun partColor(index: Int): Color =
    (if (Otx.colors.isDark) DARK_COLORS else LIGHT_COLORS).getOrNull(index - 1) ?: Otx.colors.text.copy(alpha = 0.52f).compositeOver(Otx.colors.card)

@Composable
internal fun StorageChartRow() {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    // Something can have changed while the app was away.
    LaunchedEffect(lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { StorageMeasure.measure() } }
    val use = StorageMeasure.use
    Column(Modifier.fillMaxWidth().padding(top = 26.dp, bottom = 24.dp)) {
        StorageMeasure.failed?.let { Text(it, Modifier.padding(bottom = 12.dp), Otx.colors.errorText, style = Otx.type.supporting) }
        Text(t("Settings.Storage Settings.Shown Total"), color = Otx.colors.textSecondary, style = Otx.type.plainSmall.copy(fontWeight = FontWeight.Medium))
        Text(use?.total ?: t("Settings.Storage Settings.Calculating"), Modifier.padding(top = 2.dp), style = Otx.type.body.copy(fontSize = 28.sp, lineHeight = 36.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.01).em).tabular())
        val total = use?.parts.orEmpty().sumOf { it.bytes }.coerceAtLeast(1)
        Row(Modifier.padding(top = 16.dp, bottom = 24.dp).fillMaxWidth().height(16.dp).clip(Otx.shapes.full).clearAndSetSemantics { }, Arrangement.spacedBy(4.dp)) {
            if (use == null) Box(Modifier.fillMaxSize().shimmer(Otx.shapes.full))
            // The smallest part stays visible.
            for (part in use?.parts.orEmpty()) if (part.bytes > 0) Box(Modifier.weight((part.bytes.toFloat() / total).coerceAtLeast(0.012f)).fillMaxHeight().background(partColor(part.color), Otx.shapes.extraSmall))
        }
        BoxWithConstraints {
            // Eight parts fill their rows in one, two or four columns.
            val columns = ((maxWidth + 20.dp) / 172.dp).toInt().let { if (it >= 4) 4 else it.coerceIn(1, 2) }
            Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
                for (row in (use?.parts?.map { it } ?: List<StoragePart?>(PLACEHOLDERS) { null }).chunked(columns)) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(20.dp)) {
                    for (part in row) if (part == null) Box(Modifier.weight(1f).height(44.dp).shimmer(Otx.shapes.small)) else StorageLegend(part, Modifier.weight(1f))
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

private const val PLACEHOLDERS = 8

@Composable
private fun StorageLegend(part: StoragePart, modifier: Modifier) = Row(modifier.semantics(mergeDescendants = part.hint == null) { }, Arrangement.spacedBy(10.dp)) {
    Box(Modifier.padding(top = 5.dp).size(10.dp).background(partColor(part.color), CircleShape))
    Column(Modifier.weight(1f)) {
        Row(horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(part.label, Modifier.weight(1f, fill = false), Otx.colors.textSecondary, style = Otx.type.supporting)
            if (part.hint != null) Box(Modifier.size(24.dp, 20.dp), Alignment.Center) { FtHelp(part.hint, Modifier.requiredSize(24.dp)) }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(part.size, Modifier.alignByBaseline(), style = Otx.type.plain.copy(fontWeight = FontWeight.Bold).tabular())
            Text(part.share, Modifier.alignByBaseline(), Otx.colors.textSecondary, maxLines = 1, style = Otx.type.plainSmall.tabular())
        }
    }
}

/** One kind of stored data, how large it is, and what can be done about it. */
@Composable
internal fun StorageItemRow(row: SettingsRow) {
    val scope = LocalSettingsScope.current
    val use = StorageMeasure.use
    val item = use?.items?.get(row.id)
    val compact = LocalCompactRows.current
    val description = use?.descriptions?.get(row.id) ?: row.description()
    val text = @Composable { modifier: Modifier -> if (description != null) Text(description, modifier, Otx.colors.textSecondary, style = Otx.type.supporting) }
    Column(Modifier.fillMaxWidth().padding(CARD_PADDING, 16.dp, CARD_PADDING, 18.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = if (compact) Alignment.CenterVertically else Alignment.Top) {
            IconTile(row.icon)
            Column(Modifier.weight(1f)) {
                MarkedLabel(row.label(), Otx.type.rowTitle, row.tooltip())
                if (!compact) text(Modifier.padding(top = 2.dp))
            }
            if (row.id != FACTORY_RESET) Text(
                item?.size ?: "\u2026", Modifier.background(Otx.colors.text.copy(alpha = 0.08f), Otx.shapes.small).padding(10.dp, 4.dp), style = Otx.type.supporting.copy(fontWeight = FontWeight.SemiBold).tabular(),
            )
        }
        // Phones give the text the full width.
        if (compact) text(Modifier.padding(top = 8.dp))
        if (row.buttons.isNotEmpty()) FtButtonGroup(Modifier.padding(start = if (compact) 0.dp else 56.dp, top = 12.dp), Alignment.Start, margin = 0.dp) {
            row.buttons.forEachIndexed { index, button ->
                val what = CLEANUPS[row.id]?.getOrNull(index)
                FtButton(
                    t(button.labelKey),
                    { if (what == null) scope.openFromStorage(row.id) else scope.clear(what, button) },
                    icon = button.icon, variant = if (button.variant == "outlined") ButtonVariant.Outlined else ButtonVariant.Tonal,
                    tone = if (button.theme == "destructive") Tone.Destructive else Tone.Accent,
                    enabled = what == null || (StorageMeasure.clearing == null && item?.isEmpty != true),
                )
            }
        }
    }
}

private fun SettingsScope.openFromStorage(row: String) = when (row) {
    "unfinishedDownloads" -> place.openView(SettingsView.Downloads)
    "languageModels" -> place.open("general", "language", row = "translationModelsKeptLoaded")
    else -> place.open("data", "data", listOf("export-backup"))
}

private fun SettingsScope.clear(what: String, button: SettingsTree.ActionButton) {
    val confirmation = button.confirm ?: return
    overlays.confirm(t(confirmation.labelKey), confirmation.effectKeys.joinToString("\n\n") { t(it) }, t(confirmation.confirmKey), button.icon ?: "trash") {
        StorageMeasure.clearing = what
        actions.run({ StorageMeasure.clearing = null }) {
            if (what == TAB_IMAGES) TabPreviews.clear()
            if (what == FACTORY_RESET) tell("settings.factoryReset") else tell("settings.clearStorage", ClearInput(what))
            StorageMeasure.clearing = null
            StorageMeasure.measure()
        }
    }
}
