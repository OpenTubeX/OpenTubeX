package org.opentubex.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.design.*
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.items.cards.LinkedText
import org.opentubex.app.items.moveKeys
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

private const val PAGE = 100
private const val NAME_LENGTH = 200

@Serializable
internal data class ListQuery(val query: String, val limit: Int)

@Immutable
@Serializable
private class FeedList(
    val count: Int = 0,
    val shown: List<String> = emptyList(),
    val sortOrder: String = "custom",
    val canReorder: Boolean = false,
    val showsBells: Boolean = false,
    val feeds: List<Feed> = emptyList(),
)

@Immutable
@Serializable
private data class Feed(
    val url: String,
    val name: String,
    val avatar: String? = null,
    val notifies: Boolean = false,
    val lastItem: String? = null,
    val failed: Boolean = false,
    val reloading: Boolean = false,
)

@Serializable
private class AddressInput(val address: String)

@Serializable
private class UrlInput(val url: String)

@Serializable
private class UrlsInput(val urls: List<String>)

@Serializable
private class RenameInput(val url: String, val title: String)

@Serializable
private class BellInput(val url: String, val notifies: Boolean)

@Serializable
private class FeedMove(val url: String, val order: List<String>)

/** Raises the limit of a list that the core sends in parts, when its end comes into view. */
@Composable
internal fun LoadMoreAtEnd(list: LazyListState, hasMore: () -> Boolean, onMore: () -> Unit) {
    // What they compare can be another list by then, such as after a search.
    val more by rememberUpdatedState(hasMore)
    val load by rememberUpdatedState(onMore)
    LaunchedEffect(list) {
        snapshotFlow { more() && (list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= list.layoutInfo.totalItemsCount - 4 }
            .distinctUntilChanged().filter { it }.collect { load() }
    }
}

/** Scrolls no further than it takes to show the row at [index]. */
private suspend fun LazyListState.showRow(index: Int) {
    val row = layoutInfo.visibleItemsInfo.find { it.index == index }
    if (row != null && row.offset >= 0 && row.offset + row.size <= layoutInfo.viewportEndOffset - layoutInfo.afterContentPadding) return
    if (index <= firstVisibleItemIndex) return scrollToItem(index)
    scrollToItem(index)
    val placed = layoutInfo.visibleItemsInfo.find { it.index == index } ?: return
    scrollBy((placed.offset + placed.size - (layoutInfo.viewportEndOffset - layoutInfo.afterContentPadding)).toFloat())
}

/** The RSS feeds that the user follows. */
@Composable
internal fun FeedsPage() {
    val scope = LocalSettingsScope.current
    val actions = scope.actions
    var query by rememberSaveable { mutableStateOf("") }
    var limit by rememberSaveable { mutableIntStateOf(PAGE) }
    val input = ListQuery(rememberSettled(query).value, limit)
    val state = rememberSlice<ListQuery, FeedList>("settings.feeds", input).value ?: return
    val selected = remember { mutableStateListOf<String>() }
    // The addresses of all, of which only the first ones are here with their names.
    var order by remember(state) { mutableStateOf(state.shown) }
    val feeds = remember(state, order) { state.feeds.associateBy(Feed::url).let { loaded -> order.mapNotNull(loaded::get) } }
    val list = rememberLazyListState()
    LoadMoreAtEnd(list, { state.shown.size > limit }) { limit += PAGE }
    val dragging = rememberReorderableLazyListState(list) { from, to ->
        val start = order.indexOf(from.key)
        val end = order.indexOf(to.key)
        if (start >= 0 && end >= 0) order = order.toMutableList().apply { add(end, removeAt(start)) }
    }
    val announce = rememberMoveAnnouncer()
    fun save(feed: Feed) {
        if (order == state.shown) return
        val next = order
        actions.run({ order = state.shown }) {
            tell("settings.moveFeed", FeedMove(feed.url, next))
            announce(feed.name, next.indexOf(feed.url), next.size)
        }
    }
    // The handles keep the callbacks that they began with, from before the last move.
    val drop by rememberUpdatedState { feed: Feed -> save(feed) }
    // A list drops a row that moves out of view, and the focus of the keys that moved it with it.
    var moved by remember { mutableStateOf<String?>(null) }
    val movedHandle = remember { FocusRequester() }
    LaunchedEffect(moved, feeds) {
        val place = feeds.indexOfFirst { it.url == moved }
        if (place < 0) return@LaunchedEffect
        withFrameNanos {}
        list.showRow(list.layoutInfo.totalItemsCount - feeds.size + place)
        withFrameNanos {}
        runCatching { movedHandle.requestFocus() }
        // Until then, feeds that still load push it further down.
        if (place == order.indexOf(moved)) moved = null
    }
    fun move(feed: Feed, place: Int) {
        val index = order.indexOf(feed.url)
        if (index < 0 || place == index || place !in order.indices) return
        // The feed has to load at its new place too, where it gets the focus back.
        limit = maxOf(limit, place + 1)
        moved = feed.url
        order = order.toMutableList().apply { add(place, removeAt(index)) }
        save(feed)
    }
    fun remove(urls: List<String>) {
        val action = { actions.run { tell("settings.removeFeeds", UrlsInput(urls)); selected.removeAll(urls) } }
        if (!Settings.get("unsubscriptionPopupStatus", false)) return action()
        val name = state.feeds.find { it.url == urls.singleOrNull() }?.name
        scope.overlays.confirm(
            if (name != null) t("Channels.Unsubscribe Prompt", "channelName" to name) else tCount("Subscriptions.RSS Feeds.Unsubscribe Selected Prompt", urls.size.toLong()),
            null, t("User Playlists.Remove"), "trash", onConfirm = action,
        )
    }
    val keys = "Subscriptions.RSS Feeds"
    val dropsMoved = Modifier.onPreviewKeyEvent { event ->
        if (event.type == KeyEventType.KeyDown) moved = null
        false
    }
    LazyColumn(dropsMoved.fillMaxSize().imePadding().ftScrollbar(list), list, pagePadding(40.dp, 20.dp)) {
        item("introduction") {
            val text = @Composable { modifier: Modifier -> FeedsDescription(modifier) }
            val sources = @Composable {
                FtButtonGroup(alignment = Alignment.Start, margin = 0.dp) {
                    FtButton(t("$keys.Podcasts.Open"), { scope.place.dialog = OpenSubpage("podcasts") }, icon = "podcast")
                    FtButton(t("$keys.RSSHub.Browse"), { scope.place.dialog = OpenSubpage("rsshub") }, icon = "magnifying-glass")
                }
            }
            if (Otx.window.isNarrow) Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                text(Modifier)
                sources()
            } else Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                sources()
                text(Modifier.weight(1f))
            }
        }
        item("add") { AddFeedField() }
        if (state.count > 1) {
            item("tools") {
                Row(Modifier.padding(top = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    FtTextField(query, { query = it; limit = PAGE }, t("$keys.Search Feeds"), Modifier.weight(1f), FieldVariant.Rounded, icon = "magnifying-glass", clearable = true)
                    FeedSort(state.sortOrder)
                }
            }
        }
        if (state.count > 0) {
            item("selection") {
                // Only shown feeds count as selected, so that a search narrows what is removed.
                val chosen = state.shown.filter(selected::contains)
                Row(Modifier.fillMaxWidth().padding(start = 9.dp, top = 8.dp, bottom = 20.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    FtCheckbox(
                        if (chosen.isEmpty()) tCount("$keys.Feed Count", state.count.toLong()) else tCount("$keys.Selected Count", chosen.size.toLong()),
                        if (chosen.isEmpty()) ToggleableState.Off else if (chosen.size == state.shown.size) ToggleableState.On else ToggleableState.Indeterminate,
                        { if (chosen.size == state.shown.size) selected.removeAll(chosen) else selected += state.shown - chosen.toSet() },
                        Modifier.weight(1f).semantics { contentDescription = t("Profile.Select All") }, enabled = state.shown.isNotEmpty(),
                    )
                    FtButton(t("User Playlists.Remove"), { remove(chosen) }, icon = "trash", variant = ButtonVariant.Text, tone = Tone.Destructive, enabled = chosen.isNotEmpty())
                }
            }
        }
        if (feeds.isEmpty()) item("empty") { FtStatusMessage(t(if (state.count == 0) "$keys.No Feeds" else "$keys.No Matching Feeds"), Modifier.padding(top = if (state.count == 0) 20.dp else 0.dp), icon = if (state.count == 0) "rss" else "magnifying-glass", compact = true) }
        itemsIndexed(feeds, { _, feed -> feed.url }, { _, _ -> "feed" }) { index, feed ->
            ReorderableItem(dragging, feed.url, enabled = state.canReorder) { isDragging ->
                val shape = Otx.shapes.medium
                val surface = if (isDragging) Modifier.shadow(6.dp, shape).background(Otx.colors.background, shape) else Modifier
                Box(Modifier.padding(bottom = 8.dp).then(surface).border(lineWidth(1.dp), if (feed.url in selected) Otx.colors.primary else Otx.colors.textTertiary, shape)) {
                    FeedRow(
                        feed, feed.url in selected, { if (it) selected += feed.url else selected -= feed.url }, state.showsBells, { remove(listOf(feed.url)) },
                        if (state.canReorder) Modifier.draggableHandle(onDragStopped = { drop(feed) }).then(if (moved == feed.url) Modifier.focusRequester(movedHandle) else Modifier).moveKeys("${feed.name}: ${t("User Playlists.Reorder Hint")}", index, order.size, 4.dp * Otx.shapes.roundness, toEnds = true) { move(feed, it) } else null,
                    )
                }
            }
        }
    }
}

private const val RSSHUB_URL = "https://github.com/DIYgod/RSSHub"

@Composable
private fun FeedsDescription(modifier: Modifier) {
    val host = LocalSettingsScope.current.host
    val name = "RSSHub"
    val description = t("Subscriptions.RSS Feeds.Description", "rssHub" to name)
    val links = TextLinkStyles(SpanStyle(Otx.colors.link, textDecoration = linkDecoration()))
    val text = buildAnnotatedString {
        append(description)
        val start = description.indexOf(name)
        if (start >= 0) addLink(LinkAnnotation.Clickable(RSSHUB_URL, links) { host.openLink(RSSHUB_URL) }, start, start + name.length)
    }
    LinkedText(text, Otx.type.plain, modifier)
}

@Composable
private fun AddFeedField() {
    val actions = LocalSettingsScope.current.actions
    var address by rememberSaveable { mutableStateOf("") }
    var isAdding by remember { mutableStateOf(false) }
    fun add() {
        if (address.isBlank() || isAdding) return
        isAdding = true
        actions.run({ isAdding = false }) {
            if (Core.call<AddressInput, Boolean>("settings.followFeed", AddressInput(address))) address = ""
            isAdding = false
        }
    }
    Column(Modifier.padding(top = 16.dp).outlineBounds()) {
        FtTextField(
            address, { address = it }, t("Subscriptions.RSS Feeds.Add Feed"), placeholder = t("Subscriptions.RSS Feeds.Feed URL"), icon = "rss", enabled = !isAdding, onSubmit = ::add,
            action = FieldAction("plus", t("Subscriptions.RSS Feeds.Add Feed"), address.isNotBlank(), ::add), keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri),
        )
        if (isAdding) FtLinearProgress(null, Modifier.fillMaxWidth().padding(top = 4.dp), flat = true)
    }
}

