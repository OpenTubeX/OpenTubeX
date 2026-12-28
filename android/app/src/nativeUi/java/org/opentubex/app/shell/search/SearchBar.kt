package org.opentubex.app.shell.search

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.DurationText
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.LocalBackdrop
import org.opentubex.app.design.Otx
import org.opentubex.app.design.blursBackdrop
import org.opentubex.app.design.elevation
import org.opentubex.app.design.leavesWithArrowKeys
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.showItem
import org.opentubex.app.design.userText
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.SearchTarget
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.shell.HostedOverlays
import org.opentubex.app.shell.IdInput
import org.opentubex.app.shell.LinkGroup
import org.opentubex.app.shell.LinksInput
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.QueryInput
import org.opentubex.app.shell.SearchField
import org.opentubex.app.shell.SearchPreview
import org.opentubex.app.shell.SearchRow
import org.opentubex.app.shell.TabIdInput
import org.opentubex.app.shell.keys.comesFromRemote
import org.opentubex.app.shell.overlays.DESTRUCTIVE_LABEL
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellIconButton
import org.opentubex.app.shell.ui.ShellRow
import org.opentubex.app.shell.ui.ShellThumbnail
import org.opentubex.app.shell.ui.ShellType
import org.opentubex.app.shell.ui.roundness

/** Rows of the search history and suggestions together, as SEARCH_RESULTS_DISPLAY_LIMIT in src/constants.js. */
private const val MAX_ROWS = 14
private const val SUGGESTION_DELAY_MS = 200L
private const val PREVIEW_DELAY_MS = 250L

/** The platform and filters that the next search of a tab uses. */
@Composable
internal fun rememberSearchField(tabId: String): SearchField = rememberSlice("shell.searchField", TabIdInput(tabId), SearchField())

/** The field and its list fade to the side while a Back gesture closes them. */
@Composable
internal fun Modifier.leavesWithSearch(): Modifier {
    val outwards = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1 else 1
    return graphicsLayer {
        val left = SearchState.leaving?.invoke() ?: 0f
        alpha = 1f - left
        translationX = 24.dp.toPx() * left * outwards
    }
}

