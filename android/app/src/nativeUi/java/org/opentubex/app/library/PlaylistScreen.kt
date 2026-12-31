package org.opentubex.app.library

import androidx.compose.foundation.background
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.add
import org.opentubex.app.browse.HeaderCards
import org.opentubex.app.browse.fullBleed
import org.opentubex.app.browse.sectionGap
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonSize
import org.opentubex.app.design.DurationText
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtLoadingPage
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.LocalOtxPalette
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.cardBackground
import org.opentubex.app.design.linkDecoration
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.items.ErrorMessage
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemGridDefaults
import org.opentubex.app.items.ItemPage
import org.opentubex.app.items.ItemReorder
import org.opentubex.app.items.ItemScroll
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.OnFind
import org.opentubex.app.items.OwnSearch
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.cards.RichTextView
import org.opentubex.app.items.cards.open
import org.opentubex.app.items.cards.pressLink
import org.opentubex.app.items.coreId
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.registryName
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.items.sheets.showShareMenu
import org.opentubex.app.model.ItemChannel
import org.opentubex.app.model.Menu
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.PlaylistInput
import org.opentubex.app.model.PlaylistPage
import org.opentubex.app.model.ShareInput
import org.opentubex.app.shell.LocalOverlays
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.pages.LocalPagePadding
import org.opentubex.app.shell.pages.PageState

@Serializable
private data class PlaylistSearch(val page: String, val query: String)

@Serializable
private data class PlaylistChoice(val page: String, val value: String)

@Serializable
private data class MoveVideo(val page: String, val itemId: String, val order: List<String>)

@Serializable
private data class HandOver(val page: String, val tab: String)

/** The rows of a playlist show the information beside them from this width on. */
private val SIDE_BY_SIDE = 850.dp
private val LOW = 500.dp
private const val HAND_OVER_LIMIT_MS = 500L
/** The order in which YouTube or the user put the videos. */
private const val ORIGINAL_ORDER = "custom"

/** A playlist of the user or of YouTube, or a show with its seasons. */
@Composable
internal fun PlaylistScreen(page: PageState) {
    val id = page.coreId()
    val query = page.route.query
    val input = PlaylistInput(
        id, page.tabId, page.route.segments.getOrElse(1) { "" }, own = query["playlistType"] == "user", show = query["show"] == "1", season = query["season"], query = query["searchQueryText"],
        thumbnail = query["playlistThumbnail"], incognito = page.isIncognito,
    )
    val state = rememberPageSlice<PlaylistInput, PlaylistPage>("playlists.page", input, key = "${input.own}/${input.id}")
    LaunchedEffect(state?.tabTitle) { state?.tabTitle?.takeIf(String::isNotEmpty)?.let(page::setTitle) }
    val isLoading = state == null || state.loading
    LaunchedEffect(isLoading) { page.setLoading(isLoading) }
    DisposableEffect(id) { onDispose { if (PlaylistEditor.open?.page == id) PlaylistEditor.open = null } }
    // Removals that can still be undone are saved once the user goes on to something else.
    DisposableEffect(id) { onDispose { if (input.own) act("playlist.leave", PageInput(id)) } }

    val error = state?.error
    // The page of a playlist that was just deleted has nothing left to show.
    var wasThere by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(error == null, isLoading) {
        if (isLoading) return@LaunchedEffect
        if (error == null) wasThere = true else if (wasThere && input.own) page.navigator.replace(Route("/userplaylists"))
    }
    when {
        error != null -> PageCard {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (error.retryable) ErrorMessage(error.message, { act("playlist.retry", PageInput(id)) })
                else FtStatusMessage(error.message, icon = "link-slash")
            }
        }
        state == null || (state.loading && state.title.isEmpty()) -> PageCard { FtLoadingPage() }
        else -> Loaded(page, id, state)
    }
}

