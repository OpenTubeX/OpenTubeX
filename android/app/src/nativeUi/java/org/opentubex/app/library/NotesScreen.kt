package org.opentubex.app.library

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtClampedText
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.Tone
import org.opentubex.app.design.cardBackground
import org.opentubex.app.design.outlineBounds
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.items.Effects
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemPage
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.cards.open
import org.opentubex.app.items.cards.pressLink
import org.opentubex.app.items.coreId
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.items.showSheet
import org.opentubex.app.model.Effect
import org.opentubex.app.model.ListItem
import org.opentubex.app.model.Note
import org.opentubex.app.model.NotesPage
import org.opentubex.app.model.PageInput
import org.opentubex.app.settings.confirm
import org.opentubex.app.shell.LocalNavigator
import org.opentubex.app.shell.LocalOverlays
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.promptButtonGap
import org.opentubex.app.shell.overlays.promptInset
import org.opentubex.app.shell.pages.PageState

@Serializable
private data class NotesChange(val page: String, val query: String? = null, val type: String? = null, val sort: String? = null)

@Serializable
private data class NoteIds(val ids: List<String>, val sort: String? = null)

@Serializable
private data class EditNote(val id: String, val text: String)

/** Pages from this width on have the search and the filters in one row, and labels on the actions. */
private val WIDE_NOTES = 760.dp
/** As much as src/renderer/helpers/timestampNotes.js keeps of a note. */
private const val MAX_NOTE_LENGTH = 5000

/** The notes and markers that the user took while watching, by their videos. */
@Composable
internal fun NotesScreen(page: PageState) {
    val id = page.coreId()
    val state = rememberPageSlice<PageInput, NotesPage>("notes.page", PageInput(id))
    val list = rememberItemList(state?.list)
    var picked by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var opened by rememberSaveable { mutableStateOf(emptyList<String>()) }
    // Only notes that show can be selected, so that nothing out of sight is deleted.
    val shownIds = remember(state?.shownIds) { state?.shownIds.orEmpty().toSet() }
    val selected = remember(picked, shownIds) { picked.filterTo(LinkedHashSet()) { it in shownIds } }
    fun select(ids: List<String>, isOn: Boolean) { picked = if (isOn) (selected + ids).toList() else (selected - ids.toSet()).toList() }

    PageCard {
        ItemGrid(page = ItemPage.Other) {
            item("header") {
                Column(Modifier.padding(top = 10.dp)) {
                    PageTitle("note-sticky", t("Timestamp Notes.Notes"))
                    Text(t("Timestamp Notes.Description"), Modifier.padding(bottom = 16.dp), Otx.colors.textTertiary, style = Otx.type.plain)
                    if (state?.enabled == false) TurnedOff()
                }
            }
            if (state != null && state.total > 0) {
                item("filters") { NoteFilters(id, state) }
                if (list?.isEmpty == false) stickyItem("toolbar") { NoteToolbar(state, selected, { select(shownIds.toList(), it) }) { picked = emptyList() } }
            }
            if (state == null) item("loading") { Box(Modifier.fillMaxWidth().padding(vertical = 40.dp), Alignment.Center) { FtLoader() } }
            else if (list == null || list.isEmpty) item("empty") { FtStatusMessage(state.empty, icon = if (state.total == 0) "note-sticky" else "magnifying-glass") }
            else rows(list) { item, _ ->
                val isOpen = item.key in opened || state.query.isNotBlank()
                NoteGroup(item, isOpen, selected, { opened = if (item.key in opened) opened - item.key else opened + item.key }, ::select)
            }
        }
    }
}

@Composable
private fun TurnedOff() = FlowRow(
    Modifier.padding(bottom = 16.dp).fillMaxWidth().background(Otx.colors.cardInset, Otx.shapes.medium).padding(horizontal = 16.dp, vertical = 12.dp),
    Arrangement.SpaceBetween, Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
) {
    Text(t("Timestamp Notes.Turned Off"), Modifier.padding(end = 16.dp), style = Otx.type.plain)
    FtButton(t("Timestamp Notes.Open Settings"), { Effects.run(Effect.Settings("player-viewing")) }, Modifier.padding(5.dp), icon = "gear")
}

