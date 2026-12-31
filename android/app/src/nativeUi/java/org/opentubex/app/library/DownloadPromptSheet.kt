package org.opentubex.app.library

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import org.opentubex.app.core.formatNumber
import org.opentubex.app.core.t
import org.opentubex.app.design.BesideField
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtButtonIcon
import org.opentubex.app.design.FtCheckbox
import org.opentubex.app.design.FtHelp
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtLinearProgress
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtMultiSelect
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.SkeletonLine
import org.opentubex.app.design.Tone
import org.opentubex.app.design.TooltipArea
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.outlineBounds
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.design.userText
import org.opentubex.app.items.Effects
import org.opentubex.app.items.ItemList
import org.opentubex.app.items.act
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.showSheet
import org.opentubex.app.model.Choice
import org.opentubex.app.model.DownloadFolder
import org.opentubex.app.model.DownloadProgress
import org.opentubex.app.model.DownloadPrompt
import org.opentubex.app.model.Effect
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.PagesInput
import org.opentubex.app.model.PartSelection
import org.opentubex.app.settings.FormDialog
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.promptInset
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.watch.FollowRows

@Serializable
private data class SetOption(val page: String, val option: String, val value: JsonElement)

@Serializable
private data class TemplateInput(val page: String, val value: String)

@Serializable
private data class TemplateNameInput(val page: String, val name: String)

@Serializable
private data class Languages(val page: String, val languages: List<String>)

/** [positions] is `all`, `none`, or the positions of the parts to toggle. */
@Serializable
private data class ToggleParts(val page: String, val positions: JsonElement)

private val prompts = AtomicInteger()

/**
 * Chooses how something is downloaded, and shows how far that is.
 *
 * @param target what to download, as `downloads.prompt` takes it
 */