@Composable
private fun Loaded(page: PageState, id: String, state: PlaylistPage) {
    val view by rememberSetting("playlistViewType", "grid")
    val isTv = LocalShellLayout.current.isTv
    // In a low window, the information above the videos would leave no place for them.
    val isCompact = view == "list" || isTv || Otx.window.height <= LOW
    if (Otx.window.width <= SIDE_BY_SIDE || !isCompact) {
        val scroll = rememberItemScroll()
        return if (isCompact || Otx.window.isNarrow) PageCard(below = 10.dp) { Videos(page, id, state, isCompact = true, showsInfo = true, scroll) }
        else HeaderCards(scroll) { top -> Videos(page, id, state, isCompact = false, showsInfo = true, scroll, top) }
    }
    val gap = 16.dp
    val shape = Otx.shapes.medium
    Row(Modifier.fillMaxSize().padding(start = 8.dp, top = 8.dp, end = 8.dp), Arrangement.spacedBy(gap)) {
        Box(Modifier.weight(0.3f).fillMaxHeight().padding(bottom = LocalPagePadding.current.calculateBottomPadding() + 16.dp).cardBackground(shape)) {
            PlaylistInfo(page, id, state, Modifier.verticalScroll(rememberScrollState()).padding(10.dp), showsThumbnail = true)
        }
        Box(Modifier.weight(0.7f).fillMaxHeight().clip(shape).cardBackground(shape)) { Videos(page, id, state, isCompact = true, showsInfo = false, rememberItemScroll()) }
    }
}

@Composable
private fun Videos(page: PageState, id: String, state: PlaylistPage, isCompact: Boolean, showsInfo: Boolean, scroll: ItemScroll, top: Dp = 0.dp) {
    val list = rememberItemList(state.list)
    val actions = rememberItemActions()
    val scope = rememberCoroutineScope()
    OwnSearch(scroll, isOffered = state.videoCount > 1 || state.query.isNotEmpty())
    val padding = ItemGridDefaults.contentPadding()
    val side = if (isCompact) 10.dp else ItemGridDefaults.side
    // One video has no order, except that an own order hides the one of a playlist from YouTube. A search that finds only one changes nothing.
    val hasOrder = (list?.count ?: 0) > 1 || (state.query.isNotEmpty() && state.videoCount > 1) || (!state.own && (state.list?.hasMore == true || state.sort.value != ORIGINAL_ORDER) && list?.isEmpty == false)
    // Search and order are buttons beside the title then, unless the form to edit the playlist takes its place.
    val isStacked = showsInfo && Otx.window.width <= SIDE_BY_SIDE
    val hasFields = !isStacked || PlaylistEditor.open?.page == id
    val showsOrder = if (hasFields) hasOrder || state.seasons != null else state.sorting != null
    ItemGrid(page = ItemPage.Playlist, scroll = scroll, contentPadding = PaddingValues(start = side, top = top, end = side, bottom = padding.calculateBottomPadding()), actions = actions) {
        if (showsInfo) item("info") {
            val inset = if (isCompact) 0.dp else 16.dp
            // On phones a plain card of its own, above the one of the videos.
            val card = if (Otx.window.isNarrow) Modifier.fullBleed(side).then(if (LocalOtxPalette.current.glow) Modifier.background(Otx.colors.card) else Modifier).padding(start = 10.dp, top = if (PlaylistEditor.open?.page == id) 10.dp else 20.dp, end = 10.dp, bottom = 10.dp) else Modifier.padding(start = inset, top = 10.dp, end = inset)
            PlaylistInfo(page, id, state, card, isCentered = !isCompact, hasButtons = isStacked, hasOrder = hasOrder)
        }
        if (showsInfo && !isCompact) sectionGap("videos", end = 10.dp, space = 16.dp, start = 10.dp)
        state.notice?.let { notice -> item("notice") { Notice(notice) { act("playlist.closeNotice", PageInput(id)) } } }
        if (showsOrder) item("order") { Order(id, state, hasFields, Modifier.padding(top = if (isCompact && showsInfo) 16.dp else 12.dp, end = 20.dp)) }
        item("gap") { Spacer(Modifier.height(if (isCompact || !showsOrder) 10.dp else 20.dp)) }
        val seasonError = state.seasonError
        when {
            state.seasonLoading -> item("season") { Box(Modifier.fillMaxWidth().padding(vertical = 40.dp), Alignment.Center) { FtLoader() } }
            seasonError != null -> item("season") { ErrorMessage(seasonError, { act("playlist.retry", PageInput(id)) }, compact = true) }
            else -> list(
                list, isLoading = state.loading || (state.searching && list?.isEmpty != false), moreLabel = t("Subscriptions.Load More Videos"),
                onOpen = { item ->
                    // The watch page goes on with the videos that are here, instead of loading the playlist again.
                    scope.launch {
                        withTimeoutOrNull(HAND_OVER_LIMIT_MS) {
                            try {
                                Core.call<HandOver, JsonElement>("playlist.openVideo", HandOver(id, page.tabId))
                            } catch (error: CoreException) {
                                // It loads the playlist itself then.
                            }
                        }
                        actions.open(item, list?.id)
                    }
                    true
                },
                reorder = if (state.canReorder) ItemReorder { key, _, order -> act("playlist.move", MoveVideo(id, key, order)) } else null,
            ) { state.empty?.let { FtStatusMessage(it, icon = if (state.query.isBlank()) "list" else "magnifying-glass") } }
        }
    }
}