/** The search field of the header. Its list shows separately, above the page. */
@Composable
internal fun SearchBar(tab: Tab, modifier: Modifier = Modifier, onClose: (() -> Unit)?) {
    val field = rememberSearchField(tab.id)
    // The row that the arrow keys chose shows in the field, to go on typing from there.
    val value = SearchState.chosen?.text?.atEnd() ?: SearchState.text(tab.id)
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val query = value.text
    DisposableEffect(Unit) { onDispose { SearchState.isFocused = false } }

    // The field of tablets is always there, and takes the focus only when asked to.
    var seenRequests by remember { mutableIntStateOf(if (onClose != null) -1 else SearchState.focusRequests) }
    LaunchedEffect(SearchState.focusRequests) {
        if (SearchState.focusRequests == seenRequests) return@LaunchedEffect
        seenRequests = SearchState.focusRequests
        runCatching { focus.requestFocus() }
        keyboard?.show()
    }
    // It stays while it has the focus, where it is always there or shows over the page of a TV.
    var seenClosings by remember { mutableIntStateOf(SearchState.closings) }
    LaunchedEffect(SearchState.closings) {
        if (SearchState.closings == seenClosings) return@LaunchedEffect
        seenClosings = SearchState.closings
        if (SearchState.isFocused || SearchState.isListFocused) focusManager.clearFocus()
    }
    val submit = { if (query.isBlank()) focus.requestFocus() else SearchState.submit(tab.id, query)
        Unit }
    val colors = Otx.colors
    // The open list continues the field as one panel.
    val radius = 24.dp * roundness()
    val shape = if (SearchState.isListed) RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp) else RoundedCornerShape(radius)
    val isTv = LocalShellLayout.current.isTv
    val button = if (onClose == null) 36.dp else 48.dp
    val context = LocalContext.current
    Row(
        modifier.onPreviewKeyEvent { !isTv && !it.nativeKeyEvent.comesFromRemote(context) && SearchState.onKey(it) }.fillMaxWidth().height(if (onClose == null) 45.dp else 48.dp).onGloballyPositioned { SearchState.fieldBounds = it.boundsInRoot() }
            .then(if (onClose == null) Modifier else Modifier.leavesWithSearch()).clip(shape).background(colors.searchBar).border(if (isTv && SearchState.isFocused) BorderStroke(2.dp, colors.primary) else BorderStroke(1.dp, colors.token("input-border-color", Color.Transparent)), shape),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onClose != null) ShellIconButton("arrow-left", t("Close"), onClose)
        Box(Modifier.weight(1f).padding(start = if (onClose == null) 16.dp else 8.dp), contentAlignment = Alignment.CenterStart) {
            if (query.isEmpty()) Text(field.placeholder, style = Otx.type.field, color = colors.token("input-placeholder", colors.textTertiary), maxLines = 1, overflow = TextOverflow.Ellipsis)
            BasicTextField(
                value = value,
                onValueChange = { SearchState.setText(tab.id, it) },
                singleLine = true,
                textStyle = Otx.type.field.copy(color = colors.text),
                cursorBrush = SolidColor(colors.primary),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text, imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { submit() }),
                modifier = Modifier
                    .fillMaxWidth()
                    .leavesWithArrowKeys(isTv)
                    .focusRequester(focus)
                    .onFocusChanged { SearchState.isFocused = it.isFocused }
                    .semantics { contentDescription = field.placeholder }
                    .onPreviewKeyEvent { event ->
                        if (event.type == KeyEventType.KeyDown && event.key == Key.Escape) {
                            (onClose ?: SearchState::close)()
                            true
                        } else false
                    },
            )
        }
        if (query.isNotEmpty()) ShellIconButton("xmark", t("Search Bar.Clear Input"), { SearchState.setText(tab.id, TextFieldValue()); focus.requestFocus() }, size = 32.dp, iconSize = 24.dp, tint = colors.textSecondary)
        ShellIconButton(
            "filter", t("Search Filters.Search Filters"),
            onClick = { HostedOverlays.show("searchFilters", isOpen = true) },
            onLongClick = { SearchState.clearFilters(tab) },
            longClickLabel = t("Search Filters.Clear Filters"),
            size = button,
            iconSize = if (onClose == null) 19.2.dp else 20.dp,
            active = field.hasFilters,
        )
        ShellIconButton(if (SearchState.isLink) "arrow-right" else "magnifying-glass", t("Search Bar.Search"), submit, if (onClose == null) Modifier.padding(horizontal = 3.dp) else Modifier, size = button, iconSize = if (onClose == null) 19.2.dp else 20.dp, tint = if (query.isEmpty()) colors.textTertiary else colors.text)
    }
}

