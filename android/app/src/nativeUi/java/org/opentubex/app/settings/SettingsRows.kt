package org.opentubex.app.settings

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.items.cards.LinkedText

/** Shows a row by itself, for other screens that offer a setting. It needs the scope of [SettingsScreen]. */
@Composable
internal fun RowContent(row: SettingsRow) {
    val custom = CustomRows[row.id] ?: CustomControls[row.control]
    if (custom != null) return custom(row)
    val enabled = !rememberDisabled(row.id).value
    val actions = LocalSettingsScope.current.actions
    when (row.control) {
        "switch" -> {
            val on = rememberValue(row.settingId).value.isOn != row.inverted
            if (row.placement == "compact") CompactSwitch(row, on, enabled) { actions.change(row, it != row.inverted) }
            else SwitchRow(row, on, enabled) { actions.change(row, it != row.inverted) }
        }
        "select" -> SelectRow(row, enabled)
        "preset" -> PresetRow(row)
        "multiselect" -> if (row.placement == "field") FieldRow(row) { MultiSelect(row, enabled, it, showsLabel = true) } else RowFrame(row, control = { MultiSelect(row, enabled, it) })
        "slider" -> if (row.icon == null) LooseSlider(row, enabled) else RowFrame(row, control = { SettingSlider(row, enabled, it.padding(vertical = 5.dp)) })
        "text", "password", "number" -> Column {
            SettingField(row, enabled)
            for (detail in row.details) DetailContent(detail, Modifier)
        }
        // The rows below it are a block of their own.
        "path" -> Box(Modifier.padding(top = if (row.id == "thumbnailFolderPath") 12.dp else 0.dp, bottom = if (row.id == "ytDlpDownloadFolderPath") 8.dp else 0.dp)) { PathField(row) }
        "button" -> ButtonRow(row)
        "link" -> LinkText(row)
        "info" -> InfoText(row, enabled)
        "chips" -> ChipsRow(row)
        "checkboxlist", "checkbox-list" -> CheckboxListRow(row, enabled)
        "subpage" -> SubpageRow(row)
        else -> error("No control ${row.control} for ${row.id}")
    }
}

/** An extra control below the text of a row. */
@Composable
internal fun DetailContent(detail: SettingsRow, modifier: Modifier) {
    if (rememberHidden(detail.id).value) return
    val custom = CustomRows[detail.id] ?: CustomControls[detail.control]
    if (custom != null) return Box(modifier.padding(top = if (detail.control == "switch") 0.dp else 8.dp)) { custom(detail) }
    val enabled = !rememberDisabled(detail.id).value
    val actions = LocalSettingsScope.current.actions
    when (detail.control) {
        "switch" -> Row(modifier, verticalAlignment = Alignment.CenterVertically) {
            FtSwitch(
                detail.label(), rememberValue(detail.settingId).value.isOn != detail.inverted, { actions.change(detail, it != detail.inverted) },
                enabled = enabled, trailing = true, after = { RowMarksOnly(detail) },
            )
        }
        "slider" -> Column(modifier.padding(top = 8.dp)) {
            MarkedLabel(detail.label(), Otx.type.body, detail.tooltip(), rememberMarks(detail), detail.performanceImpact, detail.isNew)
            SettingSlider(detail, enabled, Modifier.fillMaxWidth())
        }
        "button" -> ActionButton(detail, modifier.padding(top = 8.dp, bottom = 5.dp))
        "info" -> Text(detail.label(), modifier.padding(top = 8.dp), Otx.colors.textSecondary, style = Otx.type.supporting)
        "link" -> LinkText(detail, modifier)
        else -> error("No control ${detail.control} below ${detail.id}")
    }
}

// --- Selects

@Composable
internal fun rememberChoices(row: String): State<RowChoices?> = rememberSlice("settings.choices", RowInput(row))

internal fun SettingsTree.Option.toSelectOption(row: SettingsRow? = null) = SelectOption<JsonElement>(
    // Among colors, a choice without one has an empty ring.
    value, name(), icon, color = swatch?.let(::parseHexColor) ?: Color.Transparent.takeIf { row?.options?.any { it.swatch != null } == true }, group = groupLabelKey?.let { t(it) },
    font = if (row?.id == "appFont") OtxFonts.family(value.text) else null,
)

private fun CoreOption.toSelectOption() = SelectOption<JsonElement>(value, label, icon, color = swatch?.let(::parseHexColor), enabled = !disabled && !locked)