@Composable
private fun Notice(text: String, onClose: () -> Unit) = Row(
    Modifier.fillMaxWidth().padding(top = 16.dp).background(Otx.colors.background, Otx.shapes.medium).padding(start = 24.dp, top = 4.dp, end = 4.dp, bottom = 4.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    Text(text, Modifier.weight(1f), style = Otx.type.body)
    FtIconButton("xmark", t("Close"), onClose, iconSize = 18.dp)
}

/** The order of the videos, the season of a show, and how far sorting is. */
@Composable
private fun Order(id: String, state: PlaylistPage, hasFields: Boolean, modifier: Modifier) = Column(modifier, Arrangement.spacedBy(12.dp)) {
    val sorting = @Composable { place: Modifier ->
        state.sorting?.let { progress ->
            Row(place, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                FtLoader(LoaderSize.Inline)
                Text(progress, color = Otx.colors.textSecondary, style = Otx.type.supporting.tabular())
            }
        }
    }
    if (!hasFields) {
        sorting(Modifier)
        return@Column
    }
    // The fields fill narrow windows, and the progress goes below them.
    val fills = Otx.window.width <= 800.dp
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp, Alignment.End), Alignment.CenterVertically) {
        if (!fills) sorting(Modifier.weight(1f))
        val field = if (fills) Modifier.weight(1f) else Modifier.width(200.dp)
        FtSelect(
            t("Global.Sort By"), state.sort.options.map { SelectOption(it.value, it.label) }, state.sort.value, { setOrder(id, it) }, field,
            icon = state.sort.options.find { it.value == state.sort.value }?.icon ?: "arrow-down-wide-short",
        )
        state.seasons?.let { seasons ->
            FtSelect(t("Playlist.Season"), seasons.options.map { SelectOption(it.value, it.label) }, seasons.value, { setSeason(id, it) }, field, icon = "tv")
        }
    }
    if (fills) sorting(Modifier)
}

private fun setOrder(id: String, order: String) = act("playlist.sort", PlaylistChoice(id, order))

private fun setSeason(id: String, season: String) = act("playlist.season", PlaylistChoice(id, season))

/**
 * What the playlist is, who made it, and what can be done with it.
 *
 * @param hasButtons shows the search and the order as buttons beside the title, instead of the search as a field
 */
