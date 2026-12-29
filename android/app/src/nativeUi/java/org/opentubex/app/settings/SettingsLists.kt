package org.opentubex.app.settings

import android.util.Log
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filter
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.items.cards.pressLink
import org.opentubex.app.items.pageLink
import org.opentubex.app.shell.Route

// --- Tags

@Immutable
@Serializable
private class TagList(val busy: Boolean = false, val tags: List<Tag> = emptyList())

@Immutable
@Serializable
private class Tag(val name: String, val label: String, val icon: String? = null, val route: String? = null, val invalid: Boolean = false)

@Serializable
private class AddTagInput(val list: String, val text: String, val minLength: Int)

@Serializable
private class TagInput(val list: String, val name: String)

/** Looks up the names of channels until the page that shows them closes. They show their IDs meanwhile. */
internal suspend inline fun <reified Input> lookUpNames(method: String, input: Input) {
    // A page of the core that starts anew knows none of them.
    Core.generation.filter { it > 0 }.collectLatest {
        try {
            Core.call<Input, JsonElement>(method, input)
        } catch (error: CoreException) {
            Log.w("OpenTubeXSettings", "$method failed", error)
        }
    }
}

/** Channels, videos or words that a setting is about. */
@Composable
internal fun TagsRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val state = rememberSlice<ListInput, TagList>("settings.tags", ListInput(row.id)).value ?: TagList()
    val enabled = !rememberDisabled(row.id).value
    var text by rememberSaveable(row.id) { mutableStateOf("") }
    // Whether the list shows is a setting for those that can grow long.
    var opened by rememberSaveable(row.id) { mutableStateOf(row.showTagsSetting == null) }
    val shows = row.showTagsSetting?.let { rememberValue(it).value.isOn } ?: opened
    val isChannels = row.control == "channel-tags"
    // The names of hidden channels are saved, so they are completed even while the list is closed.
    if (isChannels && (shows || row.id == "channelsHidden")) {
        val backend = rememberValue("backendPreference").value
        val fallback = rememberValue("backendFallback").value
        LaunchedEffect(row.id, backend, fallback) { lookUpNames("settings.nameTags", ListInput(row.id)) }
    }

    fun add() {
        if (text.isBlank()) return
        val typed = text
        actions.run { if (Core.call<AddTagInput, Boolean>("settings.addTag", AddTagInput(row.id, typed, row.minInputLength)) && text == typed) text = "" }
    }
    val marks = rememberMarks(row)
    Column(Modifier.padding(top = 2.dp + 8.dp * Otx.density, bottom = 8.dp * Otx.density).fillMaxWidth().background(Otx.colors.background, Otx.shapes.large).padding(20.dp)) {
        Text(row.label(), Modifier.semantics { heading() }, style = Otx.type.plain.copy(fontWeight = FontWeight.Medium, lineHeight = 24.sp))
        if (!enabled && row.disabledTextKey != null) Text(t(row.disabledTextKey), color = Otx.colors.textSecondary, style = Otx.type.supporting)
        if (row.id == "videosHidden") {
            // Videos are hidden from their menu.
            Text(row.tooltip().orEmpty(), Modifier.padding(top = 4.dp, bottom = 8.dp), Otx.colors.textSecondary, style = Otx.type.supporting)
        } else Row(Modifier.padding(start = 12.dp, top = 27.dp, end = 12.dp, bottom = 4.dp).changedMark(marks.isChanged, inset = 0.dp)) {
            FtTextField(
                text, { text = it }, t(if (isChannels) "Form Inputs.Enter Channels" else "Form Inputs.Enter Text"), Modifier.weight(1f).outlineBounds(), icon = if (isChannels) "users" else "hashtag",
                placeholder = row.placeholderKey?.let { t(it) }, enabled = enabled && !state.busy, selectsOnFocus = true, onSubmit = ::add,
                action = FieldAction("arrow-right", t("Settings.Distraction Free Settings.Add"), text.isNotBlank(), ::add),
            )
            Box(Modifier.padding(start = 8.dp).height(fieldHeight()), Alignment.Center) { MarkedLabel("", Otx.type.plain, row.tooltip(), marks) }
        }
        if (state.busy) FtLinearProgress(null, Modifier.fillMaxWidth(), flat = true)
        if (state.tags.isEmpty()) return@Column
        FtCheckbox(t("Settings.Distraction Free Settings.Show Added Items"), shows, { if (row.showTagsSetting != null) Settings.update(row.showTagsSetting, it) else opened = it })
        if (shows) {
            FlowRow(Modifier.fillMaxWidth().padding(5.dp), Arrangement.spacedBy(10.dp), Arrangement.spacedBy(10.dp)) {
                for (tag in state.tags) {
                    TagChip(tag, isChannels, enabled) { actions.run { tell("settings.removeTag", TagInput(row.id, tag.name)) } }
                }
            }
        }
    }
}

