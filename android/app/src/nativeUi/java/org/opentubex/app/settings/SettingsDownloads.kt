package org.opentubex.app.settings

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.items.RetryButton
import org.opentubex.app.library.OptionSection
import org.opentubex.app.library.OwnFolderField
import org.opentubex.app.library.typedTime
import org.opentubex.app.model.OptionErrors

private const val PAGE = 24

// --- Templates

@Immutable
@Serializable
private class DownloadTemplates(val builtIn: List<TemplateChoice> = emptyList(), val custom: List<String> = emptyList())

@Immutable
@Serializable
private class TemplateChoice(val value: String, val label: String)

@Serializable
private class SourceInput(val source: String)

@Serializable
private class TemplateOptions(val options: JsonObject)

@Serializable
private class SaveTemplateInput(val name: String, val previousName: String, val options: JsonObject)

@Serializable
private class TemplateName(val name: String)

/** The categories that yt-dlp can cut out, by the message of their name. */
private val CUT_CATEGORIES = listOf(
    "sponsor" to "sponsor", "intro" to "intro", "outro" to "outro", "selfpromo" to "self-promotion", "interaction" to "interaction",
    "music_offtopic" to "music offtopic", "preview" to "recap", "filler" to "filler",
)

/** Makes and changes the sets of options that downloads can start with. */
@Composable
internal fun DownloadTemplatesPage() {
    val actions = LocalSettingsScope.current.actions
    val templates = rememberSlice<DownloadTemplates>("settings.downloadTemplates").value ?: return
    var source by rememberSaveable { mutableStateOf(templates.custom.firstOrNull()?.let { "custom:$it" }.orEmpty()) }
    var name by rememberSaveable { mutableStateOf("") }
    /** The saved template that is changed, or nothing for a new one. */
    var editedName by rememberSaveable { mutableStateOf("") }
    var options by remember { mutableStateOf<JsonObject?>(null) }
    /** The options before the user changed them. */
    var loaded by remember { mutableStateOf<JsonObject?>(null) }
    /** Changes when the page starts to edit another template. New ones all have the same [source]. */
    var draft by remember { mutableIntStateOf(0) }
    suspend fun optionsOf(from: String) = Core.call<SourceInput, JsonObject>("settings.downloadTemplate", SourceInput(from))
    fun show(from: String, template: JsonObject) {
        draft++
        options = template
        loaded = template
        source = from
        editedName = if (from.startsWith("custom:")) from.removePrefix("custom:") else ""
        name = editedName
    }
    suspend fun load(from: String) = show(from, optionsOf(from))
    var isSaving by remember { mutableStateOf(false) }
    /** Saves or deletes, unless that already runs: a second tap would still use the name from before the first. */
    fun save(change: suspend () -> Unit) {
        if (isSaving) return
        isSaving = true
        actions.run { try { change() } finally { isSaving = false } }
    }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(attempt) {
        error = null
        try {
            untilAnswered { load(source) }
        } catch (failure: CoreException) {
            error = failure.message.orEmpty()
        }
    }
    error?.let { message -> return FtStatusMessage(message, isError = true) { RetryButton { attempt++ } } }
    val current = options ?: return
    // The last answer stays until the next one, so that the errors do not flicker while the user types.
    val errors by produceState(OptionErrors(), current) {
        value = try {
            untilAnswered { Core.call<TemplateOptions, OptionErrors>("settings.downloadTemplateErrors", TemplateOptions(current)) }
        } catch (failure: CoreException) {
            OptionErrors()
        }
    }
    // Reads the options anew, as the rows of the list can keep an earlier reference to this function.
    fun set(key: String, value: JsonElement) { options = JsonObject(options.orEmpty() + (key to value)) }
    val keys = "Settings.Download Settings"
    Column(Modifier.fillMaxSize().imePadding()) {
        val list = rememberLazyListState()
        FieldGrid(
            listOf(
                { modifier ->
                    val sources = listOf(SelectOption("", t("$keys.New Template"))) +
                        templates.builtIn.map { SelectOption("builtin:${it.value}", t("$keys.Built-in Template", "name" to it.label)) } +
                        templates.custom.map { SelectOption("custom:$it", t("$keys.Custom Template Name", "name" to it)) }
                    FtSelect(t("$keys.Template Source"), sources, source, { actions.run { load(it) } }, modifier)
                },
                { FtTextField(name, { name = it }, t("Downloads.Template Name"), it, icon = "hashtag", placeholder = t("Form Inputs.Template Name Example"), maxLength = 100) },
            ),
            Modifier.padding(start = TEMPLATE_INSET, top = 26.dp, end = TEMPLATE_INSET, bottom = 7.dp), gap = 13.dp,
        )
        LazyColumn(Modifier.weight(1f).ftScrollbar(list), list, PaddingValues(horizontal = TEMPLATE_INSET)) { templateOptions(current, errors, ::set) }
        FtButtonGroup(Modifier.fillMaxWidth().padding(start = TEMPLATE_INSET, top = 10.dp, end = TEMPLATE_INSET, bottom = 30.dp).navigationBarsPadding(), spreads = true) {
            FtButton(t("$keys.New Template"), { actions.run { load("") } }, icon = "plus", variant = ButtonVariant.Outlined)
            if (editedName.isNotEmpty()) {
                FtButton(t("$keys.Create Template Copy"), { draft++; name = t("$keys.Template Copy Name", "name" to editedName); editedName = ""; source = "" }, icon = "copy", variant = ButtonVariant.Outlined)
            }
            FtButton(t("Downloads.Save Template"), {
                save {
                    val saved = name.trim()
                    name = saved
                    val previous = editedName
                    val savedDraft = draft
                    if (!Core.call<SaveTemplateInput, Boolean>("settings.saveDownloadTemplate", SaveTemplateInput(saved, previous, current))) return@save
                    if (draft != savedDraft) {
                        if (previous.isEmpty() || editedName != previous) return@save
                        // Opened again before it was saved, so the page shows what it was.
                        if (name == previous) {
                            if (options == loaded) options = current
                            name = saved
                        }
                    }
                    // What was changed meanwhile stays, and is not saved yet.
                    source = "custom:$saved"
                    editedName = saved
                }
            }, icon = "floppy-disk", enabled = name.isNotBlank() && errors.isEmpty)
            if (editedName.isNotEmpty()) {
                FtButton(t("Downloads.Delete Template"), {
                    save {
                        val deleted = editedName
                        val from = source
                        val nameBefore = name
                        // Asked before, so that nothing can change between the check below and the empty form.
                        val empty = optionsOf("")
                        tell("settings.deleteDownloadTemplate", TemplateName(deleted))
                        if (source != from) return@save
                        if (options == current && name == nameBefore) show("", empty)
                        else {
                            // What was changed meanwhile stays as a new template.
                            source = ""
                            editedName = ""
                        }
                    }
                }, icon = "trash", tone = Tone.Destructive)
            }
        }
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.templateOptions(options: JsonObject, errors: OptionErrors, set: (String, JsonElement) -> Unit) {
    fun text(key: String) = options[key]?.text.orEmpty()
    fun isOn(key: String) = options[key]?.isOn == true
    val mode = text("mode")
    val onlySubtitles = mode == "subtitles"

    item("format") {
        val automatic = t("Downloads.Automatic")
        val best = t("Downloads.Best Available")
        val (key, label, formats) = when (mode) {
            "video" -> Triple("videoCodec", "Downloads.Video Codec", listOf("h264" to "H.264", "h265" to "H.265 / HEVC", "vp9" to "VP9", "av1" to "AV1"))
            "audio" -> Triple("audioFormat", "Downloads.Audio Codec", listOf("mp3" to "MP3", "m4a" to "M4A", "opus" to "Opus", "flac" to "FLAC"))
            else -> Triple("subtitleFormat", "Downloads.Subtitle Format", listOf("srt" to "SRT", "vtt" to "VTT", "ass" to "ASS", "lrc" to "LRC"))
        }
        FieldGrid(
            listOf(
                { modifier ->
                    FtSelect(
                        t("Downloads.Media Type"),
                        listOf(SelectOption("video", t("Downloads.Video"), "film"), SelectOption("audio", t("Downloads.Audio"), "headphones"), SelectOption("subtitles", t("Search Listing.Label.Subtitles"), "closed-captioning")),
                        mode, { set("mode", JsonPrimitive(it)) }, modifier,
                    )
                },
                { modifier ->
                    FtSelect(
                        t("Downloads.Maximum Resolution"), listOf(SelectOption("", best)) + listOf("2160", "1440", "1080", "720", "480", "360").map { SelectOption(it, "${it}p") },
                        text("quality"), { set("quality", JsonPrimitive(it)) }, modifier, enabled = mode == "video",
                    )
                },
                { modifier ->
                    FtSelect(
                        t("Downloads.Container"), listOf(SelectOption("", automatic), SelectOption("mp4", "MP4"), SelectOption("mkv", "MKV"), SelectOption("webm", "WebM")),
                        text("videoFormat"), { set("videoFormat", JsonPrimitive(it)) }, modifier, enabled = mode == "video",
                    )
                },
                { FtSelect(t(label), listOf(SelectOption("", if (mode == "audio") best else automatic)) + formats.map { SelectOption(it.first, it.second) }, text(key), { set(key, JsonPrimitive(it)) }, it) },
            ),
            Modifier.padding(top = 17.dp),
        )
    }
    item("file name") {
        OptionSection {
            Row {
                FtTextField(
                    text("filenameTemplate"), { set("filenameTemplate", JsonPrimitive(it)) }, t("Downloads.File Name Template"), Modifier.weight(1f).padding(top = 7.dp), icon = "file-lines", placeholder = "{title}.{ext}",
                    supportingText = errors.filename, isError = errors.filename != null, keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
                )
                BesideField(Modifier.padding(start = 8.dp, top = 7.dp, end = 8.dp)) {
                    FtHelp(t("Downloads.File Name Template Help", *listOf("title", "author", "upload_date", "id", "playlist", "playlist_index", "ext").map { it to "{$it}" }.toTypedArray()))
                }
            }
            val scope = LocalSettingsScope.current
            val defaultFolder = rememberValue("ytDlpDownloadFolderPath").value.text
            OwnFolderField(displayPath(text("folder")), displayPath(defaultFolder), { scope.actions.run { scope.files.folder()?.let { set("folder", JsonPrimitive(it)) } } }, { set("folder", JsonPrimitive("")) })
        }
    }
    item("range") {
        OptionSection(t("Downloads.Time Range and Chapters")) {
            Row(Modifier.align(Alignment.CenterHorizontally).widthIn(max = 500.dp).padding(top = 7.dp).outlineBounds(), Arrangement.spacedBy(12.dp)) {
                for ((key, label, error) in listOf(Triple("startTime", "Downloads.Start Time", errors.startTime), Triple("endTime", "Downloads.End Time", errors.endTime))) {
                    if (key == "endTime") BesideField { Text("\u2013", Modifier.clearAndSetSemantics { }, style = Otx.type.plain) }
                    FtTextField(
                        text(key), { set(key, JsonPrimitive(typedTime(it))) }, t(label), Modifier.weight(1f), icon = "clock", placeholder = "HH:MM:SS",
                        supportingText = error, isError = error != null, enabled = !onlySubtitles, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii),
                    )
                }
            }
            FieldGrid(
                listOf(
                    { modifier -> FtSwitch(t("Downloads.Precise Cuts"), !onlySubtitles && isOn("preciseCuts"), { set("preciseCuts", JsonPrimitive(it)) }, modifier, enabled = !onlySubtitles, after = { FtHelp(t("Downloads.Precise Cuts Help")) }) },
                    { modifier -> FtSwitch(t("Downloads.Split by Chapters"), !onlySubtitles && isOn("splitChapters"), { set("splitChapters", JsonPrimitive(it)) }, modifier, enabled = !onlySubtitles) },
                ),
                Modifier.padding(top = 16.dp), gap = 16.dp,
            )
        }
    }
    item("segments") {
        OptionSection(t("Settings.SponsorBlock Settings.SponsorBlock Settings")) {
            val removes = !onlySubtitles && isOn("removeSponsorblock")
            FtSwitch(t("Downloads.Remove Segments"), removes, { set("removeSponsorblock", JsonPrimitive(it)) }, Modifier.align(Alignment.CenterHorizontally).padding(top = 4.dp), enabled = !onlySubtitles)
            val chosen = (options["sponsorBlockCategories"] as? JsonArray).orEmpty().map { it.text }
            Column(Modifier.align(Alignment.CenterHorizontally).width(IntrinsicSize.Max), Arrangement.spacedBy(2.dp)) {
                for ((category, label) in CUT_CATEGORIES) {
                    FtCheckbox(t("Video.Sponsor Block category.$label"), category in chosen, { on ->
                        set("sponsorBlockCategories", JsonArray(CUT_CATEGORIES.map { it.first }.filter { if (it == category) on else it in chosen }.map(::JsonPrimitive)))
                    }, enabled = removes)
                }
            }
        }
    }
    item("subtitles") {
        OptionSection(t("Downloads.Subtitles and Metadata")) {
            val includes = onlySubtitles || isOn("includeSubtitles")
            val hasMedia = !onlySubtitles
            val switches = listOf(
                Triple("embedThumbnail", "Downloads.Embed Cover Art", hasMedia), Triple("embedMetadata", "Downloads.Embed Metadata", hasMedia), Triple("includeSubtitles", "Downloads.Include Subtitles", hasMedia),
                Triple("embedSubtitles", "Downloads.Embed Subtitles", hasMedia && includes), Triple("saveChat", "Downloads.Save Chat Replay", hasMedia),
            )
            FieldGrid(switches.map { (key, label, enabled) ->
                { modifier -> FtSwitch(t(label), if (key == "includeSubtitles") includes else hasMedia && isOn(key), { set(key, JsonPrimitive(it)) }, modifier, enabled = enabled) }
            }, gap = 16.dp)
            Row(Modifier.padding(top = 23.dp).outlineBounds()) {
                FtTextField(
                    text("subtitleLanguages"), { set("subtitleLanguages", JsonPrimitive(it)) }, t("Downloads.Subtitle Languages"), Modifier.weight(1f), icon = "language", placeholder = "en.*,de.*",
                    enabled = includes, keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
                )
                BesideField(Modifier.padding(horizontal = 8.dp)) { FtHelp(t("Downloads.Subtitle Languages Help")) }
            }
        }
    }
    item("arguments") {
        OptionSection {
            FtTextField(
                text("customArgs"), { set("customArgs", JsonPrimitive(it)) }, t("Downloads.Additional yt-dlp Arguments"), Modifier.padding(top = 7.dp).outlineBounds(), icon = "terminal", placeholder = t("Form Inputs.Download Arguments Hint"),
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
            )
        }
    }
}

private val TEMPLATE_INSET = 40.dp

/** Controls in two columns, or in one on phones. */
@Composable
private fun FieldGrid(fields: List<@Composable (Modifier) -> Unit>, modifier: Modifier = Modifier, gap: Dp = 14.dp) = Column(modifier, Arrangement.spacedBy(gap)) {
    val columns = if (Otx.window.isPhone) 1 else 2
    for (row in fields.chunked(columns)) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp)) {
        for (field in row) field(Modifier.weight(1f))
        repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
    }
}