/** The options of a row with the chosen value, from the tree or the core. Null while the core has not told them. */
@Composable
internal fun rememberSelect(row: SettingsRow): Pair<JsonElement, List<SelectOption<JsonElement>>>? {
    val own by rememberValue(row.settingId)
    val source = if (row.coreOptions) row.id else row.optionsSameAs
    if (source == null) return own to remember(row, org.opentubex.app.core.Translations.catalog) { row.options.map { it.toSelectOption(row) } }
    val choices = rememberChoices(source).value ?: return null
    return (if (row.coreOptions) choices.value else own) to remember(choices) { choices.options.map { it.toSelectOption() } }
}

@Composable
private fun SelectRow(row: SettingsRow, enabled: Boolean) {
    val actions = LocalSettingsScope.current.actions
    val (value, options) = rememberSelect(row) ?: (JsonPrimitive("") to emptyList())
    val icon = if (row.iconFromOption) options.find { it.value == value }?.icon ?: row.icon else row.icon
    val select: @Composable (Modifier) -> Unit = { FtSelect(row.label(), options, value, { actions.change(row, it) }, it, icon, enabled = enabled) }
    if (row.placement == "field") return FieldRow(row, select)
    if (row.placement == "centered") {
        val isMode = row.id == "externalSoftwareUpdateMode"
        return CenteredField(
            if (isMode) Modifier.padding(top = 18.dp + 10.dp * Otx.density, bottom = 10.dp) else Modifier.fieldRoom(),
            if (isMode) 250.dp else 340.dp, row.fieldInset(), { RowMarksOnly(row) },
        ) { select(Modifier.changedMark(rememberMarks(row).isChanged)) }
    }
    // The tile keeps its place while the core has not told the options.
    RowFrame(row, icon = icon ?: "".takeIf { row.iconFromOption }, control = {
        FtSelect(row.label(), options, value, { actions.change(row, it) }, it, showsLabel = false, searchable = row.searchable || options.size > 10, enabled = enabled)
    })
}

/** A select with its name in its outline. The help and marks beside it are in the room that it keeps at its end. */
@Composable
private fun FieldRow(row: SettingsRow, field: @Composable (Modifier) -> Unit) {
    // Those of the external software do not get narrower for more marks.
    val end = if (row.id == "ytDlpChannel") 72.dp else if (row.id.startsWith("ytDlp")) 70.dp else null
    val (start, top, bottom) = when (row.id) {
        "ytDlpChannel" -> Triple(26.dp, 10.dp, 10.dp)
        "ytDlpPlaybackAuthMode" -> Triple(12.dp, 18.dp, 18.dp)
        else -> Triple(12.dp, 10.dp, 10.dp)
    }
    Row(Modifier.widthIn(max = if (end == null) Dp.Infinity else start + 340.dp + end).fillMaxWidth().padding(start = start, top = top, bottom = bottom).changedMark(rememberMarks(row).isChanged, inset = 0.dp)) {
        field(Modifier.weight(1f).outlineBounds())
        // Without marks, it keeps as much room as there is at the start.
        Box((if (end != null) Modifier.width(end) else Modifier).padding(start = 8.dp, end = 4.dp).height(fieldHeight()), Alignment.CenterStart) { RowMarksOnly(row) }
    }
}

/** The chosen values of a row that has a list, or a setting for each of its options. */
@Composable
internal fun rememberChosen(row: SettingsRow): Set<JsonElement> {
    if (row.coreOptions) return (rememberChoices(row.id).value?.value as? JsonArray)?.toSet().orEmpty()
    if (row.settingIds.isNotEmpty()) return row.options.filter { Settings.values[it.value.text]?.isOn == true }.mapTo(LinkedHashSet()) { it.value }
    return (rememberValue(row.settingId).value as? JsonArray)?.toSet().orEmpty()
}

private fun SettingsActions.choose(row: SettingsRow, order: List<JsonElement>, chosen: Set<JsonElement>) =
    change(row, JsonArray(order.filter(chosen::contains) + chosen.filterNot(order::contains)))

@Composable
private fun MultiSelect(row: SettingsRow, enabled: Boolean, modifier: Modifier, showsLabel: Boolean = false) {
    val actions = LocalSettingsScope.current.actions
    val options = rememberSelect(row)?.second.orEmpty()
    FtMultiSelect(
        row.label(), options, rememberChosen(row), { actions.choose(row, options.map { it.value }, it) }, modifier,
        row.emptyLabelKey?.let { t(it) }.orEmpty(), row.icon, showsLabel, enabled = enabled,
    )
}

