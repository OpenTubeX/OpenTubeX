package org.opentubex.app.items.sheets

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import org.opentubex.app.browse.ChoiceField
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FieldVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtHelp
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tone
import org.opentubex.app.design.WithBackdrop
import org.opentubex.app.design.badgeBackground
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.outlineBounds
import org.opentubex.app.design.userText
import org.opentubex.app.items.Effects
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.showSheet
import org.opentubex.app.model.AddToPlaylists
import org.opentubex.app.model.AddToPlaylistsInput
import org.opentubex.app.model.CreatePlaylistOptions
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.PagesInput
import org.opentubex.app.model.PickerPlaylist
import org.opentubex.app.model.SaveToPlaylists
import org.opentubex.app.model.SaveVideoInput
import org.opentubex.app.shell.find.FindInPage
import org.opentubex.app.shell.overlays.OverlayLayer
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.PromptTitle
import org.opentubex.app.shell.overlays.promptButtonGap
import org.opentubex.app.shell.overlays.promptInset
import org.opentubex.app.shell.rememberSlice

@Serializable
private data class SearchPage(val page: String, val query: String)

@Serializable
private data class ToggleRow(val page: String, val id: String)

@Serializable
private data class AddChange(
    val page: String,
    val query: String? = null,
    val matchVideos: Boolean? = null,
    val allowDuplicates: Boolean? = null,
    val sort: String? = null,
)

@Serializable
private data class CreateVideos(val videos: List<JsonElement>, val prompt: Boolean, val sourcePlaylistId: String?)

@Serializable
private data class NameInput(val name: String, val onYouTube: Boolean)

@Serializable
private data class CreateInput(
    val name: String,
    val videos: List<JsonElement>,
    val onYouTube: Boolean,
    val prompt: Boolean,
    val description: String?,
    val sourcePlaylistId: String?,
    val addNewSourceVideos: Boolean,
)

private val sheets = AtomicInteger()

/** Each opened sheet is a page of its own to the core. */
private fun nextPage(kind: String) = "$kind-${sheets.incrementAndGet()}"

/** Saves a video in playlists, or takes it out of them. [video] is an entry as playlists store it. */
fun showSaveToPlaylist(video: JsonElement, onClosed: () -> Unit = {}) {
    showSheet(t("User Playlists.Save to"), onClosed, bottom = 0.dp) { close -> SavePlaylists(video, fills = false, close) }
}

/** @param fills whether the list takes the height that is left */
@Composable
internal fun ColumnScope.SavePlaylists(video: JsonElement, fills: Boolean, close: () -> Unit) {
    val page = remember { nextPage("save") }
    DisposableEffect(page) { onDispose { act("page.close", PagesInput(listOf(page))) } }
    val state = rememberSlice<SaveVideoInput, SaveToPlaylists?>("playlists.save", SaveVideoInput(page, video), null)
    var query by remember { mutableStateOf("") }
    if (state == null) return Box(Modifier.fillMaxWidth().padding(24.dp), Alignment.Center) { FtLoader(LoaderSize.Compact) }
    if (state.canSearch) SearchField(query, Modifier.padding(start = 10.dp, top = 17.dp, end = 10.dp)) {
        query = it
        act("playlists.save.search", SearchPage(page, it))
    }
    val list = rememberLazyListState()
    LazyColumn(Modifier.weight(1f, fills).ftScrollbar(list).padding(horizontal = 4.dp), list, contentPadding = PaddingValues(vertical = 4.dp)) {
        items(state.playlists, PickerPlaylist::id) { playlist -> SaveRow(playlist) { act("playlists.save.toggle", ToggleRow(page, playlist.id)) } }
    }
    Spacer(Modifier.fillMaxWidth().height(lineWidth(1.dp)).background(Otx.colors.divider))
    SheetRow({ close(); showCreatePlaylist(videos = listOf(video)) }, Modifier.padding(horizontal = 9.dp, vertical = 4.dp), minHeight = 52.dp) {
        FtIcon("plus", null, Modifier.size(20.dp), Otx.colors.textSecondary)
        Text(t("User Playlists.Create New Playlist"), style = Otx.type.body)
    }
}