@Composable
private fun FeedSort(order: String) {
    val actions = LocalSettingsScope.current.actions
    var open by remember { mutableStateOf(false) }
    val row = SettingsTree.loaded?.row("rssFeedsSortBy") ?: return
    val options = row.options.map { it.toSelectOption() }
    val chosen = options.find { it.value.text == order }
    val icon = chosen?.icon ?: "arrow-down-wide-short"
    if (!Otx.window.isNarrow) return FtSelect(row.label(), options, chosen?.value, { if (it != null) actions.change(row, it) }, Modifier.width(240.dp), icon = icon)
    FtIconButton(icon, row.label(), { open = true }, size = 48.dp)
    if (open) FtOptionsSheet(row.label(), options, chosen?.value, { if (it != null) actions.change(row, it) }, { open = false })
}

@Composable
private fun FeedRow(feed: Feed, selected: Boolean, onSelect: (Boolean) -> Unit, showsBell: Boolean, onRemove: () -> Unit, handle: Modifier?) {
    val actions = LocalSettingsScope.current.actions
    var isRenaming by remember { mutableStateOf(false) }
    var isTyping by remember { mutableStateOf(false) }
    var returnsFocus by remember { mutableStateOf(false) }
    fun stopRenaming() {
        // Someone who went on to something else stays there.
        returnsFocus = isTyping
        isRenaming = false
    }
    val keys = "Subscriptions.RSS Feeds"
    Row(Modifier.fillMaxWidth().padding(horizontal = 9.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        FtCheckbox("", selected, onSelect, Modifier.size(32.dp, 48.dp).semantics { contentDescription = t("$keys.Select Feed", "feed" to feed.name) })
        Box(Modifier.size(32.dp), Alignment.Center) {
            when {
                feed.reloading -> FtLoader(LoaderSize.Inline)
                feed.failed -> FtIcon("circle-exclamation", null, Modifier.size(26.4.dp), Otx.colors.errorText)
                feed.avatar != null -> FtAvatar(feed.avatar, 32.dp, fallbackIcon = "rss")
                else -> FtIcon("rss", null, Modifier.size(26.4.dp), Otx.colors.textSecondary)
            }
        }
        if (isRenaming) {
            CommitField(feed.name, t("$keys.Feed Name"), Modifier.weight(1f).onFocusChanged { isTyping = it.hasFocus }, maxLength = NAME_LENGTH, onCancel = ::stopRenaming) { name ->
                stopRenaming()
                // An empty name keeps the old one.
                if (name.isNotBlank() && name.trim() != feed.name) actions.run { tell("settings.renameFeed", RenameInput(feed.url, name.trim())) }
            }
        } else {
            val name = remember { FocusRequester() }
            LaunchedEffect(Unit) {
                if (!returnsFocus) return@LaunchedEffect
                // The field that leaves takes the focus with it.
                withFrameNanos {}
                runCatching { name.requestFocus() }
                returnsFocus = false
            }
            Column(Modifier.weight(1f).focusRequester(name).clickable(onClickLabel = t("$keys.Rename Feed", "feed" to feed.name), role = Role.Button) { isRenaming = true }.heightIn(min = 48.dp), Arrangement.Center) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(feed.name, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.field)
                    FtIcon("pen-to-square", null, Modifier.size(13.2.dp), Otx.colors.textSecondary)
                }
                Text(feed.url, color = Otx.colors.textSecondary, maxLines = 1, overflow = TextOverflow.MiddleEllipsis, style = Otx.type.caption)
                if (feed.lastItem != null) Text(feed.lastItem, color = Otx.colors.textSecondary, style = Otx.type.caption)
            }
        }
        if (feed.failed) FtIconButton("arrows-rotate", t("$keys.Retry Feed", "feed" to feed.name), { actions.run { tell("settings.retryFeed", UrlInput(feed.url)) } }, iconSize = 18.dp, enabled = !feed.reloading)
        if (showsBell) {
            FtIconButton(if (feed.notifies) "bell" else "bell-slash", t("$keys.Notify About New Items", "feed" to feed.name), { actions.run { tell("settings.setFeedNotifications", BellInput(feed.url, !feed.notifies)) } }, iconSize = 18.dp, selected = feed.notifies)
        }
        if (!Otx.window.isNarrow) FtIconButton("trash", t("$keys.Remove Feed", "feed" to feed.name), onRemove, iconSize = 18.dp)
        if (handle != null) Box(handle.size(36.dp, 48.dp), Alignment.Center) { FtIcon("grip", null, Modifier.size(21.6.dp), Otx.colors.textTertiary) }
    }
}