@Composable
private fun CheckboxListRow(row: SettingsRow, enabled: Boolean) {
    val actions = LocalSettingsScope.current.actions
    val chosen = rememberChosen(row)
    val options = if (row.coreOptions) rememberChoices(row.id).value?.options.orEmpty() else row.options.map { CoreOption(it.value, it.name(), it.icon) }
    Column(Modifier.fillMaxWidth().changedMark(rememberMarks(row).isChanged).padding(top = 2.dp + 16.dp * Otx.density, bottom = 16.dp * Otx.density), horizontalAlignment = Alignment.CenterHorizontally) {
        // As wide as the title or the longest name, so that the boxes line up in the middle.
        Column(Modifier.width(IntrinsicSize.Max)) {
            MarkedLabel(
                row.label(), Otx.type.rowTitle.copy(fontSize = 18.72.sp, lineHeight = 24.6.sp, fontWeight = FontWeight.Bold), row.tooltip(), rememberMarks(row), row.performanceImpact, row.isNew,
                Modifier.align(Alignment.CenterHorizontally),
            )
            for (option in options) {
                FtCheckbox(option.label, option.value in chosen || option.locked, { on ->
                    actions.choose(row, options.map { it.value }, if (on) chosen + option.value else chosen - option.value)
                }, enabled = enabled && !option.disabled && !option.locked)
            }
        }
    }
}

// --- Sliders

@Composable
private fun LooseSlider(row: SettingsRow, enabled: Boolean) =
    SettingSlider(row, enabled, Modifier.padding(start = 20.dp, top = 32.dp, end = 13.dp, bottom = 5.dp).fillMaxWidth(), showsLabel = true)

/** @param showsLabel puts the name and the value above, for a slider that stands by itself */
@Composable
internal fun SettingSlider(row: SettingsRow, enabled: Boolean, modifier: Modifier, showsLabel: Boolean = false) {
    val actions = LocalSettingsScope.current.actions
    val max = rememberMaximum(row)
    // A size from a wider window shows at the end, without being changed.
    val value = (rememberValue(row.settingId).value.number ?: row.min).coerceAtMost(max)
    FtSlider(
        row.label(), value, { actions.change(row, numberValue(it)) }, row.min..max, row.step, modifier,
        format = { row.format(it) }, showsLabel = showsLabel, enabled = enabled, labelGap = 2.dp, after = { RowMarksOnly(row) },
    )
}

/** The view types that take a thumbnail size. */
private val SIZED_VIEW_TYPES = mapOf(
    "thumbnailSize" to listOf("listType", "homeListType", "subscriptionsListType", "userPlaylistsListType", "historyListType", "trendingListType", "popularListType", "twitchListType", "searchListType"),
    "playlistThumbnailSize" to listOf("playlistViewType"),
)

/** Larger cards cannot fit two per row on a phone, see src/renderer/composables/useThumbnailSizeSlider.js. No video starts faster than the fastest speed. */
@Composable
internal fun rememberMaximum(row: SettingsRow): Float {
    if (row.settingId == "defaultPlayback") return rememberSetting("maxVideoPlaybackRate", row.max).value
    val viewTypes = SIZED_VIEW_TYPES[row.settingId]
    if (viewTypes == null || !Otx.window.isNarrow) return row.max
    val hasGrid by remember(viewTypes) { derivedStateOf { viewTypes.any { Settings.values[it]?.text in setOf("grid", "fullWidth") } } }
    return if (hasGrid) 100f else row.max
}

/** Whole numbers are saved without a fraction, like the WebView interface does. */
internal fun numberValue(value: Float): JsonPrimitive {
    val rounded = Math.round(value * 1000.0) / 1000.0
    return if (rounded == rounded.toLong().toDouble()) JsonPrimitive(rounded.toLong()) else JsonPrimitive(rounded)
}

internal fun SettingsRow.format(value: Float): String {
    if (minValueLabelKey != null && value <= min) return t(minValueLabelKey)
    return numberValue(value * displayFactor).content + unit
}

// --- Text

/** What to type, or an example of it. */
private fun SettingsRow.placeholderText(): String? = when {
    placeholderKey == null -> placeholder
    placeholderKey == "Form Inputs.Example" -> t(placeholderKey, "example" to if (id == "proxyPort") "1080" else "alex")
    else -> t(placeholderKey)
}