@Composable
private fun PlaylistInfo(
    page: PageState,
    id: String,
    state: PlaylistPage,
    modifier: Modifier = Modifier,
    showsThumbnail: Boolean = false,
    isCentered: Boolean = false,
    hasButtons: Boolean = false,
    hasOrder: Boolean = false,
) = Column(modifier.fillMaxWidth()) {
    PlaylistEditor.open?.takeIf { it.page == id }?.let { return@Column PlaylistForm(it) }
    val secondary = Otx.colors.textSecondary
    // The title starts beside its buttons, so what is below it does too.
    val centersText = isCentered && !hasButtons
    val align = if (centersText) TextAlign.Center else TextAlign.Start
    val side = if (centersText) Alignment.CenterHorizontally else Alignment.Start
    val start = state.start
    val play = t("Video.Player.Scroll Mini Player.Play")
    if (showsThumbnail) ItemImage(
        state.thumbnail,
        Modifier.fillMaxWidth().aspectRatio(16f / 9f)
            .then(if (start == null) Modifier else Modifier.pressLink(pageLink(start, state.startTitle)).semantics { contentDescription = play }).clip(Otx.shapes.small),
    )
    val search = if (state.videoCount > 1 || state.query.isNotEmpty()) LibrarySearch(
        t("User Playlists.SinglePlaylistView.Search for Videos"), state.query, { act("playlist.search", PlaylistSearch(id, it)) }, maxLength = 255,
    ) else null
    val title = @Composable { place: Modifier ->
        Text(state.title, place.semantics { heading() }, textAlign = align, style = Otx.type.pageTitle.copy(fontSize = 22.5.sp).userText())
    }
    if (hasButtons) TitleRow(id, state, search, hasOrder, title)
    SelectionContainer(Modifier.align(side)) {
        Column(Modifier.padding(top = if (hasButtons) 4.dp else if (showsThumbnail) 12.dp else 8.dp), horizontalAlignment = side) {
            if (!hasButtons) title(Modifier.padding(bottom = 2.dp))
            for ((line, regular) in state.statistics) {
                val interactions = remember { MutableInteractionSource() }
                DurationText(line, regular, interactions, Modifier.hoverable(interactions), secondary, Otx.type.supporting.copy(fontSize = 15.sp, lineHeight = 19.4.sp, textAlign = align), maxLines = Int.MAX_VALUE)
            }
        }
    }
    state.source?.let { source ->
        Text(
            source.label, Modifier.align(side).pressLink(LinkTarget("/playlist/${source.id}", source.label)).padding(vertical = 6.dp),
            Otx.colors.link, textDecoration = linkDecoration(), style = Otx.type.supporting.copy(fontSize = 15.sp),
        )
    }
    state.description?.takeIf { it.text.isNotBlank() }?.let { description ->
        // A long one scrolls inside of its place, so that the videos stay close.
        val limit = Otx.window.height * if (Otx.window.width <= 500.dp) 0.1f else 0.2f
        SelectionContainer(Modifier.align(side).padding(top = 16.dp).widthIn(max = 750.dp).heightIn(max = limit.coerceAtLeast(72.dp)).verticalScroll(rememberScrollState())) {
            RichTextView(description, Otx.type.plain.copy(textAlign = align), page.navigator::openLink)
        }
    }
    // What the channel is taller for touches comes off the space around it.
    val below = if (state.channel == null) 16.dp else 12.dp
    if (!isCentered) Spacer(Modifier.padding(top = 16.dp, bottom = below).fillMaxWidth().height(2.dp).background(Otx.colors.text)) else Spacer(Modifier.height(below))
    val channelLink = @Composable { channel: ItemChannel ->
        Row(
            Modifier
                .then(channel.route?.let { route -> Modifier.pressLink(pageLink(route, channel.name, channel.avatars.firstOrNull())) } ?: Modifier)
                .heightIn(min = 48.dp),
            Arrangement.spacedBy(8.dp),
            Alignment.CenterVertically,
        ) {
            channel.avatars.firstOrNull()?.let { FtAvatar(it, 40.dp) }
            Text(channel.name, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.rowTitle.copy(fontSize = 15.sp).userText())
        }
    }
    val channel = state.channel
    // Beside each other where that leaves the channel room for its name.
    if (isCentered && channel != null && Otx.window.width > SIDE_BY_SIDE) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { channelLink(channel) }
        PlaylistActions(id, state, Modifier)
        Spacer(Modifier.weight(1f))
    } else {
        if (channel != null) Box(Modifier.padding(bottom = 4.dp)) { channelLink(channel) }
        PlaylistActions(id, state, Modifier.align(Alignment.CenterHorizontally).widthIn(max = 750.dp))
    }
    if (search != null && !hasButtons) {
        val text = rememberTypedText(search.query, search.onQuery)
        val focus = remember { FocusRequester() }
        OnFind { focus.requestFocus() }
        FtTextField(
            text.value, text::type, search.label, Modifier.padding(top = 16.dp, bottom = 6.dp).fillMaxWidth(),
            placeholder = t("Form Inputs.Search Text Hint"), icon = "magnifying-glass", clearable = true, maxLength = search.maxLength, focusRequester = focus,
        )
    }
}