@Composable
private fun SearchField(query: String, modifier: Modifier = Modifier, isOutlined: Boolean = false, onChange: (String) -> Unit) {
    val focus = remember { FocusRequester() }
    DisposableEffect(focus) {
        val find = { focus.requestFocus(); Unit }
        FindInPage.sheetSearch = find
        onDispose { if (FindInPage.sheetSearch === find) FindInPage.sheetSearch = null }
    }
    FtTextField(
        query, onChange, t("User Playlists.AddVideoPrompt.Search in Playlists"), modifier.fillMaxWidth(), if (isOutlined) FieldVariant.Outlined else FieldVariant.Rounded,
        placeholder = if (isOutlined) t("Form Inputs.Search Text Hint") else null, icon = "magnifying-glass", clearable = true, maxLength = 255, focusRequester = focus,
    )
}

@Composable
private fun SaveRow(playlist: PickerPlaylist, onClick: () -> Unit) = SheetRow(
    onClick, Modifier.alpha(if (playlist.disabled) 0.6f else 1f).semantics { selected = playlist.included }, isEnabled = !playlist.disabled,
) {
    ItemImage(playlist.thumbnail, Modifier.size(48.dp, 27.dp).clip(Otx.shapes.extraSmall))
    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
        Text(playlist.name, style = Otx.type.plain.userText())
        playlist.detail?.let { Text(it, color = Otx.colors.text.copy(alpha = 0.7f), style = Otx.type.caption.copy(fontSize = 11.sp, lineHeight = 14.3.sp)) }
    }
    ItemIcon(if (playlist.included) "bookmark-filled" else "bookmark", null, Modifier.size(20.dp))
}

/** Adds the videos that [input] names to any number of playlists. Its page name is chosen here. */
internal fun showAddToPlaylists(input: AddToPlaylistsInput, onClosed: () -> Unit = {}): OverlayLayer {
    val page = nextPage("add")
    val named = input.copy(page = page)
    return showSheet(null, {
        // Ends the loading of its videos, unless they are being added already.
        act("playlists.add.cancel", PageInput(page))
        act("page.close", PagesInput(listOf(page)))
        onClosed()
    }, PromptPlace(1200.dp)) { close -> AddVideos(named, close) }
}