/**
 * A field for a setting. It saves while the user types, or after that for
 * settings whose text is checked or changed when it is saved.
 */
@Composable
internal fun SettingField(row: SettingsRow, enabled: Boolean, modifier: Modifier = Modifier.fieldRoom(row.id in FOLLOWING_FIELDS), action: FieldAction? = null) {
    val actions = LocalSettingsScope.current.actions
    val saved = rememberValue(row.settingId).value.text
    var text by remember(row.id) { mutableStateOf(saved) }
    var error by remember(row.id) { mutableStateOf<String?>(null) }
    val interactions = remember { MutableInteractionSource() }
    val focused by interactions.collectIsFocusedAsState()
    val waits = row.commitOn != null
    val current by rememberUpdatedState(text)
    val stored by rememberUpdatedState(saved)

    fun commit() {
        if (current == stored) return
        val typed = current
        actions.run {
            try {
                val used = actions.saveText(row, typed)
                error = null
                if (text == typed && used != null) text = used
            } catch (failure: CoreException) {
                if (failure.isRestart) throw failure
                error = failure.message
            }
        }
    }
    LaunchedEffect(focused, saved) { if (!focused) text = saved }
    if (waits) {
        var wasFocused by remember { mutableStateOf(false) }
        LaunchedEffect(focused) {
            if (wasFocused && !focused) commit()
            wasFocused = focused
        }
    }
    // Leaving the page saves what was typed last.
    DisposableEffect(row.id) { onDispose { commit() } }

    CenteredField(modifier, inset = row.fieldInset(), after = { RowMarksOnly(row) }) {
        val defaultText = row.supportingTextKey?.let { t(it, "value" to row.placeholder) }
        FtTextField(
            text,
            { next ->
                val accepted = if (row.control == "number") next.filter(Char::isDigit) else next
                text = accepted
                error = null
                if (!waits) actions.change(row, JsonPrimitive(accepted))
            },
            row.label(), Modifier.changedMark(rememberMarks(row).isChanged), placeholder = row.placeholderText(), icon = row.icon, supportingText = error ?: defaultText, isError = error != null,
            enabled = enabled, password = row.control == "password", action = action, onSubmit = { commit() }, onStepped = { if (waits) commit() }, maxLength = row.maxLength,
            keyboardOptions = KeyboardOptions(
                autoCorrectEnabled = false,
                keyboardType = when {
                    row.control == "number" || row.id == "proxyPort" -> KeyboardType.Number
                    row.control == "password" -> KeyboardType.Password
                    row.icon == "link" -> KeyboardType.Uri
                    else -> KeyboardType.Text
                },
            ),
            interactions = interactions,
        )
    }
}

/** Fields on the pages of downloads take more of a narrow card, and those of the proxy, which have nothing beside them, all of it. */
internal fun SettingsRow.fieldInset(): Dp = if (id.startsWith("proxy")) 0.dp else if (id.startsWith("ytDlp") || id.startsWith("thumbnail")) 32.dp else 40.dp

/** Fields that belong to the one above them. */
internal val FOLLOWING_FIELDS = setOf("invidiousInstanceCredentials", "invidiousInstancePassword", "yatteeUsername", "yatteePassword", "proxyPort", "proxyPassword")

/** A folder or file, which the system's picker chooses. */
@Composable
internal fun PathField(
    row: SettingsRow,
    clearLabel: String = t("Form Inputs.Use Default Path"),
    onBrowse: (suspend () -> Unit)? = null,
) {
    val scope = LocalSettingsScope.current
    val value = rememberValue(row.settingId).value.text
    val browse: () -> Unit = {
        scope.actions.run { if (onBrowse != null) onBrowse() else scope.files.folder()?.let { scope.actions.change(row, JsonPrimitive(it)) } }
    }
    CenteredField(
        Modifier.fieldRoom(), inset = if (row.tooltip() == null) 0.dp else row.fieldInset(),
        after = {
            if (value.isNotEmpty()) FtIconButton("xmark", clearLabel, { scope.actions.change(row, JsonPrimitive("")) })
            RowMarksOnly(row)
        },
    ) {
        FtTextField(
            displayPath(value), {}, row.label(), placeholder = row.placeholderText(), icon = row.icon,
            supportingText = row.supportingTextKey?.takeIf { value.isEmpty() }?.let { t(it) }, readOnly = true, action = FieldAction("folder-open", t("Form Inputs.Browse"), onClick = browse),
        )
    }
}