@Composable
private fun NoteFilters(id: String, state: NotesPage) = Column(Modifier.padding(bottom = 8.dp), Arrangement.spacedBy(12.dp)) {
    val text = rememberTypedText(state.query) { act("notes.set", NotesChange(id, query = it)) }
    val search = @Composable { modifier: Modifier ->
        FtTextField(text.value, text::type, t("Timestamp Notes.Search"), modifier, icon = "magnifying-glass", placeholder = t("Form Inputs.Search Text Hint"), clearable = true, maxLength = 255)
    }
    val choices = @Composable { modifier: Modifier ->
        FtSelect(
            t("Timestamp Notes.Type"), listOf(SelectOption("all", t("Timestamp Notes.All Types")), SelectOption("notes", t("Timestamp Notes.Only Notes")), SelectOption("markers", t("Timestamp Notes.Only Markers"))),
            state.type, { act("notes.set", NotesChange(id, type = it)) }, modifier, icon = "filter",
        )
        FtSelect(
            t("Global.Sort By"), listOf(SelectOption("newest", t("Timestamp Notes.Newest First")), SelectOption("oldest", t("Timestamp Notes.Oldest First")), SelectOption("title", t("Timestamp Notes.Title Order"))),
            state.sort, { act("notes.set", NotesChange(id, sort = it)) }, modifier, icon = "arrow-down-wide-short",
        )
    }
    if (Otx.window.pageWidth >= WIDE_NOTES) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        search(Modifier.weight(1f, fill = false).widthIn(max = 480.dp).fillMaxWidth())
        choices(Modifier.width(200.dp))
    } else {
        search(Modifier.fillMaxWidth())
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { choices(Modifier.weight(1f)) }
    }
}