internal fun showDownloadPrompt(target: JsonElement, onClosed: () -> Unit) {
    // Each prompt is a page of its own to the core.
    val page = "download-${prompts.incrementAndGet()}"
    val input = JsonObject((target as? JsonObject).orEmpty() + ("page" to JsonPrimitive(page)))
    showSheet(null, { act("page.close", PagesInput(listOf(page))); onClosed() }, PromptPlace(1180.dp)) { close ->
        val state = rememberSlice<JsonObject, DownloadPrompt?>("downloads.prompt", input, null)
            ?: return@showSheet Box(Modifier.fillMaxWidth().padding(40.dp), Alignment.Center) { FtLoader() }
        Column(Modifier.fillMaxWidth().padding(horizontal = promptInset + 14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(state.title, color = Otx.colors.textSecondary, style = Otx.type.plainSmall.copy(fontSize = 13.6.sp))
            Text(state.name, Modifier.padding(top = 4.dp, bottom = 8.dp).semantics { heading() }, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center, style = Otx.type.sheetTitle.copy(fontSize = 19.2.sp, lineHeight = 24.7.sp).userText())
        }
        val progress = state.progress
        if (progress != null) Progress(page, progress, state.folder, close) else Options(page, state, close)
    }
}

@Composable
private fun ColumnScope.Options(page: String, state: DownloadPrompt, close: () -> Unit) {
    fun set(option: String, value: JsonElement) = act("downloads.prompt.set", SetOption(page, option, value))
    Templates(page, state)
    val list = rememberLazyListState()
    var picksVideos by rememberSaveable { mutableStateOf(false) }
    val videos = rememberItemList(state.selection?.list)
    val chapters = rememberItemList(state.chapters?.list)
    val isInvalid = !state.options.errors.isEmpty
    val isPhone = Otx.window.isPhone
    var showsAdvanced by rememberSaveable(isPhone) { mutableStateOf(!isPhone || isInvalid) }
    // Opens to show an error, and stays open once it is fixed.
    LaunchedEffect(isInvalid) { if (isInvalid) showsAdvanced = true }
    LazyColumn(Modifier.weight(1f, fill = false).ftScrollbar(list), list, PaddingValues(start = promptInset + 12.dp, top = 2.dp, end = promptInset + 12.dp, bottom = 11.dp)) {
        val selection = state.selection
        if (selection != null && selection.total > 1) item("videos") {
            Expandable(t("Downloads.Videos Selected", "selected" to formatNumber(selection.count), "total" to formatNumber(selection.total)), picksVideos, {
                picksVideos = !picksVideos
                if (picksVideos) act("downloads.prompt.loadVideos", PageInput(page))
            }) { Parts(selection, videos) { act("downloads.prompt.toggleVideos", ToggleParts(page, it)) } }
        }
        item("format") {
            Column {
                // In this item, as the list would keep its place below an item that appears above.
                state.lookupError?.let { LookupError(page, it) }
                Format(page, state, ::set)
            }
        }
        item("advanced") {
            Expandable(t("Settings.Categories.Advanced"), showsAdvanced, { showsAdvanced = !showsAdvanced }) { Advanced(page, state, chapters, ::set) }
        }
    }
    Folder(state.folder, top = 19.dp) {
        if (state.folder.canReset) FtIconButton("xmark", t("Form Inputs.Use Default Path"), { set("folder", JsonPrimitive("")) })
        FtButton(state.folder.label, { act("downloads.prompt.chooseFolder", PageInput(page)) }, Modifier.padding(5.dp), icon = "folder-open")
    }
    var isStarting by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    FtButtonGroup(Modifier.fillMaxWidth().padding(horizontal = promptInset + 12.dp)) {
        FtButton({
            isStarting = true
            scope.launch {
                val isDone = ask<PageInput, Boolean>("downloads.prompt.start", PageInput(page)) == true
                isStarting = false
                if (isDone) close()
            }
        }, tone = Tone.Primary, enabled = state.canStart && !isStarting) {
            FtButtonIcon("download")
            Text(t("Downloads.Download"))
        }
        FtButton(t("Cancel"), close, icon = "xmark", variant = ButtonVariant.Outlined)
    }
}

/** A set of options that was saved, and what can be done with the current one. */
@Composable
private fun Templates(page: String, state: DownloadPrompt) = Row(Modifier.padding(start = promptInset + 12.dp, end = promptInset + 12.dp, bottom = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
    FtSelect(t("Downloads.Template"), state.templates.map { SelectOption(it.value, it.label) }, state.template, { act("downloads.prompt.selectTemplate", TemplateInput(page, it)) }, Modifier.weight(1f), icon = "download", searchable = false)
    var isNaming by rememberSaveable { mutableStateOf(false) }
    if (state.template == "unsaved") FtIconButton("floppy-disk", t("Downloads.Save Template"), { isNaming = true }, variant = IconButtonVariant.Accent, size = 48.dp)
    else if (state.canDeleteTemplate) FtIconButton("trash", t("Downloads.Delete Template"), { act("downloads.prompt.deleteTemplate", PageInput(page)) }, variant = IconButtonVariant.Destructive, size = 48.dp)
    if (isNaming) NameDialog(state.options.errors.isEmpty, state.templateName, { isNaming = false }) { ask<TemplateNameInput, Boolean>("downloads.prompt.saveTemplate", TemplateNameInput(page, it)) == true }
}

@Composable
private fun NameDialog(isValid: Boolean, initial: String, onClosed: () -> Unit, onSave: suspend (String) -> Boolean) {
    var name by rememberSaveable { mutableStateOf(initial) }
    val isReady = name.isNotBlank() && isValid
    val scope = rememberCoroutineScope()
    var isSaving by remember { mutableStateOf(false) }
    fun save(close: () -> Unit) {
        if (!isReady || isSaving) return
        isSaving = true
        scope.launch {
            // Stays open for another name when a template already has this one.
            if (onSave(name.trim())) close() else isSaving = false
        }
    }
    FormDialog(t("Downloads.Save Template"), onClosed, buttons = { close ->
        FtButton(t("Downloads.Save Template"), { save(close) }, icon = "floppy-disk", tone = Tone.Primary, enabled = isReady && !isSaving)
        FtButton(t("Cancel"), close, icon = "xmark", variant = ButtonVariant.Outlined)
    }) {
        FtTextField(name, { name = it }, t("Downloads.Template Name"), Modifier.fillMaxWidth(), icon = "hashtag", placeholder = t("Form Inputs.Template Name Example"), maxLength = 100, onSubmit = { save(onClosed) })
    }
}

/** Opens like a `details` element of the page does, with its triangle before the label. */
@Composable
private fun Expandable(label: String, isOpen: Boolean, onToggle: () -> Unit, content: @Composable () -> Unit) = Column {
    val interactions = remember { MutableInteractionSource() }
    val color = Otx.colors.text
    val closed = if (LocalLayoutDirection.current == LayoutDirection.Rtl) 180f else 0f
    Row(
        Modifier
            .fillMaxWidth()
            .pressSurface(interactions, PressStyle(Color.Transparent, Otx.colors.pressed, Otx.colors.pressed, 12.dp * Otx.shapes.roundness, focus = Otx.colors.primary))
            .clickable(interactions, indication = null, role = Role.Button, onClick = onToggle)
            .semantics { if (isOpen) collapse { onToggle(); true } else expand { onToggle(); true } }
            .heightIn(min = 48.dp),
        Arrangement.spacedBy(3.dp),
        Alignment.CenterVertically,
    ) {
        Canvas(Modifier.size(10.5.dp).graphicsLayer { rotationZ = if (isOpen) 90f else closed }) {
            drawPath(Path().apply { moveTo(0f, 0f); lineTo(size.width * 0.87f, size.height / 2); lineTo(0f, size.height); close() }, color)
        }
        Text(label, Modifier.weight(1f), style = Otx.type.plain)
    }
    if (isOpen) content()
}

/** The parts of a download, to leave some out. Their list stays short, so that the other options remain within reach. */
@Composable
private fun Parts(selection: PartSelection, parts: ItemList?, onToggle: (JsonElement) -> Unit) = Column {
    if (selection.list != null) {
        val state = if (selection.allSelected) ToggleableState.On else if (selection.count == 0) ToggleableState.Off else ToggleableState.Indeterminate
        FtCheckbox(t("Select all"), state, { onToggle(JsonPrimitive(if (state == ToggleableState.On) "none" else "all")) }, Modifier.padding(horizontal = 8.dp))
    }
    val height = (Otx.window.height * 0.4f).coerceAtMost(360.dp)
    val rows = rememberLazyListState()
    if (parts != null) FollowRows(parts, rows)
    if (parts != null) LazyColumn(Modifier.heightIn(max = height).background(Otx.colors.cardInset, Otx.shapes.medium), rows, PaddingValues(horizontal = 12.dp, vertical = 4.dp)) {
        items(parts.count, { parts.key(it) }) { index ->
            val part = parts[index]
            if (part == null) SkeletonLine(Modifier.padding(vertical = 16.dp), 0.7f)
            else FtCheckbox("${part.position}. ${part.title}", part.selected, { onToggle(buildJsonArray { add(part.position ?: 0) }) })
        }
    }
    selection.notice?.let { Text(it, Modifier.padding(top = 8.dp), Otx.colors.textSecondary, style = Otx.type.supporting) }
    selection.error?.let { Text(it, Modifier.padding(top = 8.dp), Otx.colors.errorText, style = Otx.type.supporting) }
}

@Composable
private fun LookupError(page: String, reason: String) = FtStatusMessage(
    t("Downloads.Details Not Loaded"), Modifier.padding(vertical = 7.dp), description = reason.ifEmpty { null }, isError = true, compact = true,
    actions = { FtButton(t("User Playlists.SinglePlaylistView.Retry"), { act("downloads.prompt.retryLookup", PageInput(page)) }, icon = "arrows-rotate") },
)

private fun options(choices: List<Choice>) = choices.map { choice ->
    SelectOption(choice.value, choice.label, choice.icon, detail = listOfNotNull(choice.detail, choice.size?.let { "≈ $it" }).joinToString(" • ").ifEmpty { null })
}

@Composable
private fun Format(page: String, state: DownloadPrompt, set: (String, JsonElement) -> Unit) = Column(Modifier.padding(top = 17.dp, bottom = 9.dp), Arrangement.spacedBy(13.4.dp)) {
    val options = state.options
    val values = options.values
    val isVideo = values.mode == "video"
    val fields = listOfNotNull<@Composable (Modifier) -> Unit>(
        { FtSelect(t("Downloads.Media Type"), options(options.modes), values.mode, { set("mode", JsonPrimitive(it)) }, it) },
        { FtSelect(t("Downloads.Maximum Resolution"), options(options.qualities), values.quality, { set("quality", JsonPrimitive(it)) }, it, enabled = isVideo, loading = state.loadingSizes && isVideo) },
        { FtSelect(t("Downloads.Container"), options(options.containers), values.videoFormat, { set("videoFormat", JsonPrimitive(it)) }, it, enabled = isVideo) },
        {
            val chosen = if (isVideo) values.videoCodec else if (options.subtitlesOnly) values.subtitleFormat else values.audioFormat
            FtSelect(options.format.label, options(options.format.choices), chosen, { set("format", JsonPrimitive(it)) }, it, loading = state.loadingSizes && values.mode == "audio")
        },
        state.audio?.let { audio ->
            { modifier ->
                val label = t("Video.Player.Audio Tracks")
                val tracks = audio.tracks.map { SelectOption(it.value, it.label) }
                if (audio.multiple) FtMultiSelect(
                    label, tracks, audio.selected.toSet(),
                    // In the order of the tracks. At least one stays, as a video without sound is not offered.
                    { picked -> if (picked.isNotEmpty()) act("downloads.prompt.setAudio", Languages(page, audio.tracks.map(Choice::value).filter { it in picked })) }, modifier, t("Downloads.Automatic"), "headphones", loading = audio.loading, enabled = audio.enabled,
                ) else FtSelect(label, tracks, audio.selected.firstOrNull().orEmpty(), { act("downloads.prompt.setAudio", Languages(page, listOf(it))) }, modifier, icon = "headphones", loading = audio.loading, enabled = audio.enabled)
            }
        },
    )
    val columns = if (Otx.window.isPhone || Otx.window.isNarrow) 1 else 2
    for (row in fields.chunked(columns)) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp)) {
        for (field in row) field(Modifier.weight(1f))
        repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
    }
}

