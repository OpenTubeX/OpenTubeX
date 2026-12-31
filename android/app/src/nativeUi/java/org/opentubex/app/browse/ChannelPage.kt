package org.opentubex.app.browse

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.selection.selectable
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonColor
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.fieldHeight
import org.opentubex.app.design.flexBasis
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.outlineBounds
import org.opentubex.app.design.press
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.userText
import org.opentubex.app.items.EmptyMessage
import org.opentubex.app.items.ErrorMessage
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemGridDefaults
import org.opentubex.app.items.ItemGridScope
import org.opentubex.app.items.ItemKind
import org.opentubex.app.items.ItemList
import org.opentubex.app.items.OwnSearch
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.RetryButton
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.pressLink
import org.opentubex.app.items.coreId
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.ChannelContent
import org.opentubex.app.model.ChannelInput
import org.opentubex.app.model.ChannelPage
import org.opentubex.app.model.ChannelShelf
import org.opentubex.app.model.EmptyState
import org.opentubex.app.model.PageInput
import org.opentubex.app.shell.LocalNavigator
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.keys.abovePanel
import org.opentubex.app.shell.keys.panelArrows
import org.opentubex.app.shell.pages.PageState

@Serializable
private data class SortInput(val page: String, val value: String)

@Serializable
private data class FilterText(val page: String, val text: String)

@Serializable
private data class SearchType(val page: String, val type: String)

@Serializable
private data class WatchedInput(val page: String, val hide: Boolean)

/** A YouTube channel. */
@Composable
fun ChannelPage(page: PageState) {
    val id = page.coreId()
    val (address, tab) = page.route.segments.drop(1).let { it.getOrNull(0) to it.getOrNull(1) }
    val query = page.route.query
    val url = query["url"]
    val input = ChannelInput(id, address.takeIf { url == null }, url, tab, query["searchQueryText"], page.isIncognito, page.tabId)
    // The page completes its own address, which must not empty it in between.
    val state = rememberPageSlice<ChannelInput, ChannelPage>("channel.page", input, key = "channel")
    LaunchedEffect(state?.route) { state?.route?.let { if (page.route.fullPath != it) page.navigator.replace(Route(it)) } }
    LaunchedEffect(state?.name) { state?.name?.ifEmpty { null }?.let(page::setTitle) }
    val isLoading = state == null || state.loading
    ReportsLoading(page, isLoading || state?.content?.loading == true)
    when {
        isLoading -> PageCard { Box(Modifier.fillMaxWidth().weight(1f), Alignment.Center) { FtLoader() } }
        state!!.restricted != null -> PageCard { FtStatusMessage(state.restricted, Modifier.padding(top = 24.dp), icon = "user-lock") }
        else -> Channel(state, id)
    }
}

@Composable
private fun Channel(state: ChannelPage, page: String) {
    val scroll = rememberItemScroll()
    val scope = rememberCoroutineScope()
    val content = state.content
    val list = rememberItemList(content?.list)
    val shelves = content?.shelves.orEmpty().map { it to rememberItemList(it.list) }
    var closedShelves by rememberSaveable { mutableStateOf(emptyList<Int>()) }
    val retry = { act("channel.retry", PageInput(page)) }
    OwnSearch(scroll, isOffered = state.canSearch && state.error == null)
    val side = if (state.tab == "home") shelfMargin() else 16.dp * Otx.density
    val bottom = ItemGridDefaults.contentPadding().calculateBottomPadding()
    val isSplit = showsSectionCards()
    val selectTab = { tab: String ->
        act("channel.selectTab", PageTab(page, tab))
        // Another tab starts at its top, with the header where it is.
        if (scroll.grid.firstVisibleItemIndex > 0) scope.launch { scroll.scrollToTop(animated = false) }
        Unit
    }
    Box(Modifier.panelArrows(state.tabs.map { it.id }, state.tab, selectTab)) {
        HeaderCards(scroll) { top ->
            ItemGrid(scroll = scroll, contentPadding = PaddingValues(start = side, top = top, end = side, bottom = bottom)) {
                item("header") { ChannelHeader(state, page, Modifier.fullBleed(side).abovePanel(), selectTab) }
                val error = state.error
                // The padding of the header itself ends its card.
                if (isSplit && (error != null || state.savedCopy != null || content != null)) sectionGap("content", end = 0.dp, space = 10.dp)
                // The cards of these tabs keep some distance, also where they fill the width.
                val hasCard = !isSplit && error == null && content != null && (state.tab == "home" && !content.loading || content.about != null)
                if (hasCard) item("content-gap") { Spacer(Modifier.fullBleed(side).fillMaxWidth().height(if (state.tab == "home") 8.dp else 20.dp).background(Otx.colors.background)) }
                if (error != null) {
                    item("error", "status") { FtStatusMessage(error.message, icon = if (error.retryable) "circle-exclamation" else "link-slash", isError = error.retryable, actions = if (error.retryable) ({ RetryButton(retry) }) else null) }
                    return@ItemGrid
                }
                state.savedCopy?.let { message -> item("saved") { FtStatusMessage(message, Modifier.padding(bottom = 16.dp), icon = "clock-rotate-left", compact = true, actions = { FtButton(t("User Playlists.SinglePlaylistView.Retry"), retry, icon = "arrows-rotate") }) } }
                if (content == null) return@ItemGrid
                val about = content.about
                when {
                    content.failed && !content.loading -> item("failed", "status") { ErrorMessage(t("Channel.Tab Load Error"), retry) }
                    state.tab == "home" -> shelves.forEachIndexed { index, (shelf, items) ->
                        if (items != null) shelf(index, shelf, items, top = if (index == 0 && hasCard) 0.dp else 8.dp, isOpen = index !in closedShelves) { closedShelves = if (index in closedShelves) closedShelves - index else closedShelves + index }
                    }
                    about != null -> if (content.loading) item("loading", "status") { CenteredLoader() } else {
                        if (isSplit) item("about-top") { Spacer(Modifier.height(20.dp)) }
                        about(about, page)
                    }
                    else -> tabContent(state, content, list, page)
                }
            }
        }
    }
}