/** What can be done with the selected notes. It stays in sight while more are selected. */
@Composable
private fun NoteToolbar(state: NotesPage, selected: Set<String>, onSelectAll: (Boolean) -> Unit, onDeleted: () -> Unit) = Row(
    Modifier.fillMaxWidth().cardBackground(RectangleShape).heightIn(min = 52.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    val overlays = LocalOverlays.current
    val all = when (selected.size) {
        0 -> ToggleableState.Off
        state.shownIds.size -> ToggleableState.On
        else -> ToggleableState.Indeterminate
    }
    val ids = NoteIds(selected.toList(), state.sort)
    CheckCell(t("Select all"), all) { onSelectAll(all != ToggleableState.On) }
    Text(
        if (selected.isEmpty()) t("Select all") else tCount("Timestamp Notes.Selected Count", selected.size.toLong()), Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
        Otx.colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.supporting,
    )
    val isEnabled = selected.isNotEmpty()
    NoteAction("copy", t("Timestamp Notes.Copy as Markdown"), isEnabled) { act("notes.copy", ids) }
    NoteAction("file-arrow-down", t("Timestamp Notes.Save as Markdown"), isEnabled) { act("notes.save", ids) }
    NoteAction("trash", t("Delete"), isEnabled, isDestructive = true) {
        fun delete() {
            act("notes.delete", NoteIds(ids.ids))
            onDeleted()
        }
        // One can be brought back as fast as it is confirmed.
        if (ids.ids.size == 1) delete()
        else overlays.confirm(t("Delete"), tCount("Timestamp Notes.Delete Confirmation", ids.ids.size.toLong()), t("Delete"), "trash") { delete() }
    }
}

/** Narrow pages keep the actions as icons. */
@Composable
private fun NoteAction(icon: String, label: String, isEnabled: Boolean, isDestructive: Boolean = false, onClick: () -> Unit) =
    if (Otx.window.pageWidth >= WIDE_NOTES) FtButton(label, onClick, icon = icon, variant = ButtonVariant.Text, tone = if (isDestructive) Tone.Destructive else Tone.Accent, enabled = isEnabled)
    else FtIconButton(icon, label, onClick, size = 44.dp, enabled = isEnabled, tint = if (isDestructive) Otx.colors.errorText else Color.Unspecified)

/** A video with its notes, which show once it is opened. */
@Composable
private fun NoteGroup(item: ListItem, isOpen: Boolean, selected: Set<String>, onToggle: () -> Unit, onSelect: (List<String>, Boolean) -> Unit) {
    val navigator = LocalNavigator.current
    val ids = item.notes.map(Note::id)
    val count = ids.count { it in selected }
    val state = if (count == 0) ToggleableState.Off else if (count == ids.size) ToggleableState.On else ToggleableState.Indeterminate
    val actions = rememberItemActions()
    val link = item.route?.let { pageLink(it, item.title) }
    val open = { if (link != null) navigator.open(Route(link.url), PagePreview(item.title, item.thumbnail)) }
    val isNarrow = Otx.window.pageWidth < 520.dp
    val toggle = @Composable { modifier: Modifier ->
        val turn by animateFloatAsState(if (isOpen) 180f else 0f, Otx.motion.fastSpatial(), label = "arrow")
        FtButton(onToggle, modifier.semantics { stateDescription = if (isOpen) t("Yes") else t("No") }, ButtonVariant.Text) {
            Text(item.count.orEmpty(), maxLines = 1)
            FtIcon("angle-down", null, Modifier.size(18.dp).graphicsLayer { rotationZ = turn })
        }
    }
    Column(Modifier.fillMaxWidth().padding(bottom = 4.dp).background(if (isOpen) Otx.colors.cardInset else Color.Transparent, Otx.shapes.medium).padding(top = 4.dp, bottom = if (isOpen) 8.dp else 4.dp)) {
        Row(Modifier.padding(end = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            CheckCell(t("Timestamp Notes.Select Video Notes", "title" to item.title), state) { onSelect(ids, state != ToggleableState.On) }
            ItemImage(
                item.thumbnail, Modifier.width(if (isNarrow) 96.dp else 128.dp).aspectRatio(16f / 9f).clip(Otx.shapes.small).then(if (link == null) Modifier else Modifier.clickableLink(link, onClick = open).semantics { contentDescription = item.title }),
                fallbackIcon = "note-sticky", fallbackSize = 24.dp,
            )
            Column(Modifier.weight(1f)) {
                FtClampedText(item.title, if (link == null) Modifier else Modifier.pressLink(link, open), style = Otx.type.body.copy(lineHeight = 21.sp, fontWeight = FontWeight.SemiBold).userText())
                item.channel?.name?.let { Text(it, Modifier.padding(top = 2.dp), Otx.colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.supporting.userText()) }
                if (isNarrow) toggle(Modifier.offset(x = (-16).dp))
            }
            if (!isNarrow) toggle(Modifier)
        }
        if (isOpen) for (note in item.notes) NoteRow(note, note.id in selected, isNarrow, { onSelect(listOf(note.id), it) }, onMenu = { note.route?.let { actions.openLinkMenu(pageLink(it, item.title)) } }) { note.route?.let { navigator.open(Route(it), PagePreview(item.title, item.thumbnail)) } }
    }
}

@Composable
private fun NoteRow(note: Note, isSelected: Boolean, isNarrow: Boolean, onSelect: (Boolean) -> Unit, onMenu: () -> Unit, onPlay: () -> Unit) {
    val line = Otx.colors.divider
    val text = @Composable { modifier: Modifier ->
        if (note.isMarker) Row(modifier, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            FtIcon("flag", null, Modifier.size(16.dp), Otx.colors.textTertiary)
            Text(t("Timestamp Notes.Marker"), color = Otx.colors.textTertiary, style = Otx.type.body.copy(fontStyle = FontStyle.Italic))
        } else SelectionContainer(modifier) { Text(note.text, style = Otx.type.body.userText()) }
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 8.dp).drawBehind { drawRect(line, size = Size(size.width, 1.dp.toPx())) }.padding(vertical = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            CheckCell(t("Timestamp Notes.Select Note", "time" to note.time), ToggleableState(isSelected), Modifier.offset(x = (-8).dp)) { onSelect(!isSelected) }
            FtButton(onPlay, Modifier.semantics { contentDescription = t("Timestamp Notes.Play From", "time" to note.time) }, ButtonVariant.Text, Tone.Primary, onLongClick = onMenu) {
                FtIcon("play", null, Modifier.size(16.dp), Otx.colors.primary)
                Text(note.time, color = Otx.colors.primary, maxLines = 1, style = Otx.type.body.copy(fontWeight = FontWeight.SemiBold).tabular())
            }
            if (isNarrow) Spacer(Modifier.weight(1f)) else text(Modifier.weight(1f).padding(horizontal = 8.dp))
            FtIconButton("pencil", t("Timestamp Notes.Edit Note"), { showNoteEditor(note.time, note.text) { ask<EditNote, Boolean>("notes.edit", EditNote(note.id, it)) == true } }, size = 44.dp)
            FtIconButton("trash", t("Delete"), { act("notes.delete", NoteIds(listOf(note.id))) }, size = 44.dp)
        }
        if (isNarrow) text(Modifier.padding(start = 56.dp, end = 8.dp, bottom = 6.dp))
    }
}

/**
 * Asks for the text of a note, also while a video plays.
 *
 * @param time where in the video it is, as shown
 * @param save stores the text, and tells whether that worked. The editor keeps the text otherwise.
 */
internal fun showNoteEditor(time: String, text: String = "", onClosed: () -> Unit = {}, save: suspend (String) -> Boolean) = showSheet(t("Video.Player.Timestamp Notes.Note at {time}", "time" to time), onClosed, PromptPlace()) { close ->
    var draft by rememberSaveable { mutableStateOf(text) }
    var isSaving by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Column(Modifier.padding(start = promptInset, top = 12.dp, end = promptInset), Arrangement.spacedBy(20.dp + promptButtonGap), Alignment.CenterHorizontally) {
        FtTextField(
            draft, { draft = it }, t("Video.Player.Timestamp Notes.Note"), Modifier.widthIn(max = 600.dp).fillMaxWidth().outlineBounds(), icon = "note-sticky", placeholder = t("Form Inputs.Enter Text"), minLines = 4, maxLength = MAX_NOTE_LENGTH,
            readOnly = isSaving, focusRequester = focus,
        )
        FtButtonGroup(Modifier.fillMaxWidth(), spreads = true) {
            FtButton(t("Timestamp Notes.Save Note"), {
                isSaving = true
                scope.launch {
                    val isDone = save(draft.trim())
                    isSaving = false
                    if (isDone) close()
                }
            }, icon = "floppy-disk", tone = Tone.Primary, enabled = !isSaving)
            FtButton(t("Cancel"), close, icon = "xmark", variant = ButtonVariant.Outlined)
        }
    }
}
