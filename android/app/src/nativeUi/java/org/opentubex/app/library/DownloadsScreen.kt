package org.opentubex.app.library

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredHeight
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtClampedText
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtLinearProgress
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.RingedRipple
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.Tone
import org.opentubex.app.design.TooltipArea
import org.opentubex.app.design.outlineBounds
import org.opentubex.app.design.rememberHaptics
import org.opentubex.app.design.userText
import org.opentubex.app.items.ActiveTabNavigator
import org.opentubex.app.items.Effects
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.CardPlace
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.cards.SwipeBox
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.Choice
import org.opentubex.app.model.DownloadFilters
import org.opentubex.app.model.DownloadRow
import org.opentubex.app.model.DownloadSelection
import org.opentubex.app.model.DownloadsPage
import org.opentubex.app.model.ListItem
import org.opentubex.app.model.Menu
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.SwipeAction
import org.opentubex.app.settings.LocalPageInsets
import org.opentubex.app.shell.LocalOverlays
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.rememberSlice

@Serializable
private data class FilterDownloads(val page: String, val query: String? = null, val format: String? = null, val period: String? = null, val sort: String? = null)

@Serializable
private data class BulkInput(val page: String, val action: String)

@Serializable
private data class SelectingInput(val page: String, val selecting: Boolean)

@Serializable
private data class RowInput(val page: String, val id: Long)

@Serializable
private data class RowSwipe(val page: String, val id: Long, val direction: String)

@Serializable
private data class RowAction(val id: Long, val action: String)

private const val CORE_PAGE = "downloads-window"

/** The bulk actions that wide windows show as buttons instead of in the menu. */
private val QUEUE_ACTIONS = setOf("pause-all", "resume-all")