@Composable
private fun TagChip(tag: Tag, isChannel: Boolean, enabled: Boolean, onRemove: () -> Unit) = Row(
    Modifier.cardBackground(Otx.shapes.small).heightIn(min = 40.dp).padding(start = 10.dp), verticalAlignment = Alignment.CenterVertically,
) {
    if (isChannel) FtAvatar(tag.icon, 24.dp, Modifier.padding(end = 10.dp).then(tag.route?.let { Modifier.pressLink(pageLink(it, tag.label, tag.icon)).semantics { contentDescription = tag.label } } ?: Modifier))
    Text(tag.label, Modifier.weight(1f, fill = false).padding(end = if (enabled) 0.dp else 10.dp), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plain)
    if (enabled) CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 40.dp) {
        FtIconButton("xmark", "${t("Settings.Distraction Free Settings.Remove")}: ${tag.label}", onRemove, iconSize = 19.2.dp, tint = Otx.colors.text.copy(alpha = 0.5f))
    }
}

// --- Languages of translations

@Immutable
@Serializable
private class TranslationModels(
    val loaded: Boolean = false,
    val size: String = "",
    /** Whether translations use them, and not only their files are left. */
    val usesModels: Boolean = false,
    val models: List<TranslationModel> = emptyList(),
    val downloading: List<String> = emptyList(),
    val languages: List<LanguageChoice> = emptyList(),
)

@Immutable
@Serializable
private class TranslationModel(val key: String, val source: String, val target: String, val size: String, val kept: Boolean = false, val deleting: Boolean = false)

@Immutable
@Serializable
private class LanguageChoice(val value: String, val label: String)

@Serializable
private class LanguageInput(val language: String)

@Serializable
private class ModelInput(val key: String)

@Serializable
private class KeepInput(val key: String, val kept: Boolean)

/** Languages that stay untranslated. */
@Composable
internal fun IgnoredLanguagesRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val choices = rememberChoices(row.id).value ?: return
    val chosen = (choices.value as? JsonArray).orEmpty()
    val enabled = !rememberDisabled(row.id).value
    val options = choices.options.filter { it.value !in chosen }.map { SelectOption<JsonElement?>(it.value, it.label) }
    RowFrame(
        row.copy(details = emptyList()),
        control = {
            FtSelect(
                row.label(), listOf(SelectOption<JsonElement?>(null, t(row.placeholderKey!!), enabled = false)) + options, null,
                { language -> if (language != null) actions.change(row, JsonArray(chosen + language)) }, it, showsLabel = false, searchable = true, enabled = enabled,
            )
        },
        below = if (chosen.isEmpty()) null else ({
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (language in chosen) {
                    val name = choices.options.find { it.value == language }?.label ?: language.text
                    LanguageChip(name, enabled) { actions.change(row, JsonArray(chosen - language)) }
                }
            }
        }),
    )
}

@Composable
private fun LanguageChip(name: String, enabled: Boolean, onRemove: () -> Unit) = Row(
    Modifier.alpha(if (enabled) 1f else 0.38f).border(lineWidth(1.dp), Otx.colors.divider, Otx.shapes.small).heightIn(min = 40.dp).padding(start = 16.dp, end = 6.dp),
    Arrangement.spacedBy(6.dp),
    Alignment.CenterVertically,
) {
    Text(name, Modifier.weight(1f, fill = false), style = Otx.type.plain.copy(fontWeight = FontWeight.Medium))
    CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 28.dp) {
        FtIconButton("xmark", "${t("Settings.Distraction Free Settings.Remove")}: $name", onRemove, size = 28.dp, iconSize = 24.dp, enabled = enabled, tint = Otx.colors.textSecondary)
    }
}

/** Downloads the models of a language before they are needed. */
@Composable
internal fun DownloadLanguageRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val state = rememberSlice<TranslationModels>("settings.translationModels").value ?: TranslationModels()
    val options = state.languages.filter { it.value !in state.downloading }.map { SelectOption<String?>(it.value, it.label) }
    RowFrame(
        row.copy(details = emptyList()),
        control = {
            FtSelect(
                row.label(), listOf(SelectOption<String?>(null, t(row.placeholderKey!!), enabled = false)) + options, null,
                { language -> if (language != null) actions.run { tell("settings.downloadTranslationLanguage", LanguageInput(language)) } },
                it, showsLabel = false, searchable = true, enabled = options.isNotEmpty(),
            )
        },
        below = if (state.downloading.isEmpty()) null else ({
            for (language in state.downloading) {
                val name = state.languages.find { it.value == language }?.label ?: language
                Row(Modifier.heightIn(min = 40.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                    FtLoader(LoaderSize.Inline, label = null)
                    Text(t("Settings.General Settings.Comment Translation.Downloading Language", "language" to name), style = Otx.type.supporting)
                }
            }
        }),
    )
}