/** The help and marks of a row whose control carries its name. */
@Composable
internal fun RowMarksOnly(row: SettingsRow) = MarkedLabel("", Otx.type.body, row.tooltip(), rememberMarks(row), row.performanceImpact, row.isNew)

// --- Buttons and links

@Composable
private fun CompactSwitch(row: SettingsRow, checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) = Box(Modifier.fillMaxWidth().padding(vertical = 8.dp), Alignment.Center) {
    FtSwitch(row.label(), checked, onChange, Modifier.changedMark(rememberMarks(row).isChanged, inset = 0.dp), enabled = enabled, after = { RowMarksOnly(row) })
}

@Composable
internal fun ActionButton(row: SettingsRow, modifier: Modifier = Modifier, label: String = row.buttonLabelKey?.let { t(it) } ?: row.label()) {
    val scope = LocalSettingsScope.current
    val action = RowActions[row.id]
    val onOpen = LocalOnOpen.current
    var isRunning by remember { mutableStateOf(false) }
    FtButton(
        label,
        {
            onOpen()
            val subpage = row.subpages.firstOrNull()
            if (subpage != null) scope.place.openSubpage(subpage.id)
            else scope.actions.run({ isRunning = false }) {
                isRunning = true
                try {
                    (action ?: error("No action for ${row.id}"))(scope)
                } finally {
                    isRunning = false
                }
            }
        },
        modifier, row.icon, enabled = !isRunning && !rememberDisabled(row.id).value,
    )
}

private data class ButtonSpace(val top: Dp = 5.dp, val bottom: Dp = 5.dp, val width: Dp? = null)

/** Buttons that belong together keep more space around them than between them, and some share a width. */
private val ButtonSpaces = mapOf(
    "openDownloads" to ButtonSpace(top = 20.dp, width = 300.dp),
    "manageDownloadTemplates" to ButtonSpace(width = 300.dp),
    "manageAutomaticDownloads" to ButtonSpace(bottom = 11.dp),
)

@Composable
private fun ButtonRow(row: SettingsRow) {
    if (row.placement == null && row.settingId != null) return RowFrame(row, end = null, control = { Box(it, Alignment.CenterEnd) { ActionButton(row) } })
    val (top, bottom, width) = ButtonSpaces[row.id] ?: ButtonSpace()
    Column(Modifier.fillMaxWidth().padding(top = top, bottom = bottom), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            ActionButton(row, Modifier.weight(1f, fill = false).then(if (width != null) Modifier.widthIn(max = width).fillMaxWidth() else Modifier))
            row.tooltip()?.let { FtHelp(it, Modifier.padding(start = 8.dp)) }
            row.marksOf?.let { SettingsTree.loaded?.row(it) }?.let { ListMarks(it, Modifier.padding(start = 8.dp)) }
        }
        row.hintKey?.let { ButtonHint(it) }
    }
}

/** The userscript whose saved speeds can be imported. */
private const val SPEED_SCRIPT = "Youtube Speed By Channel"
private const val SPEED_SCRIPT_URL = "https://greasyfork.org/scripts/397614-youtube-speed-by-channel"

@Composable
private fun ButtonHint(key: String) {
    val host = LocalSettingsScope.current.host
    // Links to help stay underlined in the WebView interface too.
    val links = TextLinkStyles(SpanStyle(Otx.colors.text, textDecoration = TextDecoration.Underline))
    val text = t(key, "script" to SPEED_SCRIPT)
    val shown = buildAnnotatedString {
        append(text)
        val start = text.indexOf(SPEED_SCRIPT)
        if (start >= 0) addLink(LinkAnnotation.Clickable(SPEED_SCRIPT_URL, links) { host.openLink(SPEED_SCRIPT_URL) }, start, start + SPEED_SCRIPT.length)
    }
    LinkedText(shown, Otx.type.supporting.copy(textAlign = TextAlign.Center), Modifier.padding(top = 23.dp, bottom = 7.dp), Otx.colors.textSecondary)
}

/** A text between the rows. It dims with the settings that it is about. */
@Composable
private fun InfoText(row: SettingsRow, enabled: Boolean) {
    val text = buildAnnotatedString {
        append(row.label())
        row.warningKey?.let { withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(" ${t(it)}") } }
    }
    val isNote = row.id == "voiceOverTranslationSources"
    Hint(
        text, Modifier.alpha(if (enabled) 1f else 0.38f).then(if (isNote) Modifier.padding(horizontal = 13.dp, vertical = 4.dp) else Modifier),
        if (row.warningKey != null) Otx.colors.text else Otx.colors.textSecondary, style = if (isNote) Otx.type.plain.copy(fontSize = 14.4.sp, lineHeight = 18.7.sp) else Otx.type.plain,
    )
}

