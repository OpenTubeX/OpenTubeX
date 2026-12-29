package org.opentubex.app.platforms

import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.FieldAction
import org.opentubex.app.design.FieldVariant
import org.opentubex.app.design.FtInlineButton
import org.opentubex.app.design.FtMultiSelect
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtSuggestField
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectOption
import org.opentubex.app.items.cards.WrapRow
import org.opentubex.app.model.Choice
import org.opentubex.app.model.ChosenFilters
import org.opentubex.app.model.PlatformFilters
import org.opentubex.app.watch.withLabelAbove

/** Twitch's longest tag. */
private const val MAX_TAG_LENGTH = 25
private const val SUGGEST_AFTER_MS = 300L

@Serializable
private data class TagSearch(val platform: String, val query: String)

private fun List<Choice>.toOptions() = map { SelectOption(it.value, it.label) }

/** How live streams or videos of a platform are sorted and filtered, in as many columns as fit. */
@Composable
fun PlatformFilterBar(platform: String, filters: PlatformFilters, onChange: (ChosenFilters) -> Unit, modifier: Modifier = Modifier) {
    val fields = buildList<@Composable (Modifier) -> Unit> {
        if (filters.sorts.isNotEmpty()) add { FtSelect(t("Global.Sort By"), filters.sorts.toOptions(), filters.sort, { onChange(ChosenFilters(sort = it)) }, it, icon = filters.sorts.find { choice -> choice.value == filters.sort }?.icon) }
        if (filters.types.isNotEmpty()) add { FtSelect(t("Platforms.Video Type.Video Type"), filters.types.toOptions(), filters.type, { onChange(ChosenFilters(type = it)) }, it, icon = "video") }
        if (filters.languageChoices.isNotEmpty()) add {
            FtMultiSelect(
                t("Platforms.Language"), filters.languageChoices.toOptions(), filters.languages.toSet(),
                { chosen -> onChange(ChosenFilters(languages = filters.languageChoices.map(Choice::value).filter(chosen::contains))) },
                it, emptyLabel = filters.allLanguages, icon = "language",
            )
        }
        if (filters.canSearchTags) add { TagField(platform, filters.tags, { tag -> onChange(ChosenFilters(tags = filters.tags + tag)) }, it) }
    }
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val columns = maxOf(1, ((maxWidth + 16.dp) / (224.dp + 16.dp)).toInt())
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            for (row in fields.chunked(columns)) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp), Alignment.Top) {
                for (field in row) field(Modifier.weight(1f).withLabelAbove())
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
            if (filters.tags.isNotEmpty()) WrapRow(6.dp, rowGap = 6.dp) {
                for (tag in filters.tags) RemovableTag(tag) { onChange(ChosenFilters(tags = filters.tags - tag)) }
            }
        }
    }
}

@Composable
private fun TagField(platform: String, chosen: List<String>, onAdd: (String) -> Unit, modifier: Modifier) {
    var text by remember { mutableStateOf("") }
    var found by remember { mutableStateOf(emptyList<String>()) }
    LaunchedEffect(platform, text) {
        if (text.isBlank()) {
            found = emptyList()
            return@LaunchedEffect
        }
        delay(SUGGEST_AFTER_MS)
        found = try {
            Core.call<TagSearch, List<String>>("platforms.searchTags", TagSearch(platform, text)).distinct()
        } catch (error: CoreException) {
            // The tag can still be typed.
            emptyList()
        }
    }
    fun add(tag: String) {
        val added = tag.trim().take(MAX_TAG_LENGTH)
        text = ""
        if (added.isNotEmpty() && chosen.none { it.equals(added, ignoreCase = true) }) onAdd(added)
    }
    FtSuggestField(
        text, { text = it.take(MAX_TAG_LENGTH) }, t("Platforms.Stream Tags"), found, ::add, modifier,
        variant = FieldVariant.Outlined, placeholder = t("Platforms.Search Tags"), icon = "hashtag", action = FieldAction("plus", t("Platforms.Add Tag"), enabled = text.isNotBlank()) { add(text) },
    )
}

@Composable
private fun RemovableTag(tag: String, onRemove: () -> Unit) {
    val colors = Otx.colors
    Row(
        Modifier.background(colors.primary.copy(alpha = 0.2f), Otx.shapes.full).padding(start = 10.dp, top = 2.dp, end = 2.dp, bottom = 2.dp),
        Arrangement.spacedBy(2.dp),
        Alignment.CenterVertically,
    ) {
        Text(tag, color = colors.text, style = Otx.type.supporting.copy(fontSize = 13.sp))
        FtInlineButton("xmark", t("Platforms.Remove Tag", "tag" to tag), onRemove, size = 24.dp, iconSize = 13.dp, interactions = remember { MutableInteractionSource() })
    }
}