/** All downloads by what they do. It fills the settings window, which has no page of a tab. */
@Composable
internal fun DownloadsScreen() {
    val state = rememberPageSlice<PageInput, DownloadsPage>("downloads.page", PageInput(CORE_PAGE))
    val lists = state?.sections.orEmpty().map { it to rememberItemList(it.list) }
    val insets = LocalPageInsets.current
    val actions = rememberItemActions(ActiveTabNavigator)
    var showsFilters by rememberSaveable { mutableStateOf(false) }
    val selection = state?.selection
    fun setSelecting(isSelecting: Boolean) = act("downloads.setSelecting", SelectingInput(CORE_PAGE, isSelecting))
    BackHandler(enabled = selection != null) { setSelecting(false) }
    ItemGrid(Modifier.imePadding(), contentPadding = PaddingValues(start = 20.dp, top = 20.dp, end = 20.dp, bottom = 20.dp + insets.calculateBottomPadding()), actions = actions) {
        if (state == null) return@ItemGrid item("loading") { Box(Modifier.fillMaxWidth().padding(60.dp), Alignment.Center) { FtLoader() } }
        if (state.isEmpty) {
            if (state.refreshing) return@ItemGrid item("loading") { Box(Modifier.fillMaxWidth().padding(60.dp), Alignment.Center) { FtLoader() } }
            return@ItemGrid item("empty") {
                FtStatusMessage(t("Downloads.No Downloads"), Modifier, "download", t("Downloads.No Downloads Description"), actions = {
                    if (state.enabled) AddButton()
                    if (rememberSlice("shell.canOpenFiles", false)) OpenFileButton()
                })
            }
        }
        val width = metrics.width
        item("header") { DownloadsHeader(state, isWide = width > 600.dp) }
        lists.forEachIndexed { index, (section, list) ->
            item("heading:${section.id}", "heading") {
                val isFinished = section.id == "finished"
                val end = if (isFinished && !(showsFilters && state.filters != null)) 10.dp else 0.dp
                // 28 dp apart, of which the last row above has 2.
                Row(Modifier.fillMaxWidth().padding(top = (if (index == 0) 0.dp else 26.dp) + (if (isFinished) 20.dp else 0.dp), bottom = 20.dp + end), verticalAlignment = Alignment.CenterVertically) {
                    Text(section.title, Modifier.weight(1f).semantics { heading() }, style = Otx.type.pageTitle.copy(lineHeight = 31.sp))
                    if (isFinished && state.playAll != null) Box(Modifier.requiredHeight(31.dp).wrapContentHeight(unbounded = true)) {
                        val playAll = { Effects.call("downloads.playAll", PageInput(CORE_PAGE), actions.navigator) }
                        if (width > 600.dp) FtButton(state.playAll, playAll, icon = "play", variant = ButtonVariant.Tonal)
                        else FtIconButton("play", state.playAll, playAll, Modifier.offset(x = 4.dp), variant = IconButtonVariant.Accent)
                    }
                    if (isFinished) Box(Modifier.offset(x = 4.dp).requiredHeight(31.dp).wrapContentHeight(unbounded = true)) {
                        FtIconButton("check-double", t("Downloads.Select Downloads"), { setSelecting(selection == null) }, variant = IconButtonVariant.Accent, selected = selection != null)
                    }
                    // What it takes for touches is not part of the row, nor of the page's margin.
                    if (isFinished && state.filters != null) Box(Modifier.offset(x = 4.dp).requiredHeight(31.dp).wrapContentHeight(unbounded = true)) {
                        FtIconButton("filter", t("Search Filters.Search Filters"), { showsFilters = !showsFilters }, variant = IconButtonVariant.Accent, selected = showsFilters || state.filters.isFiltered)
                    }
                }
            }
            val filters = state.filters
            if (section.id == "finished" && filters != null) {
                if (showsFilters) item("filters") { Filters(filters, columns = if (width <= 420.dp) 1 else if (width <= 600.dp) 2 else 3) }
                filters.noMatches?.let { text -> item("noMatches") { Text(text, Modifier.fillMaxWidth().padding(vertical = 24.dp), Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.body) } }
            }
            if (section.id == "finished" && selection != null) stickyItem("selection") {
                SelectionToolbar(selection, isWide = width > 600.dp, { Effects.call("downloads.runSelected", BulkInput(CORE_PAGE, it), actions.navigator) }) { setSelecting(false) }
            }
            if (list != null) rows(list) { item, place ->
                Download(item, place, actions, isNarrow = width <= 420.dp, isSelecting = section.id == "finished" && selection != null)
            }
        }
    }
}

@Composable
private fun AddButton() = FtButton(t("Downloads.Add Download"), { showAddDownload() }, icon = "plus", tone = Tone.Primary)

@Composable
private fun OpenFileButton() = FtButton(t("Local Files.Open File"), ::openFile, icon = "folder-open", variant = ButtonVariant.Tonal)

private fun openFile() = Core.launch("shell.openFile", NoInput())

@Composable
private fun DownloadsHeader(state: DownloadsPage, isWide: Boolean) = FlowRow(Modifier.fillMaxWidth().padding(bottom = 20.dp), Arrangement.SpaceBetween, Arrangement.spacedBy(20.dp), Alignment.CenterVertically) {
    val overlays = LocalOverlays.current
    state.totalSize?.let { Text(t("Downloads.Total Size", "size" to it), Modifier.padding(end = 20.dp), Otx.colors.textSecondary, style = Otx.type.plain) }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        if (state.enabled) AddButton()
        if (rememberSlice("shell.canOpenFiles", false)) {
            if (isWide) OpenFileButton() else FtIconButton("folder-open", t("Local Files.Open File"), ::openFile, size = 48.dp)
        }
        val (buttons, rows) = state.actions.partition { isWide && it.id in QUEUE_ACTIONS }
        for (action in buttons) FtButton(action.label, { act("downloads.bulk", BulkInput(CORE_PAGE, action.id)) }, icon = action.icon, variant = ButtonVariant.Outlined)
        if (rows.isNotEmpty()) FtIconButton("ellipsis-vertical", t("Video.More Options"), {
            overlays.menu(t("Video.More Options"), rows.map { action -> MenuEntry(action.label, action.icon, detail = action.detail) { act("downloads.bulk", BulkInput(CORE_PAGE, action.id)) } })
        }, size = 48.dp)
    }
}