// --- Podcasts

@Serializable
private class SearchText(val query: String)

@Immutable
@Serializable
private data class Podcast(val feedUrl: String, val title: String, val author: String? = null, val artwork: String? = null, val followed: Boolean = false)

/** Finds the feeds of podcasts in Apple's directory, which is only asked for what the user searches. */
@Composable
internal fun PodcastsDialog(onClosed: () -> Unit) {
    val actions = LocalSettingsScope.current.actions
    val tasks = rememberCoroutineScope()
    var query by rememberSaveable { mutableStateOf("") }
    var results by remember { mutableStateOf<List<Podcast>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var search by remember { mutableStateOf<Job?>(null) }
    val following = remember { mutableStateListOf<String>() }
    val keys = "Subscriptions.RSS Feeds.Podcasts"
    fun run() {
        if (query.isBlank()) return
        search?.cancel()
        failed = false
        search = tasks.launch {
            try {
                results = Core.call<SearchText, List<Podcast>>("settings.searchPodcasts", SearchText(query.trim()))
            } catch (error: CoreException) {
                failed = true
            }
            search = null
        }
    }
    FtPromptDialog(t("$keys.Title"), onClosed, 632.dp, buttons = { close -> FtButton(t("Close"), close, icon = "xmark", variant = ButtonVariant.Outlined) }) {
        Column(Modifier.padding(horizontal = 12.dp), Arrangement.spacedBy(16.dp)) {
            Text(t("$keys.Description"), style = Otx.type.plain)
            FtTextField(
                query, { query = it }, t("$keys.Search"), placeholder = t("$keys.Search Placeholder"), icon = "podcast", onSubmit = ::run,
                action = FieldAction("magnifying-glass", t("$keys.Search"), query.isNotBlank(), ::run), keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                focusRequester = rememberFieldFocus(), modifier = Modifier.outlineBounds(),
            )
            if (search != null) FtLoader(LoaderSize.Inline, label = t("$keys.Searching"))
            else if (failed) FormMessage(t("$keys.Search Failed"), "circle-exclamation", isError = true)
            else if (results?.isEmpty() == true) FormMessage(t("$keys.No Results"))
        }
        val shown = results
        val list = rememberLazyListState()
        if (search != null || failed || shown.isNullOrEmpty()) {
            Box(Modifier.size(10.dp))
        } else {
            LazyColumn(Modifier.weight(1f, fill = false).ftScrollbar(list), list, PaddingValues(12.dp, 16.dp, 12.dp, 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                itemsIndexed(shown, { _, podcast -> podcast.feedUrl }, { _, _ -> "podcast" }) { index, podcast ->
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(48.dp).clip(Otx.shapes.small).background(Otx.colors.cardInset), Alignment.Center) {
                            FtIcon("podcast", null, Modifier.size(28.8.dp), Otx.colors.textTertiary)
                            AsyncImage(podcast.artwork, null, Modifier.size(48.dp))
                        }
                        Column(Modifier.weight(1f)) {
                            Text(podcast.title, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.plain)
                            if (!podcast.author.isNullOrEmpty()) Text(podcast.author, color = Otx.colors.textTertiary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plain.copy(fontSize = 13.6.sp, lineHeight = 17.4.sp))
                        }
                        FtButton(
                            t(if (podcast.followed) "Subscriptions.Platforms.Following" else "Subscriptions.Platforms.Follow"),
                            {
                                following += podcast.feedUrl
                                actions.run({ following -= podcast.feedUrl }) {
                                    if (Core.call<AddressInput, Boolean>("settings.followFeed", AddressInput(podcast.feedUrl))) {
                                        results = results?.toMutableList()?.apply { if (getOrNull(index)?.feedUrl == podcast.feedUrl) set(index, podcast.copy(followed = true)) }
                                    }
                                    following -= podcast.feedUrl
                                }
                            },
                            Modifier.semantics { contentDescription = t("$keys.Follow Podcast", "podcast" to podcast.title) }, if (podcast.followed) "check" else "plus",
                            enabled = !podcast.followed && podcast.feedUrl !in following,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun FormMessage(text: String, icon: String? = null, isError: Boolean = false) = Row(
    if (isError) Modifier.semantics { liveRegion = LiveRegionMode.Assertive } else Modifier, Arrangement.spacedBy(8.dp),
) {
    val color = if (isError) Otx.colors.errorText else Otx.colors.textTertiary
    if (icon != null) FtIcon(icon, null, Modifier.size(19.2.dp), color)
    Text(text, color = color, style = Otx.type.plain)
}

// --- RSSHub

@Serializable
private class HubInstance(val url: String, val label: String)

@Serializable
private data class ServicesInput(val instance: String, val query: String, val limit: Int)

@Serializable
private class HubServices(val instance: String, val total: Int, val services: List<HubService>)

@Immutable
@Serializable
private class HubService(val id: String, val label: String)

@Serializable
private data class RoutesInput(val instance: String, val service: String)

@Immutable
@Serializable
private class HubRoute(val path: String, val name: String, val parameters: List<HubParameter> = emptyList(), val requiresConfig: Boolean = false)

@Immutable
@Serializable
private class HubParameter(
    val name: String,
    val description: String? = null,
    val options: List<HubOption> = emptyList(),
    val default: String? = null,
    val optional: Boolean = false,
    val example: String? = null,
)

@Immutable
@Serializable
private class HubOption(val value: String, val label: String)

@Serializable
private data class HubAddressInput(val instance: String, val service: String, val route: String, val values: Map<String, String>)

@Serializable
private class HubAddress(val url: String? = null, val missing: List<String> = emptyList())

/** Builds the address of a feed that an RSSHub instance makes for a site without one. */
@Composable
internal fun RssHubDialog(onClosed: () -> Unit) {
    val actions = LocalSettingsScope.current.actions
    val keys = "Subscriptions.RSS Feeds.RSSHub"
    val instances = rememberCall<NoInput, List<HubInstance>>("settings.rssHubInstances", NoInput).value.orEmpty()
    var instance by rememberSaveable { mutableStateOf(Settings.get("rssHubInstance", "")) }
    var used by rememberSaveable { mutableStateOf(instance) }
    var services by remember { mutableStateOf<HubServices?>(null) }
    var failed by remember { mutableStateOf(false) }
    var isLoading by remember { mutableStateOf(false) }
    var search by remember { mutableStateOf("") }
    var service by remember { mutableStateOf<HubService?>(null) }
    var routes by remember { mutableStateOf<List<HubRoute>>(emptyList()) }
    var route by remember { mutableStateOf<HubRoute?>(null) }
    var values by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var isAdding by remember { mutableStateOf(false) }
    var picksInstance by remember { mutableStateOf(false) }
    val query by rememberSettled(search)
    // The first public instance serves until the user names one.
    LaunchedEffect(instances) { if (used.isBlank()) instances.firstOrNull()?.let { instance = it.url; used = it.url } }
    LaunchedEffect(used, query) {
        if (used.isBlank()) return@LaunchedEffect
        isLoading = services == null
        try {
            services = Core.call<ServicesInput, HubServices>("settings.rssHubServices", ServicesInput(used, query, 60))
            failed = false
        } catch (error: CoreException) {
            services = null
            failed = true
        }
        isLoading = false
    }
    LaunchedEffect(service) {
        val chosen = service
        routes = if (chosen == null) emptyList() else try {
            Core.call<RoutesInput, List<HubRoute>>("settings.rssHubRoutes", RoutesInput(services!!.instance, chosen.id))
        } catch (error: CoreException) {
            emptyList()
        }
        route = routes.firstOrNull()
    }
    LaunchedEffect(route) { values = route?.parameters.orEmpty().filter { it.options.isNotEmpty() }.associate { it.name to it.default.orEmpty() } }
    val address = route?.let { rememberCall<HubAddressInput, HubAddress>("settings.rssHubAddress", HubAddressInput(services?.instance.orEmpty(), service?.id.orEmpty(), it.path, values)).value }
    // The last one shows until the next is known, so that the dialog keeps its height while the user types.
    var shownAddress by remember(route) { mutableStateOf<String?>(null) }
    LaunchedEffect(address) { if (address != null) shownAddress = address.url }

    FormDialog(t("$keys.Title"), onClosed, 632.dp, spreadsButtons = true, bottom = 10.dp, buttons = { close ->
        FtButton(t("Subscriptions.RSS Feeds.Add Feed"), {
            val url = address?.url ?: return@FtButton
            isAdding = true
            actions.run({ isAdding = false }) {
                if (Core.call<AddressInput, Boolean>("settings.followFeed", AddressInput(url))) close()
                isAdding = false
            }
        }, icon = "plus", enabled = address?.url != null && !isAdding)
        FtButton(t("Close"), close, icon = "xmark", variant = ButtonVariant.Outlined)
    }) {
        Text(t("$keys.Description"), style = Otx.type.plain)
        CommitField(
            instance, t("$keys.Instance"), Modifier.outlineBounds(), KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri), "https://rsshub.example.com", "server",
            action = FieldAction("angle-down", t("Search Bar.Use Suggestion")) { picksInstance = true }.takeIf { instances.isNotEmpty() },
        ) {
            instance = it
            if (it != used) { used = it; services = null; service = null }
        }
        if (picksInstance) {
            FtOptionsSheet(t("$keys.Instance"), instances.map { SelectOption(it.url, it.label) }, used, { instance = it; used = it; services = null; service = null }, { picksInstance = false })
        }
        if (failed) FormMessage(t("$keys.Services Could Not Be Loaded"), "circle-exclamation", isError = true)
        val chosen = service
        if (chosen == null) {
            FtTextField(search, { search = it }, t("$keys.Service"), Modifier.outlineBounds(), placeholder = t(if (isLoading) "$keys.Loading Services" else "$keys.Search Services"), icon = "globe", enabled = services != null, clearable = true, focusRequester = rememberFieldFocus(services != null))
            if (isLoading) FtLinearProgress(null, Modifier.fillMaxWidth(), flat = true)
            // The rest is a matter of a more exact search.
            for (found in services?.services.orEmpty().take(8)) SheetRow(found.label) { service = found }
        } else {
            FtTextField(chosen.label, {}, t("$keys.Service"), Modifier.outlineBounds(), icon = "globe", readOnly = true, action = FieldAction("xmark", t("Search Bar.Clear Input")) { service = null })
            FtSelect(t("$keys.Feed Type"), routes.map { SelectOption(it.path, it.name) }, route?.path, { path -> route = routes.find { it.path == path } }, Modifier.outlineBounds(), icon = "list")
            if (route?.requiresConfig == true) FormMessage(t("$keys.Requires Configuration"), "triangle-exclamation")
            for (parameter in route?.parameters.orEmpty()) {
                val label = if (parameter.optional) t("$keys.Optional Parameter", "parameter" to parameter.name) else parameter.name
                val value = values[parameter.name].orEmpty()
                if (parameter.options.isNotEmpty()) {
                    val none = listOf(SelectOption("", t("$keys.Not Set"))).takeIf { parameter.optional || parameter.default.isNullOrEmpty() }.orEmpty()
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        FtSelect(label, none + parameter.options.map { SelectOption(it.value, it.label) }, value, { values = values + (parameter.name to it) }, Modifier.weight(1f).outlineBounds())
                        if (!parameter.description.isNullOrEmpty()) FtHelp(parameter.description, Modifier.padding(start = 8.dp))
                    }
                } else {
                    FtTextField(
                        value, { values = values + (parameter.name to it) }, label, Modifier.outlineBounds(), supportingText = parameter.description?.ifEmpty { null },
                        placeholder = parameter.example?.ifEmpty { null }?.let { t("Form Inputs.Example", "example" to it) } ?: parameter.name,
                    )
                }
            }
            shownAddress?.let { Text(it, color = Otx.colors.textTertiary, style = Otx.type.plain.copy(fontFamily = FontFamily.Monospace)) }
        }
    }
}