/** A part of the options of a download, also of the templates in the settings. */
@Composable
internal fun OptionSection(name: String? = null, content: @Composable ColumnScope.() -> Unit) = Column(Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
    if (name != null) Text(name, Modifier.padding(bottom = 12.dp).semantics { heading() }, style = Otx.type.plain.copy(fontWeight = FontWeight.Bold))
    content()
}

@Composable
private fun Advanced(page: String, state: DownloadPrompt, chapters: ItemList?, set: (String, JsonElement) -> Unit) = Column {
    val options = state.options
    val values = options.values
    val hasMedia = !options.subtitlesOnly
    @Composable
    fun OptionSwitch(option: String, label: String, isOn: Boolean, modifier: Modifier = Modifier, isEnabled: Boolean = hasMedia, help: String? = null) =
        FtSwitch(t(label), isOn, { set(option, JsonPrimitive(it)) }, modifier, enabled = isEnabled, after = help?.let { { FtHelp(t(it)) } })
    @Composable
    fun OptionField(option: String, value: String, label: String, icon: String, placeholder: String, modifier: Modifier = Modifier, isEnabled: Boolean = true, error: String? = null, accept: (String) -> String = { it }) {
        val text = rememberTypedText(value) { set(option, JsonPrimitive(it)) }
        FtTextField(
            text.value, { text.type(accept(it)) }, label, modifier.fillMaxWidth().outlineBounds(), icon = icon, placeholder = placeholder, supportingText = error, isError = error != null, enabled = isEnabled,
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
        )
    }

    OptionSection {
        Row(Modifier.padding(top = 7.dp), verticalAlignment = Alignment.CenterVertically) {
            OptionField("filenameTemplate", values.filenameTemplate, t("Downloads.File Name Template"), "file-lines", "{title}.{ext}", Modifier.weight(1f), error = options.errors.filename)
            FtHelp(options.filenameHelp, Modifier.padding(horizontal = 8.dp))
        }
    }
    OptionSection(t("Downloads.Time Range and Chapters")) {
        Row(Modifier.align(Alignment.CenterHorizontally).widthIn(max = 500.dp).padding(top = 7.dp), Arrangement.spacedBy(12.dp)) {
            OptionField("startTime", values.startTime, t("Downloads.Start Time"), "clock", "HH:MM:SS", Modifier.weight(1f), hasMedia, options.errors.startTime, ::typedTime)
            BesideField(Modifier.outlineBounds()) { Text("–", Modifier.clearAndSetSemantics {}, style = Otx.type.plain) }
            OptionField("endTime", values.endTime, t("Downloads.End Time"), "clock", "HH:MM:SS", Modifier.weight(1f), hasMedia, options.errors.endTime, ::typedTime)
        }
        SwitchGrid(
            Modifier.padding(top = 16.dp),
            listOf(
                { OptionSwitch("preciseCuts", "Downloads.Precise Cuts", hasMedia && values.preciseCuts, it, help = "Downloads.Precise Cuts Help") },
                { OptionSwitch("splitChapters", "Downloads.Split by Chapters", hasMedia && values.splitChapters, it) },
            ),
        )
        state.chapters?.let { selection ->
            Box(Modifier.padding(top = 16.dp)) { Parts(selection, chapters) { act("downloads.prompt.toggleChapters", ToggleParts(page, it)) } }
        }
    }
    OptionSection(t("Settings.SponsorBlock Settings.SponsorBlock Settings")) {
        val removes = hasMedia && values.removeSponsorblock
        OptionSwitch("removeSponsorblock", "Downloads.Remove Segments", removes, Modifier.align(Alignment.CenterHorizontally).padding(top = 4.dp))
        val columns = if (Otx.window.isNarrow) 1 else 2
        Row(Modifier.align(Alignment.CenterHorizontally).alpha(if (removes) 1f else 0.4f), Arrangement.spacedBy(18.dp)) {
            for (column in 0 until columns) Column(Modifier.width(IntrinsicSize.Max), Arrangement.spacedBy(2.dp)) {
                for ((index, category) in options.sponsorBlockCategories.withIndex()) if (index % columns == column) FtCheckbox(category.label, category.value in values.sponsorBlockCategories, {
                    if (removes) set("sponsorBlockCategories", buildJsonArray {
                        for (other in options.sponsorBlockCategories) if ((other.value in values.sponsorBlockCategories) != (other.value == category.value)) add(other.value)
                    })
                })
            }
        }
    }
    OptionSection(t("Downloads.Subtitles and Metadata")) {
        val hasSubtitles = options.subtitlesOnly || values.includeSubtitles
        val switches = listOfNotNull<@Composable (Modifier) -> Unit>(
            { OptionSwitch("embedThumbnail", "Downloads.Embed Cover Art", hasMedia && values.embedThumbnail, it) },
            { OptionSwitch("embedMetadata", "Downloads.Embed Metadata", hasMedia && values.embedMetadata, it) },
            { OptionSwitch("includeSubtitles", "Downloads.Include Subtitles", hasSubtitles, it) },
            { OptionSwitch("embedSubtitles", "Downloads.Embed Subtitles", hasMedia && values.embedSubtitles, it, hasMedia && hasSubtitles) },
            if (state.canSaveChat) { modifier -> OptionSwitch("saveChat", "Downloads.Save Chat Replay", hasMedia && values.saveChat, modifier) } else null,
        )
        SwitchGrid(Modifier, switches)
        val label = t("Downloads.Subtitle Languages")
        val tracks = state.subtitles.tracks
        if (tracks != null) {
            val translations = t("Video.Player.Auto-translate")
            FtMultiSelect(
                label, tracks.map { SelectOption(it.value, it.label, group = if (it.translation) translations else null) }, state.subtitles.selected.toSet(),
                { picked -> act("downloads.prompt.setSubtitles", Languages(page, tracks.map { it.value }.filter { it in picked })) }, Modifier.fillMaxWidth().padding(top = 23.dp).outlineBounds(),
                state.subtitles.emptyLabel, "language", searchable = true, loading = state.subtitles.loading, enabled = state.subtitles.enabled,
            )
        } else Row(Modifier.padding(top = 23.dp), verticalAlignment = Alignment.CenterVertically) {
            OptionField("subtitleLanguages", values.subtitleLanguages, label, "language", "en.*,de.*", Modifier.weight(1f), state.subtitles.enabled)
            FtHelp(t("Downloads.Subtitle Languages Help"), Modifier.padding(horizontal = 8.dp))
        }
    }
    OptionSection { OptionField("customArgs", values.customArgs, t("Downloads.Additional yt-dlp Arguments"), "terminal", t("Form Inputs.Download Arguments Hint"), Modifier.padding(top = 7.dp)) }
}