/** The shelves of a channel's Home are narrower than its other tabs. */
@Composable
private fun shelfMargin(): Dp {
    val window = Otx.window
    val card = if (LocalShellLayout.current.isTv) window.pageWidth - 16.dp else window.pageWidth
    return maxOf(16.dp * Otx.density, (card - window.width * 0.85f) / 2)
}

@Composable
private fun CenteredLoader() = Box(Modifier.fillMaxWidth().padding(vertical = 40.dp), Alignment.Center) { FtLoader() }

private fun ItemGridScope.tabContent(state: ChannelPage, content: ChannelContent, list: ItemList?, page: String) {
    item("toolbar:${state.tab}", "toolbar") { if (state.tab == "search") SearchToolbar(content, page) else Toolbar(state.tab, content, page) }
    val isWatched = content.hideWatched == true && !content.loading
    val icon = when {
        state.tab == "search" || !content.filter.isNullOrEmpty() -> "magnifying-glass"
        isWatched -> "check"
        else -> state.tabs.find { it.id == state.tab }?.icon ?: "video"
    }
    val kind = when (state.tab) {
        "shorts" -> ItemKind.Shorts
        "community" -> ItemKind.Posts
        else -> ItemKind.Videos
    }
    // The core says why the loaded videos do not show, while there may be more.
    if (content.empty != null && list?.isEmpty == true && list.info.hasMore && isWatched) item("watched", "status") { EmptyMessage(EmptyState(icon, content.empty)) }
    list(list, isLoading = content.loading, kind = if (state.tab == "search") ItemKind.of(list) else kind) { content.empty?.let { EmptyMessage(EmptyState(icon, it)) } }
}

/** What sorts and filters the shown tab. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Toolbar(tab: String, content: ChannelContent, page: String) {
    val navigator = LocalNavigator.current
    val isWide = Otx.window.width > 800.dp
    val viewAll = content.viewAllRoute
    val hidesWatched = content.hideWatched
    val sort = content.sort
    val filter = content.filter
    val hasFilter = filter != null && (filter.isNotEmpty() || content.list.let { it != null && (it.count > 1 || it.hasMore) })
    if (viewAll == null && hidesWatched == null && sort == null && !hasFilter) return
    FlowRow(
        // The rows leave room for the labels of the fields.
        Modifier.fillMaxWidth().padding(top = if (hasFilter || sort != null) 8.dp else 0.dp, bottom = 10.dp),
        Arrangement.spacedBy(10.dp, Alignment.End),
        Arrangement.spacedBy(18.dp),
        Alignment.CenterVertically,
    ) {
        if (viewAll != null) {
            FtButton(
                t("Channel.View All"), { navigator.open(Route(viewAll)) }, Modifier.padding(start = 5.dp), icon = "arrow-right", variant = ButtonVariant.Outlined,
                color = ButtonColor(Color.Transparent, Otx.colors.accent),
            )
            // What fields that grow leave.
            Spacer(Modifier.weight(0.001f))
        }
        if (hidesWatched != null) FtSwitch(t("Channel.Hide Watched"), hidesWatched, { act("channel.setHideWatched", WatchedInput(page, it)) })
        val field = if (Otx.window.isNarrow) Modifier.fillMaxWidth() else Modifier.weight(1f).flexBasis(200.dp)
        if (filter != null && hasFilter) ListFilter(tab, filter, page, (if (isWide) Modifier.widthIn(max = 340.dp) else field).outlineBounds())
        if (sort != null) ChoiceField(t("Global.Sort By"), sort, { act("channel.sort", SortInput(page, it)) }, (if (isWide) Modifier.widthIn(max = 200.dp) else field).outlineBounds())
    }
}

/** Looks through the playlists or posts that have loaded. */
@Composable
private fun ListFilter(tab: String, filter: String, page: String, modifier: Modifier) {
    var text by rememberSaveable(tab) { mutableStateOf(filter) }
    FtTextField(
        text,
        {
            text = it
            act("channel.filter", FilterText(page, it))
        },
        t(if (tab == "playlists") "User Playlists.Search bar placeholder" else "Channel.Posts.Search Posts"), modifier,
        icon = "magnifying-glass", placeholder = t("Form Inputs.Search Text Hint"), clearable = true, maxLength = 255,
    )
}