/** The search history, suggestions and link preview for what the field holds. */
@Composable
internal fun SearchList(tab: Tab, modifier: Modifier = Modifier) {
    val query = if (SearchState.isEdited) SearchState.text(tab.id).text.trim() else ""
    val history = rememberSlice("shell.searchHistory", QueryInput(query), emptyList<SearchRow>())
    val limit by rememberSetting("visibleSearchSuggestions", 10)
    val suggestions by produceState(emptyList<String>(), query) {
        if (query.isEmpty()) {
            value = emptyList()
            return@produceState
        }
        delay(SUGGESTION_DELAY_MS)
        value = try {
            Core.call<QueryInput, List<String>>("shell.searchSuggestions", QueryInput(query))
        } catch (error: CoreException) {
            emptyList()
        }
    }
    val preview by produceState<SearchPreview?>(null, query) {
        value = null
        // Only links have a preview, and typing one by hand must not load every prefix of it.
        if (':' !in query && '@' !in query) return@produceState
        delay(PREVIEW_DELAY_MS)
        value = try {
            Core.call<QueryInput, SearchPreview?>("shell.searchPreview", QueryInput(query))
        } catch (error: CoreException) {
            null
        }
    }
    val choice = SearchState.choice
    val searched = history.mapTo(HashSet(), SearchRow::query)
    val shownSuggestions = if (query.isEmpty()) emptyList() else suggestions.distinct().filterNot(searched::contains).take((MAX_ROWS - history.size).coerceAtLeast(0))
    val isListed = history.isNotEmpty() || shownSuggestions.isNotEmpty() || preview != null
    DisposableEffect(isListed) {
        SearchState.isListed = isListed
        choice.clear()
        onDispose {
            SearchState.isListed = false
            SearchState.isListFocused = false
            SearchState.isLink = false
        }
    }
    if (!isListed) return
    val rows = history.map { row -> SearchOption(SearchTarget(row.query, tab.id, row.id, row.text), { Core.launch("shell.removeSearch", IdInput(row.id)) }) { SearchState.submit(tab.id, row.query, entryId = row.id) } } +
        shownSuggestions.map { text -> SearchOption(SearchTarget(text, tab.id), onRemove = null) { SearchState.submit(tab.id, text) } }
    SideEffect {
        SearchState.options = rows
        SearchState.isLink = preview != null
    }
    val list = rememberLazyListState()
    LaunchedEffect(choice.index) { if (choice.index >= 0) list.showItem(choice.index + if (preview == null) 0 else 1) }
    // The rows for new text begin at the top. Otherwise the list would stay at a row that both
    // have, and leave out what comes before it, such as the preview that loads last.
    DisposableEffect(query, shownSuggestions, preview) {
        list.requestScrollToItem(0)
        onDispose {}
    }
    val shape = RoundedCornerShape(bottomStart = 16.dp, bottomEnd = 16.dp)
    LazyColumn(
        modifier
            .onFocusChanged { SearchState.isListFocused = it.hasFocus }
            .fillMaxWidth()
            .heightIn(max = 48.dp * (limit.coerceIn(1, 20) + (preview?.groupRows ?: 0)) + 10.dp)
            .elevation(Elevation.Menu, shape)
            .clip(shape)
            .blursBackdrop(LocalBackdrop.current, Otx.colors.blurs.searchBar, shape)
            .background(Otx.colors.searchBar),
        list,
        PaddingValues(vertical = 5.dp),
    ) {
        preview?.let { shown -> item(key = "preview", contentType = "preview") { LinkPreview(tab, query, shown) } }
        itemsIndexed(history, key = { _, row -> "history:${row.id}" }, contentType = { _, _ -> "row" }) { index, row ->
            SearchRowView(rows[index], row.label, row.icon, index == choice.index, onFill = { SearchState.setText(tab.id, row.query.atEnd()) })
        }
        itemsIndexed(shownSuggestions, key = { _, text -> "suggestion:$text" }, contentType = { _, _ -> "row" }) { index, text ->
            SearchRowView(rows[history.size + index], text, "magnifying-glass", history.size + index == choice.index, onFill = { SearchState.setText(tab.id, text.atEnd()) })
        }
    }
}

/** The menus of what the search lists. Elsewhere than on TVs, the page that an entry opens closes the search. */
@Composable
private fun rememberSearchActions(): ItemActions {
    val isTv = LocalShellLayout.current.isTv
    return rememberItemActions { if (isTv) SearchState.leave() }
}

private fun String.atEnd() = TextFieldValue(this, TextRange(length))

/**
 * @param isChosen by the arrow keys
 * @param onFill puts the text into the field, to go on from there
 */