/** Switches in two columns, or in one on phones. */
@Composable
private fun SwitchGrid(modifier: Modifier, switches: List<@Composable (Modifier) -> Unit>) = Column(modifier, Arrangement.spacedBy(16.dp)) {
    val columns = if (Otx.window.isPhone || Otx.window.isNarrow) 1 else 2
    for (row in switches.chunked(columns)) Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        for (switch in row) switch(Modifier.weight(1f))
        repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
    }
}

@Composable
private fun Folder(folder: DownloadFolder, top: Dp, actions: @Composable () -> Unit = {}) = FlowRow(
    Modifier.fillMaxWidth().padding(start = promptInset + 12.dp, top = top, end = promptInset + 12.dp, bottom = 5.dp), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        FtIcon("folder-open", null, Modifier.size(19.2.dp))
        TooltipArea(folder.name, Modifier.weight(1f, fill = false)) { Text(folder.name, style = Otx.type.plain) }
    }
    actions()
}

@Composable
private fun ColumnScope.Progress(page: String, progress: DownloadProgress, folder: DownloadFolder, close: () -> Unit) {
    Column(Modifier.weight(1f, fill = false).scrollsWithBar().fillMaxWidth().padding(start = promptInset + 20.dp, top = 50.dp, end = promptInset + 20.dp, bottom = 30.dp), Arrangement.spacedBy(8.dp)) {
        if (progress.showsProgress) FtLinearProgress(progress.percent?.let { percent -> { percent / 100f } }, Modifier.fillMaxWidth())
        DownloadStatus(progress.text, progress.since, Modifier.fillMaxWidth(), Otx.type.body.copy(textAlign = TextAlign.Center), Otx.colors.text)
        DownloadDetailLine(progress.output, progress.transfer, keepsPlace = progress.showsProgress, Modifier.align(Alignment.CenterHorizontally))
        ActiveVideos(progress.videos)
        for (warning in progress.warnings) DownloadWarning(warning)
        progress.notice?.let { DownloadWarning(it) }
        DownloadFailure(progress.error, progress.hint)
    }
    Folder(folder, top = 30.dp)
    FtButtonGroup(Modifier.fillMaxWidth().padding(horizontal = promptInset + 12.dp)) {
        if (progress.canStop) FtButton(t("Downloads.Stop Recording"), { act("downloads.prompt.stop", PageInput(page)) }, icon = "stop")
        if (progress.canCancel) FtButton(t("Downloads.Cancel Download"), { act("downloads.prompt.cancel", PageInput(page)) }, icon = "circle-xmark", tone = Tone.Destructive)
        FtButton(t("Downloads.Open Downloads"), { close(); Effects.run(Effect.Settings("downloads")) }, icon = "download", variant = ButtonVariant.Outlined)
        FtButton(t("Close"), close, icon = "xmark", variant = ButtonVariant.Outlined)
    }
}