/** The title, which wraps beside the buttons for the search, the order and the season, and the search that opens below. */
@Composable
private fun TitleRow(id: String, state: PlaylistPage, search: LibrarySearch?, hasOrder: Boolean, title: @Composable (Modifier) -> Unit) {
    val toggle = rememberSearchToggle(search)
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        SelectionContainer(Modifier.weight(1f)) { title(Modifier) }
        ButtonRow {
            if (toggle != null) SearchButton(toggle)
            state.seasons?.let { seasons ->
                val overlays = LocalOverlays.current
                val label = t("Playlist.Season")
                val isChosen = seasons.value.isNotEmpty()
                val name = if (isChosen) seasons.options.find { it.value == seasons.value }?.label.orEmpty() else label
                HeaderButton("tv", name, selected = isChosen) { overlays.choose(label, seasons) { setSeason(id, it) } }
            }
            if (hasOrder || state.seasons != null) SortControl(state.sort, 48.dp) { setOrder(id, it) }
        }
    }
    if (toggle?.shows == true) Box(Modifier.padding(bottom = 8.dp)) { SearchRow(toggle) }
}

/** The most used actions as buttons, and the others behind More. */
@Composable
private fun PlaylistActions(id: String, state: PlaylistPage, modifier: Modifier) {
    val actions = rememberItemActions()
    val scope = rememberCoroutineScope()
    // The core only keeps the last few menus, so running an action needs a new one.
    fun withMenu(use: (Menu) -> Unit) = scope.launch { ask<PageInput, Menu>("playlist.menu", PageInput(id))?.let(use) }.let {}

    val buttons = buildList {
        for (action in state.actions) {
            val isQueue = action.icon == "add-to-queue"
            add(
                FillingButton(
                    registryName(action.icon ?: "ellipsis"), action.shortLabel ?: action.label, action.label, isSelected = action.checked.takeIf { action.isToggle }, isEnabled = !action.disabled,
                    isBusy = isQueue && state.queueing,
                ) {
                    withMenu { current ->
                        val picked = current.actions.find { it.icon == action.icon || it.label == action.label } ?: return@withMenu
                        if (picked.submenu.isEmpty()) actions.run(current.id, picked) else actions.show(Menu(current.id, picked.label, items = picked.submenu))
                    }
                },
            )
        }
        state.scan?.let { scan ->
            add(FillingButton("xmark", "${t("User Playlists.Cancel")} (${scan.checked}/${scan.total})", isBusy = true, keepsLabel = true) { act("playlist.cancelScan", PageInput(id)) })
        }
        if (state.canShare) add(FillingButton("share-nodes", null, t("Share.Share Playlist")) { showShareMenu(ShareInput("playlist", id = state.id)) })
        if (state.hasMenu) add(FillingButton("ellipsis", t("More"), t("Video.More Options")) { withMenu { actions.show(Menu(it.id, it.title, items = it.items)) } })
    }
    FillingButtons(buttons, modifier, gap = 8.dp, fills = false, size = ButtonSize.Small)
}