@Composable
private fun ColumnScope.AddVideos(input: AddToPlaylistsInput, close: () -> Unit) {
    val state = rememberSlice<AddToPlaylistsInput, AddToPlaylists?>("playlists.add", input, null)
        ?: return Box(Modifier.fillMaxWidth().padding(24.dp), Alignment.Center) { FtLoader(LoaderSize.Compact) }
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    var showsFilters by remember { mutableStateOf(false) }
    var isSaving by remember { mutableStateOf(false) }
    fun change(change: AddChange) = act("playlists.add.set", change)

    val inset = promptInset
    val isWide = !Otx.window.isPhone
    val hasSearch = state.playlists.size > 1 || state.matchVideos || query.isNotEmpty()
    // Phones have the filters behind a button, and among the playlists.
    val showsControls = hasSearch && isWide
    PromptTitle(state.title, Modifier.fillMaxWidth().padding(horizontal = inset), top = if (isWide) 10.dp else 20.dp)
    val previewed = state.preview.take(if (isWide) 3 else 1)
    val videos = @Composable { modifier: Modifier -> FlowRow(modifier, Arrangement.spacedBy(24.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        for (video in previewed) Row(if (previewed.size == 1) Modifier else Modifier.weight(1f, fill = false).widthIn(220.dp, 360.dp).fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            ItemImage(video.thumbnail, Modifier.size(64.dp, 36.dp).clip(Otx.shapes.extraSmall))
            Column(Modifier.weight(1f, fill = false)) {
                Text(video.title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plain.copy(fontWeight = FontWeight.SemiBold).userText())
                video.author?.let { Text(it, color = Otx.colors.textTertiary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plainSmall.userText()) }
            }
        }
        if (state.videoCount > previewed.size) {
            val more = state.videoCount - previewed.size
            Text(org.opentubex.app.core.tCount("User Playlists.AddVideoPrompt.And N more videos", more.toLong()), color = Otx.colors.textTertiary, style = Otx.type.plain)
        }
    } }
    val selected = @Composable { modifier: Modifier -> Text(state.selectedText, modifier, textAlign = TextAlign.Center, style = Otx.type.plain) }
    val field = @Composable { modifier: Modifier ->
        SearchField(query, modifier, isOutlined = showsControls) {
            query = it
            change(AddChange(input.page, query = it))
        }
    }
    val matching = @Composable { modifier: Modifier -> FtSwitch(t("User Playlists.Playlists with Matching Videos"), state.matchVideos, { change(AddChange(input.page, matchVideos = it)) }, modifier) }
    val duplicates = @Composable { modifier: Modifier ->
        if (state.canAllowDuplicates) FtSwitch(t("User Playlists.AddVideoPrompt.Allow Adding Duplicate Video(s)"), state.allowDuplicates, { change(AddChange(input.page, allowDuplicates = it)) }, modifier)
    }
    val sort = @Composable { modifier: Modifier -> ChoiceField(t("Global.Sort By"), state.sort, { change(AddChange(input.page, sort = it)) }, modifier) }
    val search = @Composable { modifier: Modifier -> if (hasSearch && !showsControls) Row(modifier, Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
        field(Modifier.weight(1f))
        FtIconButton("filter", t("Search Filters.Search Filters"), { showsFilters = !showsFilters }, variant = IconButtonVariant.Accent, size = 48.dp, selected = showsFilters)
    } }
    // A phone on its side has them in one row while they fit, which leaves the playlists most of the height.
    // One layout for both, so that a rotation keeps the focus and the keyboard.
    val isLow = Otx.window.isLowLandscape
    FlowRow(
        Modifier.fillMaxWidth().padding(start = inset, end = inset, bottom = if (isLow) 8.dp else 0.dp),
        Arrangement.spacedBy(16.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(if (isLow) 8.dp else 0.dp), Alignment.CenterVertically,
    ) {
        videos(if (isLow) Modifier.widthIn(max = 360.dp) else Modifier.fillMaxWidth().padding(bottom = 8.dp))
        selected(if (isLow) Modifier else Modifier.fillMaxWidth().padding(top = if (isWide) 16.dp else 8.dp, bottom = 16.dp))
        search(if (isLow) Modifier.widthIn(min = 280.dp).weight(1f) else Modifier.fillMaxWidth())
    }
    if (showsControls) {
        val filters = @Composable { modifier: Modifier -> Row(modifier, Arrangement.SpaceBetween, Alignment.CenterVertically) {
            Column(Modifier.weight(1f, fill = false).padding(end = 16.dp)) {
                matching(Modifier)
                duplicates(Modifier)
            }
            sort(Modifier.width(200.dp).outlineBounds())
        } }
        val space = Modifier.fillMaxWidth().padding(start = inset, end = inset, bottom = 8.dp)
        if (Otx.window.width >= 1000.dp) Row(space, Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
            field(Modifier.weight(1f).outlineBounds())
            filters(Modifier.width(IntrinsicSize.Max).widthIn(max = 580.dp))
        } else Column(space, Arrangement.spacedBy(12.dp)) {
            field(Modifier.outlineBounds())
            filters(Modifier.fillMaxWidth())
        }
    }
    val list = rememberLazyListState()
    val listType by rememberSetting("listType", "grid")
    val showsTiles = isWide && listType != "list"
    BoxWithConstraints(Modifier.weight(1f, fill = false)) { LazyColumn(Modifier.ftScrollbar(list), list, contentPadding = PaddingValues(start = inset, top = 12.dp, end = inset)) {
        // The filters scroll with the playlists. The one for duplicates stays while it matters.
        if (!showsControls && (showsFilters || state.canAllowDuplicates)) item("filters") {
            Column(Modifier.padding(bottom = 20.dp), Arrangement.spacedBy(16.dp)) {
                Column {
                    if (showsFilters) matching(Modifier.fillMaxWidth())
                    duplicates(Modifier.fillMaxWidth())
                }
                if (showsFilters) sort(Modifier.fillMaxWidth())
            }
        }
        val width = maxWidth - inset * 2
        val rows = state.playlists.chunked(if (showsTiles) ((width + 8.dp) / (TILE_WIDTH + 8.dp)).toInt() else 1)
        itemsIndexed(rows, { _, row -> row.first().id }) { index, row ->
            val corner = 20.dp * Otx.shapes.roundness
            val isFirst = index == 0
            val isLast = index == rows.lastIndex
            val top = if (isFirst) corner else 0.dp
            val bottom = if (isLast) corner else 0.dp
            val surface = Modifier.background(Otx.colors.cardInset, RoundedCornerShape(top, top, bottom, bottom))
            fun toggle(playlist: PickerPlaylist) = act("playlists.add.toggle", ToggleRow(input.page, playlist.id))
            if (showsTiles) Row(surface.fillMaxWidth().padding(bottom = if (isLast) 0.dp else 8.dp).height(IntrinsicSize.Max), Arrangement.SpaceEvenly) {
                for (playlist in row) AddTile(playlist) { toggle(playlist) }
            }
            else Box(surface.padding(start = 6.dp, top = if (isFirst) 6.dp else 0.dp, end = 6.dp, bottom = if (isLast) 6.dp else 2.dp)) { AddRow(row.single()) { toggle(row.single()) } }
        }
    } }
    FtButtonGroup(Modifier.fillMaxWidth().padding(start = inset, top = promptButtonGap, end = inset)) {
        FtButton(t("User Playlists.Create New Playlist"), { showCreatePlaylist(defaults = state.newPlaylist) }, icon = "playlist-add")
        FtButton(
            t("User Playlists.AddVideoPrompt.Save"),
            {
                isSaving = true
                scope.launch {
                    val isDone = try {
                        Core.call<PageInput, Boolean>("playlists.add.save", PageInput(input.page))
                    } catch (error: CoreException) {
                        Effects.report(error)
                        false
                    }
                    isSaving = false
                    if (isDone) close()
                }
            },
            icon = "floppy-disk", tone = Tone.Primary, enabled = !isSaving,
        )
        FtButton(t("User Playlists.Cancel"), close, icon = "xmark", variant = ButtonVariant.Outlined)
    }
}

@Composable
private fun AddRow(playlist: PickerPlaylist, onClick: () -> Unit) = SheetRow(
    onClick, Modifier.alpha(if (playlist.disabled) 0.5f else 1f).semantics { selected = playlist.selected }, isEnabled = !playlist.disabled, isSelected = playlist.selected,
) {
    PlaylistPicture(playlist, Modifier.size(112.dp, 63.dp), badge = 36.dp, icon = 15.6.dp, check = 33.6.dp, count = Otx.type.caption)
    Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
        Text(playlist.name, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.body.userText())
        playlist.detail?.let { Text(it, style = Otx.type.supporting) }
    }
}

/** With the space around its picture. */
private val TILE_WIDTH = 257.dp

@Composable
private fun AddTile(playlist: PickerPlaylist, onClick: () -> Unit) = SheetRow(
    onClick, Modifier.width(TILE_WIDTH).fillMaxHeight().alpha(if (playlist.disabled) 0.5f else 1f).semantics { selected = playlist.selected },
    isEnabled = !playlist.disabled, isSelected = playlist.selected, padding = PaddingValues(6.dp),
) {
    Column(Modifier.align(Alignment.Top).heightIn(min = 244.dp)) {
        PlaylistPicture(playlist, Modifier.fillMaxWidth().aspectRatio(16f / 9), badge = 60.dp, icon = 24.dp, check = 60.dp, count = Otx.type.plain.copy(fontSize = 20.sp, lineHeight = 26.sp))
        Text(playlist.name, Modifier.padding(top = 15.dp), style = Otx.type.plain.copy(fontSize = 22.sp, lineHeight = 28.6.sp).userText())
        playlist.detail?.let { Text(it, Modifier.padding(top = 4.dp), style = Otx.type.plain) }
    }
}

/** @param badge how wide the part with the number of its videos is */
@Composable
private fun PlaylistPicture(playlist: PickerPlaylist, modifier: Modifier, badge: Dp, icon: Dp, check: Dp, count: TextStyle) = Box(modifier.clip(Otx.shapes.medium)) {
    WithBackdrop(
        Otx.colors.blurs.thumbnailBadge,
        picture = { ItemImage(playlist.thumbnail, Modifier.matchParentSize().alpha(if (playlist.selected) 0.3f else 1f)) },
    ) {
        Column(
            Modifier.align(Alignment.CenterEnd).width(badge).fillMaxHeight().badgeBackground(RectangleShape),
            Arrangement.Center,
            Alignment.CenterHorizontally,
        ) {
            playlist.count?.let { Text(it, maxLines = 1, style = count) }
            FtIcon("list", null, Modifier.size(icon))
        }
    }
    if (playlist.selected) FtIcon("check", null, Modifier.align(Alignment.Center).size(check), Otx.colors.onSelected)
}

/**
 * Asks for the name of a new playlist and creates it.
 *
 * @param videos that it starts with
 * @param defaults its name and source, for a copy of another playlist
 * @param answersPrompt creates the playlist that shared code asked for, whose videos the core has
 */
internal fun showCreatePlaylist(
    videos: List<JsonElement> = emptyList(),
    defaults: JsonElement? = null,
    title: String? = null,
    answersPrompt: Boolean = false,
    onClosed: () -> Unit = {},
): OverlayLayer {
    val values = defaults as? JsonObject
    fun default(name: String) = values?.get(name)?.jsonPrimitive?.contentOrNull?.takeIf(String::isNotEmpty)
    return showSheet(t("User Playlists.CreatePlaylistPrompt.New Playlist Name"), onClosed, PromptPlace(632.dp)) { close ->
        var name by remember { mutableStateOf(title ?: default("title").orEmpty()) }
        var error by remember { mutableStateOf<String?>(null) }
        var isCreating by remember { mutableStateOf(false) }
        /** Until these are here nothing can be created, as it could end up in the wrong place. */
        val loaded by produceState<CreatePlaylistOptions?>(null) {
            while (value == null) {
                try {
                    value = Core.call("playlists.createOptions", CreateVideos(videos, answersPrompt, default("sourcePlaylistId")))
                } catch (failure: CoreException) {
                    // The next page of the core tells.
                    if (failure.isRestart) continue
                    Effects.report(failure)
                    return@produceState close()
                }
            }
        }
        val options = loaded ?: CreatePlaylistOptions()
        var addsNewSourceVideos by remember { mutableStateOf(false) }
        var choice by remember { mutableStateOf<Boolean?>(null) }
        // With playlist sync on, new playlists go to YouTube unless that is turned off here.
        val isOnYouTube = options.youTube && !options.youTubeRefusesVideos && choice != false
        LaunchedEffect(name, isOnYouTube) {
            error = if (name.isEmpty() || isCreating) null else try {
                Core.call<NameInput, String?>("playlists.checkName", NameInput(name.trim(), isOnYouTube))
            } catch (failure: CoreException) {
                null
            }
        }
        val scope = rememberCoroutineScope()
        fun create() {
            if (loaded == null || name.isBlank() || error != null || isCreating) return
            isCreating = true
            scope.launch {
                val isDone = try {
                    Core.call<CreateInput, Boolean>(
                        "playlists.create",
                        CreateInput(name.trim(), videos, isOnYouTube, answersPrompt, default("description"), default("sourcePlaylistId"), addsNewSourceVideos),
                    )
                } catch (failure: CoreException) {
                    Effects.report(failure)
                    false
                }
                isCreating = false
                if (isDone) close()
            }
        }
        val focus = remember { FocusRequester() }
        LaunchedEffect(Unit) { focus.requestFocus() }
        Column(Modifier.padding(start = promptInset, top = 12.dp, end = promptInset), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
            FtTextField(
                name, { name = it }, t("User Playlists.Playlist Name"), Modifier.widthIn(max = 600.dp).fillMaxWidth().outlineBounds(), icon = "list",
                placeholder = t("Form Inputs.Example", "example" to t("Tab Organizer.Icon Labels.Music")),
                supportingText = error, isError = error != null, maxLength = 255, readOnly = isCreating, onSubmit = ::create, focusRequester = focus,
            )
            if (options.copiesSource) FtSwitch(
                t("User Playlists.Add New Source Videos"), addsNewSourceVideos, { addsNewSourceVideos = it }, Modifier.fillMaxWidth(),
                after = { FtHelp(t("User Playlists.Add New Source Videos Tooltip")) },
            )
            if (options.youTube) FtSwitch(
                t("User Playlists.CreatePlaylistPrompt.Create on YouTube"), isOnYouTube, { choice = it }, Modifier.fillMaxWidth(),
                description = if (options.youTubeRefusesVideos) t("User Playlists.YouTube Playlists Only Take YouTube Videos") else null, enabled = !options.youTubeRefusesVideos,
            )
            FtButtonGroup(Modifier.fillMaxWidth().padding(top = 8.dp + promptButtonGap), spreads = true) {
                FtButton(
                    t("User Playlists.CreatePlaylistPrompt.Create"), ::create, icon = "playlist-add", tone = Tone.Primary,
                    enabled = loaded != null && name.isNotBlank() && error == null && !isCreating,
                )
                FtButton(t("User Playlists.Cancel"), close, icon = "xmark", variant = ButtonVariant.Outlined)
            }
        }
    }
}