@Composable
private fun SearchRowView(option: SearchOption, label: String, icon: String, isChosen: Boolean, onFill: () -> Unit) {
    val hover = Otx.colors.token("dropdown-item-hover-color", Otx.colors.pressed)
    val isRemoving = isChosen && SearchState.choice.isRemoving
    val text = option.target.text ?: option.text
    val actions = rememberSearchActions()
    Row(
        Modifier.fillMaxWidth().then(if (isChosen) Modifier.background(hover) else Modifier).heightIn(min = 48.dp).padding(end = 10.dp).semantics { selected = isChosen },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PressSurface(option.onPick, Modifier.weight(1f).heightIn(min = 48.dp), { actions.openSearchMenu(option.target) }, t("Video.More Options"), label = label.takeIf { it != text }, radius = 0.dp, contentAlignment = Alignment.CenterStart) {
            Row(Modifier.padding(start = 15.dp, end = 4.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(16.dp), Alignment.Center) { ShellIcon(icon, Modifier.requiredSize(19.2.dp), size = 19.2.dp, tint = Otx.colors.textSecondary) }
                Text(text, style = Otx.type.field.userText(), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        ShellIconButton("arrow-up-left", "${t("Search Bar.Use Suggestion")}: $text", onFill, iconSize = 19.dp, tint = Otx.colors.textSecondary, tooltip = t("Search Bar.Use Suggestion"))
        if (option.onRemove != null) ShellIconButton("xmark", "${t("Search Bar.Remove")}: $text", option.onRemove, Modifier.padding(start = 8.dp), iconSize = 16.8.dp, tint = DESTRUCTIVE_LABEL.copy(alpha = if (isRemoving) 1f else 0.8f), active = isRemoving, tooltip = t("Search Bar.Remove"))
    }
}

/** What a pasted link leads to, or what to do with several links. */
@Composable
private fun LinkPreview(tab: Tab, query: String, preview: SearchPreview) {
    if (preview.groups.isNotEmpty()) return LinkGroups(preview)
    val interactions = remember { MutableInteractionSource() }
    val actions = rememberSearchActions()
    val openMenu = { actions.openSearchMenu(SearchTarget(query, tab.id, text = preview.title)) }
    PressSurface({ SearchState.submit(tab.id, query, preview = preview) }, Modifier.fillMaxWidth(), openMenu, t("Video.More Options"), radius = 0.dp, contentAlignment = Alignment.CenterStart, interaction = interactions) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            if (preview.videoId != null) ShellThumbnail(preview.thumbnail, Modifier.width(96.dp))
            else AsyncImage(preview.avatar, null, Modifier.padding(horizontal = 21.dp).size(54.dp).clip(CircleShape).background(Otx.colors.cardInset), contentScale = ContentScale.Crop)
            Column(Modifier.weight(1f).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(2.dp)) {
                Text(preview.title ?: t("Share.Loading Video Information"), style = ShellType.style(16, 21).userText(), maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (preview.details.isNotEmpty()) DurationText(preview.details, preview.regularDetails, interactions, color = Otx.colors.textSecondary, style = ShellType.style(14, 18).userText())
            }
        }
    }
}

/** The headings, actions and "Open All in New Tabs", which the list makes room for. */
private val SearchPreview.groupRows get() = if (groups.isEmpty()) 0 else groups.sumOf { it.actions.size + 1 } + 1

@Composable
private fun LinkGroups(preview: SearchPreview) = Column(Modifier.fillMaxWidth()) {
    fun run(action: String, links: List<JsonElement>) {
        SearchState.close()
        Core.launch("shell.useLinks", LinksInput(links, action))
    }
    for ((index, group) in preview.groups.withIndex()) {
        if (index > 0) HorizontalDivider(thickness = lineWidth(), color = Otx.colors.divider)
        val thumbnails = group.thumbnails.filterNotNull()
        if (thumbnails.isEmpty()) {
            Text(
                group.label,
                Modifier.padding(start = 14.dp, top = 8.dp, end = 14.dp, bottom = 2.dp).semantics { liveRegion = LiveRegionMode.Polite; heading() },
                Otx.colors.textSecondary, style = Otx.type.supporting,
            )
        } else {
            Row(Modifier.padding(horizontal = 14.dp, vertical = 6.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                StackedThumbnails(thumbnails)
                Text(group.label, Modifier.semantics { liveRegion = LiveRegionMode.Polite; heading() }, style = Otx.type.field)
            }
        }
        for (action in group.actions) BatchAction(action.label, action.icon) { run(action.id, group.links) }
    }
    if (preview.openAll) {
        HorizontalDivider(thickness = lineWidth(), color = Otx.colors.divider)
        BatchAction(t("Search Bar.Open All in New Tabs"), "arrow-up-right-from-square") { run("tabs", preview.groups.flatMap(LinkGroup::links)) }
    }
}

@Composable
private fun BatchAction(label: String, icon: String, onClick: () -> Unit) =
    ShellRow(label, onClick, Modifier.fillMaxWidth(), icon = icon, iconSize = 20.dp, iconTint = Otx.colors.text, padding = 12.dp, gap = 8.dp, radius = 0.dp)

/** The first videos, the first one in front. */
@Composable
private fun StackedThumbnails(urls: List<String>) {
    Box(Modifier.width(96.dp).height(54.dp), contentAlignment = Alignment.CenterStart) {
        urls.withIndex().reversed().forEach { (index, url) ->
            ShellThumbnail(url, Modifier.padding(start = 16.dp * index).width(84.dp - 10.dp * index).alpha(1f - 0.3f * index))
        }
    }
}