/** The models on this device, which can stay loaded or be deleted. */
@Composable
internal fun TranslationModelsRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val state = rememberSlice<TranslationModels>("settings.translationModels").value ?: return
    if (!state.usesModels && state.models.isEmpty()) return
    val keys = "Settings.General Settings.Comment Translation"
    RowFrame(
        row, description = row.description().takeIf { state.models.isNotEmpty() && state.usesModels },
        end = { Text(if (state.models.isEmpty()) t("$keys.No Language Models") else state.size, color = Otx.colors.textSecondary, style = Otx.type.supporting) },
        below = if (state.models.isEmpty()) null else ({
            for (model in state.models) {
                val names = arrayOf<Pair<String, Any?>>("source" to model.source, "target" to model.target)
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    Row(Modifier.weight(1f), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                        Text(model.source, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.supporting)
                        FtIcon("arrow-right", null, Modifier.size(16.8.dp), Otx.colors.textTertiary)
                        Text(model.target, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.supporting)
                    }
                    Text(model.size, color = Otx.colors.textSecondary, style = Otx.type.caption)
                    if (state.usesModels) {
                        FtIconButton("thumbtack", t("$keys.Keep Language Model Loaded", *names), { actions.run { tell("settings.keepTranslationModel", KeepInput(model.key, !model.kept)) } }, iconSize = 18.dp, selected = model.kept, enabled = !model.deleting)
                    }
                    FtIconButton("trash", t("$keys.Delete Language Model", *names), { actions.run { tell("settings.deleteTranslationModel", ModelInput(model.key)) } }, iconSize = 18.dp, enabled = !model.deleting)
                }
            }
        }),
    )
}

// --- Watched comments

@Immutable
@Serializable
private class WatchedComment(
    val videoId: String,
    val threadId: String,
    val channelId: String? = null,
    val isPost: Boolean = false,
    val author: String? = null,
    val text: String? = null,
    val title: String? = null,
    val time: String? = null,
    val thumbnail: String? = null,
    val route: String,
)

@Serializable
private class CommentInput(val videoId: String, val threadId: String, val channelId: String? = null)

/** The comments whose replies notify the user. */
@Composable
internal fun WatchedCommentsDialog(onClosed: () -> Unit) {
    val scope = LocalSettingsScope.current
    LaunchedEffect(Unit) { Core.launch("settings.loadWatchedComments", NoInput) }
    val comments = rememberSlice<List<WatchedComment>>("settings.watchedComments").value
    FtPromptDialog(t("Settings.General Settings.Watched Comments"), onClosed, 800.dp, buttons = { close -> FtButton(t("Close"), close, icon = "xmark") }) { close ->
        val list = rememberLazyListState()
        when {
            comments == null -> Box(Modifier.fillMaxWidth().padding(32.dp), Alignment.Center) { FtLoader() }
            comments.isEmpty() -> FtStatusMessage(t("Settings.General Settings.No Watched Comments"), Modifier.padding(top = 12.dp), "comment")
            else -> LazyColumn(Modifier.weight(1f, fill = false).ftScrollbar(list), list, PaddingValues(12.dp, 12.dp, 12.dp, 16.dp)) {
                items(comments, { "${it.videoId} ${it.threadId}" }, { "comment" }) { comment ->
                    val text = comment.text?.ifEmpty { null } ?: t("Settings.General Settings.Your Comment")
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (comment.thumbnail != null) AsyncImage(comment.thumbnail, null, Modifier.padding(start = 8.dp).size(72.dp, 40.dp).background(Otx.colors.cardInset, Otx.shapes.extraSmall))
                        SheetRow(text, null, Modifier.weight(1f), listOfNotNull(comment.author, comment.title, comment.time).filter(String::isNotEmpty).joinToString(" · ").ifEmpty { null }) {
                            close()
                            scope.host.open(Route(comment.route))
                        }
                        FtIconButton("bell-slash", "${t("Settings.General Settings.Stop Watching")}: $text", {
                            scope.actions.run { tell("settings.stopWatchingComment", CommentInput(comment.videoId, comment.threadId, comment.channelId)) }
                        }, size = 48.dp, iconSize = 20.dp)
                    }
                }
            }
        }
    }
}