// --- Rules for automatic downloads

@Immutable
@Serializable
private class AutomaticDownloads(
    val count: Int,
    val shownCount: Int,
    val enabledCount: Int,
    val downloadsMedia: Boolean,
    val savesThumbnails: Boolean,
    val templates: List<TemplateChoice>,
    val noMediaTemplate: String,
    val channels: List<DownloadChannel>,
)

@Immutable
@Serializable
private data class DownloadChannel(val id: String, val name: String, val thumbnail: String? = null, val rule: JsonObject? = null)

@Serializable
private class RuleSwitch(val channel: String, val enabled: Boolean)

@Serializable
private class RuleChange(val channel: String, val changes: JsonObject)

/** Which new videos of which channels download by themselves. */
@Composable
internal fun AutomaticDownloadsPage() {
    val actions = LocalSettingsScope.current.actions
    var query by rememberSaveable { mutableStateOf("") }
    var limit by rememberSaveable { mutableIntStateOf(PAGE) }
    val state = rememberSlice<ListQuery, AutomaticDownloads>("settings.automaticDownloads", ListQuery(rememberSettled(query).value, limit)).value ?: return
    val list = rememberLazyListState()
    LoadMoreAtEnd(list, { state.shownCount > limit }) { limit += PAGE }
    val keys = "Settings.Download Settings"
    LazyColumn(
        Modifier.fillMaxSize().imePadding().ftScrollbar(list), list, pagePadding(TEMPLATE_INSET, 20.dp), verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        item("introduction") {
            Column(Modifier.padding(bottom = 4.dp)) {
                Text(t("$keys.Automatic Downloads Description"), style = Otx.type.plain)
                Text(t("$keys.Automatic Downloads New Only"), Modifier.padding(top = 8.dp, bottom = 11.dp), Otx.colors.textTertiary, style = Otx.type.plain)
                FtTextField(
                    query, { query = it; limit = PAGE }, t("Settings.Channel Settings.Search Channels"), Modifier.fillMaxWidth(), icon = "magnifying-glass", placeholder = t("Form Inputs.Search Text Hint"), clearable = true,
                )
                if (state.downloadsMedia) SettingsTree.loaded?.row("ytDlpAutomaticDownloadConditions")?.let { row -> RowContent(row) }
            }
        }
        if (state.channels.isEmpty()) {
            item("empty") { FtStatusMessage(t(if (state.count == 0) "$keys.Automatic Downloads No Channels" else "$keys.No Matching Automatic Download Channels"), icon = if (state.count == 0) "users" else "magnifying-glass", compact = true) }
        }
        items(state.channels, { it.id }, { if (it.rule == null) "channel" else "rule" }) { channel ->
            Column(Modifier.fillMaxWidth().border(lineWidth(1.dp), Otx.colors.textTertiary, Otx.shapes.large).padding(17.dp), Arrangement.spacedBy(20.dp)) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(24.dp), Alignment.CenterVertically) {
                    FtAvatar(channel.thumbnail, 44.dp)
                    FtSwitch(channel.name, channel.rule != null, { actions.run { tell("settings.setAutomaticDownload", RuleSwitch(channel.id, it)) } }, Modifier.weight(1f))
                }
                if (channel.rule != null) RuleFields(channel, channel.rule, state)
            }
        }
    }
}