/** Actions that share a row, or more rows where they don't fit in one. */
@Composable
internal fun ActionsRow(row: SettingsRow) = FtButtonGroup(Modifier.fillMaxWidth(), gap = 10.dp, spreads = true) {
    ActionButton(row)
    for (id in SharedActions.getValue(row.id)) SettingsTree.loaded?.row(id)?.let { ActionButton(it) }
}

@Composable
private fun SubpageRow(row: SettingsRow) {
    val place = LocalSettingsScope.current.place
    LinkRow(row) { place.openSubpage(row.subpages.first().id) }
}

@Composable
internal fun LinkText(row: SettingsRow, modifier: Modifier = Modifier) {
    val scope = LocalSettingsScope.current
    val action = RowActions[row.id]
    val isHelp = row.id == "importHelp"
    Box(modifier.fillMaxWidth().then(if (isHelp) Modifier.padding(top = 5.dp, bottom = 11.dp) else Modifier), Alignment.Center) {
        Text(
            row.label(),
            (if (row.href != null) Modifier.settingsLink(row.href, row.label()) else Modifier.clickable(role = Role.Button) { scope.actions.run { action!!(scope) } }).heightIn(min = 48.dp).padding(vertical = 12.dp),
            if (isHelp) Otx.colors.text else Otx.colors.link, textDecoration = if (isHelp) TextDecoration.Underline else linkDecoration(), textAlign = TextAlign.Center, style = Otx.type.plain,
        )
    }
}

// --- Chips

/** Things that can be hidden. A chip that is on hides what it names. */
@Composable
private fun ChipsRow(row: SettingsRow) {
    val scope = LocalSettingsScope.current
    val states = SettingsPages.states ?: return
    val shown = row.chips.filter { it.settingId !in states.hidden }
    RowFrame(row, marks = null, below = {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (chip in shown) HideChip(chip, scope.actions, enabled = chip.settingId !in states.disabled)
        }
    })
}

@Composable
private fun HideChip(chip: SettingsTree.HideChip, actions: SettingsActions, enabled: Boolean) {
    // A chip that something else decides about is hidden with it.
    val hidden = !enabled || rememberValue(chip.settingId).value.isOn
    val proxy = remember(chip) { SettingsRow(chip.settingId, "switch", chip.settingId, labelKey = chip.labelKey, tooltipKey = chip.tooltipKey) }
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val name = t(chip.shortLabelKey ?: chip.labelKey)
    val full = t(chip.labelKey)
    Row(
        Modifier.heightIn(min = 44.dp)
            .pressSurface(
                interactions,
                PressStyle(
                    if (hidden) colors.selected else Color.Transparent, radius = 8.dp * Otx.shapes.roundness,
                    border = if (hidden) Color.Transparent else colors.textSecondary.copy(alpha = 0.65f), focus = colors.primary,
                ),
            )
            .toggleable(hidden, interactions, null, enabled, Role.Switch) { actions.change(proxy, it) }
            .semantics { contentDescription = full }
            .padding(start = 9.dp, end = 13.dp, top = 6.dp, bottom = 6.dp),
        Arrangement.spacedBy(6.dp),
        Alignment.CenterVertically,
    ) {
        val content = if (hidden) colors.onSelected else colors.text
        // The help beside them stays usable.
        val dimmed = if (enabled) Modifier else Modifier.alpha(0.38f)
        FtIcon(if (hidden) "eye-slash" else "eye", null, dimmed.size(21.6.dp), if (hidden) content else colors.textSecondary)
        Text(name, dimmed.weight(1f, fill = false), content, textDecoration = if (hidden) TextDecoration.LineThrough else null, style = Otx.type.supporting)
        val marksNew by rememberSetting("showNewSettingIndicators", true)
        if (proxy.isNew && marksNew) NewBadge()
        val tooltip = proxy.tooltip()
        val marks = rememberMarks(proxy)
        if (tooltip != null || marks.isChanged || SettingsPages.marks.synced.containsKey(chip.settingId) || chip.settingId in SettingsPages.marks.ofProfile) {
            MarkedLabel("", Otx.type.supporting, tooltip, marks)
        }
    }
}