/** What can be done with the selected downloads. It stays in sight while more are selected. */
@Composable
private fun SelectionToolbar(selection: DownloadSelection, isWide: Boolean, run: (String) -> Unit, onDone: () -> Unit) = Row(
    Modifier.fillMaxWidth().padding(bottom = 10.dp).background(Otx.colors.primary.copy(alpha = 0.18f).compositeOver(Otx.colors.card), CircleShape).heightIn(min = 52.dp).padding(horizontal = 4.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    val overlays = LocalOverlays.current
    val all = when (selection.all) {
        "on" -> ToggleableState.On
        "mixed" -> ToggleableState.Indeterminate
        else -> ToggleableState.Off
    }
    CheckCell(t("Profile.Select All"), all) { act("downloads.toggleAllSelected", PageInput(CORE_PAGE)) }
    Text(selection.text, Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.label.copy(fontWeight = FontWeight.SemiBold))
    val (buttons, rows) = selection.actions.partition { it.id == "playlist" || it.id == "remove" || (isWide && it.id == "queue") }
    for (action in buttons) FtIconButton(action.icon, action.label, { run(action.id) }, size = 44.dp, enabled = action.enabled, tint = if (action.id == "remove") Otx.colors.errorText else Color.Unspecified)
    FtIconButton("ellipsis-vertical", t("Video.More Options"), {
        overlays.menu(t("Video.More Options"), rows.map { action -> MenuEntry(action.label, action.icon, enabled = action.enabled) { run(action.id) } })
    }, size = 44.dp, enabled = rows.any { it.enabled })
    FtIconButton("check", t("Tutorial.Done"), onDone, size = 44.dp)
}

@Composable
private fun Filters(filters: DownloadFilters, columns: Int) = Column(Modifier.padding(top = 12.dp, bottom = 20.dp)) {
    fun set(change: FilterDownloads) = act("downloads.setFilter", change)
    fun options(choices: List<Choice>) = choices.map { SelectOption(it.value, it.label) }
    val text = rememberTypedText(filters.query) { set(FilterDownloads(CORE_PAGE, query = it)) }
    FtTextField(text.value, text::type, t("Downloads.Search Completed"), Modifier.widthIn(max = 420.dp).fillMaxWidth().outlineBounds(), icon = "magnifying-glass", placeholder = t("Search Bar.Search"), clearable = true, maxLength = 255)
    val fields = listOf<@Composable (Modifier) -> Unit>(
        { FtSelect(t("Downloads.Format"), options(filters.formats), filters.format, { set(FilterDownloads(CORE_PAGE, format = it)) }, it) },
        { FtSelect(t("Search Filters.Time.Time"), options(filters.periods), filters.period, { set(FilterDownloads(CORE_PAGE, period = it)) }, it) },
        { FtSelect(t("Global.Sort By"), options(filters.sorts), filters.sort, { set(FilterDownloads(CORE_PAGE, sort = it)) }, it) },
    )
    fields.chunked(columns).forEachIndexed { index, row -> Row(Modifier.fillMaxWidth().padding(top = if (index == 0) 50.dp else 42.dp), Arrangement.spacedBy(12.dp)) {
        for (field in row) field(Modifier.weight(1f).outlineBounds())
        repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
    } }
}

/** A download, which a swipe can cancel, remove, queue, save, share or mark as watched, by the settings for thumbnails. */
@Composable
private fun Download(item: ListItem, place: CardPlace, actions: ItemActions, isNarrow: Boolean, isSelecting: Boolean) {
    val row = item.download ?: return
    val id = item.id.toLongOrNull() ?: return
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    fun openMenu() {
        scope.launch { ask<RowInput, Menu>("downloads.menu", RowInput(CORE_PAGE, id))?.let(actions::show) }
    }
    fun toggle() = act("downloads.toggleSelected", RowInput(CORE_PAGE, id))
    SwipeBox(
        { direction ->
            if (isSelecting) null else try {
                Core.call<RowSwipe, SwipeAction?>("downloads.swipe", RowSwipe(CORE_PAGE, id, direction))
            } catch (error: CoreException) {
                null
            }
        },
        { actions.run(it.menu, it.item) },
    ) {
        val run = row.action?.let { action -> { Effects.call("downloads.run", RowAction(id, action.id), actions.navigator) } }
        val shape = segmentShape(place)
        Column(
            Modifier
                .fillMaxWidth()
                .padding(bottom = 2.dp)
                .clip(shape)
                .background(if (row.selected) Otx.colors.primary.copy(alpha = 0.14f).compositeOver(Otx.colors.cardInset) else Otx.colors.cardInset)
                .then(if (isSelecting) Modifier.clickable(null, RingedRipple(shape), onClick = ::toggle) else Modifier.combinedClickable(
                    null, RingedRipple(shape),
                    onLongClick = { haptics.tap(); openMenu() }, onLongClickLabel = t("Video.More Options"), hapticFeedbackEnabled = false,
                    onClickLabel = row.action?.label, onClick = { if (row.action?.id == "play") run?.invoke() else openMenu() },
                ))
                .padding(if (isNarrow) 8.dp else 12.dp),
        ) { RowContent(item, row, isNarrow, run, ::openMenu, if (isSelecting) ::toggle else null) }
    }
}

@Composable
private fun RowContent(item: ListItem, row: DownloadRow, isNarrow: Boolean, run: (() -> Unit)?, openMenu: () -> Unit, toggle: (() -> Unit)?) {
    val secondary = Otx.colors.textSecondary
    val style = detailStyle
    val summary = @Composable { modifier: Modifier -> row.summary?.takeIf(String::isNotEmpty)?.let { Text(it, modifier, secondary, style = style) } ?: Spacer(modifier) }
    val buttons = @Composable {
        if (toggle != null) CheckCell(item.title, ToggleableState(row.selected), onClick = toggle)
        else Row(verticalAlignment = Alignment.CenterVertically) {
            row.action?.let { action ->
                FtIconButton(action.icon ?: "play", action.label, { run?.invoke() }, variant = IconButtonVariant.Primary, enabled = !row.retrying, spins = row.retrying && action.id == "retry")
            }
            FtIconButton("ellipsis-vertical", t("Video.More Options"), openMenu, size = 48.dp)
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(if (isNarrow) 8.dp else 12.dp), verticalAlignment = Alignment.CenterVertically) {
        ItemImage(item.thumbnail, Modifier.width(if (isNarrow) 80.dp else 96.dp).aspectRatio(16f / 9f).clip(Otx.shapes.medium), isDownloaded = row.action?.id == "play")
        Column(Modifier.weight(1f)) { Column(Modifier.padding(bottom = 4.dp), Arrangement.spacedBy(4.dp)) {
            FtClampedText(item.title, style = Otx.type.plain.copy(fontSize = 18.7.sp, lineHeight = 24.2.sp, fontWeight = FontWeight.Bold).userText())
            row.channel?.let { Text(it, color = secondary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style.userText()) }
            row.currentVideo?.takeIf(String::isNotEmpty)?.let { TooltipArea(it) { Text(it, color = secondary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style.userText()) } }
            row.text?.let { DownloadStatus(it, row.since, style = style) }
            DownloadDetailLine(row.output, row.transfer, keepsPlace = row.status == "downloading")
            }
            // The buttons follow the text while there is no progress between them.
            if (!row.showsProgress) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                summary(Modifier.weight(1f))
                buttons()
            }
        }
    }
    if (row.showsProgress) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            FtLinearProgress(row.percent?.let { percent -> { percent / 100f } }, Modifier.fillMaxWidth().padding(vertical = 8.dp))
            summary(Modifier.padding(vertical = 4.dp))
        }
        buttons()
    }
    ActiveVideos(row.videos)
    for (warning in row.warnings) DownloadWarning(warning)
    DownloadFailure(row.error, row.hint)
}