@Composable
private fun RuleFields(channel: DownloadChannel, saved: JsonObject, state: AutomaticDownloads) {
    val actions = LocalSettingsScope.current.actions
    // Shows edits until the core has saved them.
    var rule by remember(saved) { mutableStateOf(saved) }
    fun set(key: String, value: JsonElement) {
        if (rule[key] == value) return
        rule = JsonObject(rule + (key to value))
        actions.run({ rule = saved }) { tell("settings.changeAutomaticDownload", RuleChange(channel.id, JsonObject(mapOf(key to value)))) }
    }
    val keys = "Settings.Download Settings"
    val hasMedia = state.downloadsMedia && rule["template"]?.text != state.noMediaTemplate
    if (state.downloadsMedia) FtSelect(t("Downloads.Template"), state.templates.map { SelectOption(it.value, it.label) }, rule["template"]?.text.orEmpty(), { set("template", JsonPrimitive(it)) })
    for ((key, label) in listOf("includeVideos" to "Global.Videos", "includeShorts" to "Global.Shorts", "includeLivestreams" to "$keys.Automatic Downloads Livestreams")) {
        FtSwitch(t(label), rule[key]?.isOn == true, { set(key, JsonPrimitive(it)) })
    }
    if (state.savesThumbnails) FtSwitch(t("$keys.Automatic Downloads Save Thumbnails"), rule["saveThumbnail"]?.isOn == true, { set("saveThumbnail", JsonPrimitive(it)) })
    val limits = listOfNotNull(
        Limit("minDurationSeconds", "Minimum Duration Seconds", "No Minimum", "clock"), Limit("maxDurationSeconds", "Maximum Duration Seconds", "No Maximum", "clock"),
        Limit("minFileSizeMb", "Minimum File Size MB", "No Minimum", "file-lines").takeIf { hasMedia }, Limit("maxFileSizeMb", "Maximum File Size MB", "No Maximum", "file-lines").takeIf { hasMedia },
        Limit("maxAgeDays", "Maximum Age Days", "Any Age", "clock", digits = 6),
    )
    FieldGrid(limits.map { limit ->
        { modifier ->
            CommitField(
                rule[limit.key]?.takeIf { it !is JsonNull }?.text.orEmpty(), t("$keys.${limit.label}"), modifier, KeyboardOptions(keyboardType = KeyboardType.Number),
                t("Form Inputs.${limit.placeholder}"), limit.icon, maxLength = limit.digits,
            ) { typed ->
                // Nothing, and zero, are no limit.
                set(limit.key, typed.filter(Char::isDigit).toLongOrNull()?.takeIf { it > 0 }?.let(::JsonPrimitive) ?: JsonNull)
            }
        }
    }, gap = 20.dp)
    FieldGrid(listOf(Triple("titleIncludes", "Title Includes", "Included Terms Example"), Triple("titleExcludes", "Title Excludes", "Excluded Terms Example")).map { (key, label, placeholder) ->
        { modifier -> CommitField(rule[key]?.text.orEmpty(), t("$keys.$label"), modifier, placeholder = t("Form Inputs.$placeholder"), icon = "filter", maxLength = 200) { set(key, JsonPrimitive(it)) } }
    }, gap = 20.dp)
    Text(t("$keys.Title Filter Hint"), color = Otx.colors.textTertiary, style = Otx.type.plainSmall)
}

private class Limit(val key: String, val label: String, val placeholder: String, val icon: String, val digits: Int = 9)