/** The kinds of results of a search in the channel, and their order. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SearchToolbar(content: ChannelContent, page: String) = FlowRow(
    // The rows leave room for the label of the field.
    Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 16.dp),
    Arrangement.SpaceBetween,
    Arrangement.spacedBy(20.dp),
    Alignment.CenterVertically,
) {
    val types = content.types
    if (types != null) {
        // As high as the field, which only comes with the results.
        FlowRow(Modifier.padding(end = 16.dp).heightIn(min = fieldHeight()), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp, Alignment.CenterVertically)) {
            for (type in types.options) SearchTypeChip(type.label, type.value == types.value) { act("channel.filterSearch", SearchType(page, type.value)) }
        }
    }
    val sort = content.sort
    if (sort != null && content.list.let { it != null && (it.hasMore || it.count > 1) }) {
        ChoiceField(t("Global.Sort By"), sort, { act("channel.sort", SortInput(page, it)) }, Modifier.width(200.dp).outlineBounds())
    }
}

@Composable
private fun SearchTypeChip(label: String, isSelected: Boolean, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val rest = if (isSelected) colors.selected else colors.token("search-bar-color", colors.cardInset)
    val style = PressStyle(
        rest, PressStyle.stateLayer(rest, colors.text, 0.08f), PressStyle.stateLayer(rest, colors.text, 0.12f), 8.dp * roundness, 4.dp * roundness,
        border = if (isSelected) Color.Transparent else colors.border, focus = colors.primary, focusContrast = colors.focusContrast,
    )
    Text(
        label,
        Modifier.pressSurface(interactions, style, isSelected).selectable(isSelected, interactions, indication = null, role = Role.RadioButton, onClick = onClick).padding(horizontal = 15.dp, vertical = 8.dp),
        if (isSelected) colors.onSelected else colors.text, style = Otx.type.caption.copy(fontSize = 13.3.sp, lineHeight = 15.sp),
    )
}

private fun ItemGridScope.shelf(index: Int, shelf: ChannelShelf, items: ItemList, top: Dp, isOpen: Boolean, onToggle: () -> Unit) {
    item("shelf:$index", "shelf") { ShelfHeading(shelf, top, isOpen, onToggle) }
    if (!isOpen) return
    cards(items, kind = if (shelf.isShorts && items[0]?.type == "short") ItemKind.Shorts else if (shelf.isPosts) ItemKind.Posts else ItemKind.of(items))
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ShelfHeading(shelf: ChannelShelf, top: Dp, isOpen: Boolean, onToggle: () -> Unit) = Column(Modifier.padding(top = top, bottom = 11.5.dp)) {
    val layoutDirection = LocalLayoutDirection.current
    // The whole line opens and closes the shelf, but keys have to reach the link in it too.
    FlowRow(
        Modifier.fillMaxWidth().pointerInput(onToggle) { detectTapGestures { onToggle() } }.padding(bottom = 11.dp),
        Arrangement.spacedBy(10.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.press(onClick = onToggle).semantics { heading() }, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            val marker = Otx.colors.accent
            Canvas(Modifier.size(13.dp, 11.dp).graphicsLayer { rotationZ = if (isOpen) 0f else if (layoutDirection == LayoutDirection.Rtl) 90f else -90f }) {
                drawPath(Path().apply { moveTo(0f, 0f); lineTo(size.width, 0f); lineTo(size.width / 2, size.height); close() }, marker)
            }
            Text(shelf.title, style = Otx.type.pageTitle.copy(fontWeight = FontWeight.SemiBold).userText())
        }
        val route = shelf.route
        if (route != null) {
            Row(
                Modifier.pressLink(pageLink(route, shelf.title)).padding(horizontal = 7.dp, vertical = 5.dp),
                Arrangement.spacedBy(6.dp),
                Alignment.CenterVertically,
            ) {
                FtIcon("list", null, Modifier.size(20.dp), Otx.colors.link)
                Text(t("Channel.Home.View Playlist"), color = Otx.colors.link, style = Otx.type.body.copy(fontSize = 17.sp, fontStyle = FontStyle.Italic))
            }
        }
    }
    Spacer(Modifier.fillMaxWidth().height(lineWidth()).background(Otx.colors.primary))
    shelf.subtitle?.let { Text(it, Modifier.padding(top = 10.dp), Otx.colors.textTertiary, style = Otx.type.body.copy(fontStyle = FontStyle.Italic).userText()) }
}
