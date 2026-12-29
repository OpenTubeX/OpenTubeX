package org.opentubex.app.browse

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.encodeToJsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tone
import org.opentubex.app.items.Effects
import org.opentubex.app.items.EmptyMessage
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemGridScope
import org.opentubex.app.items.ItemKind
import org.opentubex.app.items.ItemPage
import org.opentubex.app.items.ItemScroll
import org.opentubex.app.items.LocalFadesOut
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.act
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.ChannelRefreshError
import org.opentubex.app.model.Effect
import org.opentubex.app.model.EmptyState
import org.opentubex.app.model.FeedInput
import org.opentubex.app.model.FeedSection
import org.opentubex.app.model.FeedsHeader
import org.opentubex.app.model.FollowedFeed
import org.opentubex.app.model.NewFeed
import org.opentubex.app.model.SubscriptionFeed
import org.opentubex.app.model.Tab
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.keys.panelArrows
import org.opentubex.app.shell.pages.PageState
import org.opentubex.app.shell.rememberCachedSlice
import org.opentubex.app.shell.search.SearchState

private const val LEAVE_MS = 200

@Serializable
private data class ShownTabs(val tab: String? = null, val newFeedTab: String? = null, val platformTab: String? = null)

@Serializable
private data class SelectedGroup(val kind: String, val id: String)

@Serializable
private data class RssFilter(val feed: String, val value: String)

/** The feeds of the channels that the user follows. */
@Composable
fun SubscriptionsPage(page: PageState) {
    // The tabs of the last run show until the core has started.
    val header = rememberCachedSlice("feeds.header", FeedsHeader()).takeIf { it.tabs.isNotEmpty() || it.hidden != null }
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val tabs = header?.tabs.orEmpty()
    val requested = page.route.query["tab"]
    val tab = listOf(picked, requested, header?.startTab).firstOrNull { id -> tabs.any { it.id == id } }
    FollowAddress(page, requested) { picked = null }
    LaunchedEffect(tab, page.isPresented) { if (tab != null && page.isPresented) act("feeds.showTab", ShownTabs(tab)) }

    val frame = Feed(page, header, tab, onTab = { picked = it })
    PageCard {
        when {
            tab == null -> {
                val scroll = rememberItemScroll()
                frame.Show(FeedStatus(), scroll) { start ->
                    ItemGrid(page = ItemPage.Subscriptions, scroll = scroll) {
                        start()
                        val hidden = header?.hidden
                        if (hidden == null) skeletons()
                        else item("hidden") { Text(hiddenTabsText(), Modifier.padding(vertical = 16.dp), Otx.colors.textTertiary, style = Otx.type.body) }
                    }
                }
            }
            tab == "new" -> NewFeedTab(frame)
            tab == "platforms" -> PlatformsTab(frame)
            tab == "feeds" -> RssTab(frame)
            else -> YouTubeTab(frame, feedOf(tab))
        }
    }
}

@Composable
private fun hiddenTabsText() = t(
    "Subscriptions.All Subscription Tabs Hidden",
    "subsection" to t("Settings.Distraction Free Settings.Sections.Subscriptions Page"),
    "settingsSection" to t("Settings.Distraction Free Settings.Distraction Free Settings"),
)

/** Links can name a tab, a group or an RSS feed to show. The last two apply once. */
@Composable
private fun FollowAddress(page: PageState, requestedTab: String?, onTab: () -> Unit) {
    val query = page.route.query
    val group = query["group"]
    val rssFeed = query["rssFeed"]
    var followed by rememberSaveable { mutableStateOf(requestedTab) }
    LaunchedEffect(requestedTab) {
        if (requestedTab != null && requestedTab != followed) onTab()
        followed = requestedTab
    }
    LaunchedEffect(group, rssFeed) {
        if (group == null && rssFeed == null) return@LaunchedEffect
        if (group != null) act("groups.select", SelectedGroup("subscription", group))
        if (rssFeed != null) act("feeds.setFilter", RssFilter("feeds", rssFeed))
        page.navigator.replace(page.route.with("group", null).with("rssFeed", null))
    }
}

/** What the tabs of the page have in common: the header above their list, and refreshing by pulling down. */
private class Feed(val page: PageState, val header: FeedsHeader?, val tab: String?, val onTab: (String) -> Unit) {
    @Composable
    fun Show(status: FeedStatus, scroll: ItemScroll, onMarkSeen: () -> Unit = {}, content: @Composable (start: ItemGridScope.() -> Unit) -> Unit) {
        val isPinned by rememberSetting("pinSubscriptionsHeader", true)
        if (tab != null) RefreshesFeed(page, feedOf(tab), status.canRefresh && !status.canCancel)
        Box(Modifier.panelArrows(header?.tabs.orEmpty().map(Tab::id), tab, onTab)) {
            HeaderPage(scroll, { anchor -> SubscriptionsHeader(header, tab, status, anchor, onTab, onMarkSeen) }, isPinned = isPinned, hasLine = status.section == null, content = content)
        }
    }
}

/** Pulling the page down refreshes the shown feed. */
@Composable
private fun RefreshesFeed(page: PageState, feed: String, isPossible: Boolean) = DisposableEffect(page, feed, isPossible) {
    val refresh: suspend () -> Unit = { if (isPossible) callCore("feeds.refresh", FeedInput(feed)) }
    page.onRefresh = refresh
    onDispose { if (page.onRefresh === refresh) page.onRefresh = null }
}

/** Calls the core and waits for it. A failure shows as a toast. */
internal suspend inline fun <reified Input> callCore(method: String, input: Input) {
    try {
        Core.callRaw(method, Core.json.encodeToJsonElement(input))
    } catch (error: CoreException) {
        Effects.report(error)
    }
}

/** @param isTabbed below the feed's own tabs, whose space to the first thing repeats below it, as no line ends that header */
private fun ItemGridScope.problems(errors: List<ChannelRefreshError>, isRefreshing: Boolean, isTabbed: Boolean = false) {
    if (errors.isNotEmpty()) item("channel-errors") { ChannelErrors(errors, isRefreshing, Modifier.padding(top = 2.dp, bottom = if (isTabbed) 10.dp else 0.dp)) }
}

@Composable
private fun YouTubeTab(frame: Feed, feed: String) {
    val state = rememberPageSlice<FeedInput, SubscriptionFeed>("feeds.youTube", FeedInput(feed))
    val list = rememberItemList(state?.list)
    val status = FeedStatus(
        state?.refreshing == true, state?.canRefresh == true, state?.canCancel == true, state?.hasSources == true,
        state?.lastRefresh, state?.neverRefreshed, state?.nextRefresh, state?.refreshInterval, state?.canMarkSeen == true,
    )
    val kind = when (feed) {
        "shorts" -> ItemKind.Shorts
        "posts" -> ItemKind.Posts
        else -> ItemKind.Videos
    }
    // The app starts with the first screens of each feed, and loads the rest for those who scroll on.
    val needsAll = state?.partial == true && list != null && !list.isEmpty && list.endIsNear
    LaunchedEffect(needsAll) { if (needsAll) act("feeds.loadFullCache", NoInput()) }
    val scroll = rememberItemScroll(feed)
    frame.Show(status, scroll, { act("feeds.markAllSeen", SeenInput(frame.tab.orEmpty(), shownOnly = true)) }) { start ->
        ItemGrid(page = ItemPage.Subscriptions, scroll = scroll) {
            start()
            problems(state?.errors.orEmpty(), status.isRefreshing)
            list(
                list,
                isLoading = state == null || state.loading,
                error = state?.cacheError,
                onRetry = { act("feeds.retryCache", NoInput()) },
                kind = kind,
                moreLabel = t(if (feed == "posts") "Subscriptions.Load More Posts" else "Subscriptions.Load More Videos"),
            ) {
                val unavailable = state?.unavailable
                if (unavailable != null) EmptyMessage(EmptyState("rss", unavailable)) else state?.empty?.let { FeedEmpty(it) }
            }
        }
    }
}

@Composable
private fun NewFeedTab(frame: Feed) {
    val state = rememberPageSlice<NoInput, NewFeed>("feeds.new", NoInput())
    val feed = frame.header?.newFeed
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val ids = feed?.tabs.orEmpty().map(Tab::id)
    val section = if (feed?.view == "combined") null else listOf(picked, frame.header?.startNewFeedTab).firstOrNull { it in ids }
    val sections = state?.sections.orEmpty().filter { if (section == null) it.id in ids else it.id == section }.sortedBy { ids.indexOf(it.id) }
    val scope = rememberCoroutineScope()
    val scroll = rememberItemScroll("new/${section.orEmpty()}")
    val shown = remember(section) { Animatable(1f) }
    val hasSources = (if (section == null) state?.hasSources else sections.firstOrNull()?.hasSources) == true
    val status = FeedStatus(
        isRefreshing = feed?.tabs.orEmpty().any { it.refreshing && (section == null || it.id == section) },
        canRefresh = hasSources,
        canCancel = state?.refreshing == true,
        hasSources = hasSources,
        canMarkSeen = sections.any(FeedSection::hasNew),
        section = section,
        sections = if (section == null) emptyList() else feed?.tabs.orEmpty().map { tab -> tab.copy(hasNew = state?.sections?.any { it.id == tab.id && it.hasNew } == true) },
        onSection = {
            picked = it
            act("feeds.showTab", ShownTabs(newFeedTab = it))
        },
    )
    val markSeen: () -> Unit = {
        scope.launch {
            // The feed leaves as a whole, before the marks empty it.
            scroll.scrollToTop()
            shown.animateTo(0f, tween(LEAVE_MS))
            callCore("feeds.markAllSeen", SeenInput("new", section, shownOnly = true))
            shown.snapTo(1f)
        }
    }
    frame.Show(status, scroll, markSeen) { start ->
        Box(
            Modifier.graphicsLayer {
                alpha = shown.value
                translationY = -10.dp.toPx() * (1f - shown.value)
            },
        ) {
            CompositionLocalProvider(LocalFadesOut provides true) {
                SectionedList(sections, scroll, start, isTabbed = section != null, isLoading = state == null, state?.empty, state?.cacheError, state?.errors.orEmpty(), state?.refreshing == true)
            }
        }
    }
}

@Composable
private fun PlatformsTab(frame: Feed) {
    val state = rememberPageSlice<NoInput, FollowedFeed>("feeds.platforms", NoInput())
    val feed = frame.header?.platforms
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val ids = feed?.tabs.orEmpty().map(Tab::id)
    val section = if (feed?.view == "combined") null else listOf(picked, frame.header?.startPlatformTab).firstOrNull { it in ids }
    val sections = state?.sections.orEmpty().filter { it.visible && (section == null || it.id == section) }
    val dots by rememberSetting("showNewSubscriptionFeedIndicators", false)
    val status = FeedStatus(
        state?.refreshing == true, state?.canRefresh == true, state?.canCancel == true, state?.hasSources == true,
        state?.lastRefresh, state?.neverRefreshed, state?.nextRefresh, state?.refreshInterval,
        canMarkSeen = dots && sections.any(FeedSection::hasNew),
        section = section,
        sections = if (section == null) emptyList() else feed?.tabs.orEmpty().map { tab -> tab.copy(hasNew = state?.sections?.any { it.id == tab.id && it.hasNew } == true) },
        onSection = {
            picked = it
            act("feeds.showTab", ShownTabs(platformTab = it))
        },
    )
    val scroll = rememberItemScroll("platforms/${section.orEmpty()}")
    frame.Show(status, scroll, { act("feeds.markAllSeen", SeenInput("platforms", section, shownOnly = true)) }) { start ->
        SectionedList(sections, scroll, start, isTabbed = section != null, isLoading = state == null || state.loading, state?.empty, banner = state?.error, bannerFeed = "platforms")
    }
}

@Composable
private fun RssTab(frame: Feed) {
    val state = rememberPageSlice<NoInput, FollowedFeed>("feeds.rss", NoInput())
    val list = rememberItemList(state?.list)
    val dots by rememberSetting("showNewSubscriptionFeedIndicators", false)
    val status = FeedStatus(
        state?.refreshing == true, state?.canRefresh == true, state?.canCancel == true, state?.hasSources == true,
        state?.lastRefresh, state?.neverRefreshed, state?.nextRefresh, state?.refreshInterval,
        canMarkSeen = dots && state?.hasNew == true,
    )
    val scroll = rememberItemScroll("feeds")
    frame.Show(status, scroll, { act("feeds.markAllSeen", SeenInput("feeds", shownOnly = true)) }) { start ->
        ItemGrid(page = ItemPage.Subscriptions, scroll = scroll) {
            start()
            followedErrors(state?.error, "feeds")
            list(list, isLoading = state == null || state.loading, moreLabel = t("Subscriptions.Load More Videos")) { state?.empty?.let { FeedEmpty(it) } }
        }
    }
}

private fun ItemGridScope.followedErrors(message: String?, feed: String, isTabbed: Boolean = false) {
    if (message != null) item("feed-errors") { ErrorBanner(message, Modifier.padding(top = 2.dp, bottom = if (isTabbed) 10.dp else 0.dp)) { act("feeds.dismissErrors", FeedInput(feed)) } }
}

/** The kinds of a mixed feed below each other. Their names only show to tell several apart. */
@Composable
private fun SectionedList(
    sections: List<FeedSection>,
    scroll: ItemScroll,
    start: ItemGridScope.() -> Unit,
    isTabbed: Boolean,
    isLoading: Boolean,
    empty: EmptyState?,
    cacheError: String? = null,
    errors: List<ChannelRefreshError> = emptyList(),
    isRefreshing: Boolean = false,
    banner: String? = null,
    bannerFeed: String = "",
) {
    val shown = sections.filter { (it.list?.count ?: 0) > 0 }.map { it to rememberItemList(it.list) }
    ItemGrid(page = ItemPage.Subscriptions, scroll = scroll) {
        start()
        problems(errors, isRefreshing, isTabbed)
        followedErrors(banner, bannerFeed, isTabbed)
        for ((section, list) in shown) if (list != null) {
            if (sections.size > 1) item("heading:${section.id}", "heading") { SectionHeading(section.title) }
            cards(list)
            more(list, t(if (section.id == "posts") "Subscriptions.Load More Posts" else "Subscriptions.Load More Videos"))
        }
        if (shown.isEmpty()) list(null, isLoading || sections.any(FeedSection::loading), cacheError, { act("feeds.retryCache", NoInput()) }) { empty?.let { FeedEmpty(it) } }
    }
}

@Composable
private fun SectionHeading(title: String) =
    Text(title, Modifier.padding(top = 8.dp, bottom = 18.dp).semantics { heading() }, style = Otx.type.sectionTitle.copy(fontSize = 18.7.sp, lineHeight = 25.sp, fontWeight = FontWeight.Bold))

@Composable
private fun FeedEmpty(state: EmptyState) {
    val hidesSearch by rememberSetting("hideSearchBar", false)
    EmptyMessage(state) { action ->
        when (action) {
            "import" -> {
                FtButton(t("Settings.Data Settings.Import Subscriptions"), { Effects.run(Effect.Settings("data")) }, icon = "import", tone = Tone.Primary)
                if (!hidesSearch) FtButton(t("Subscriptions.Find Channels"), { SearchState.open() }, icon = "magnifying-glass")
            }
            "manage" -> FtButton(t("Settings.Subscription Settings.Manage RSS Feeds"), ::openRssManager, icon = "pen-to-square", variant = ButtonVariant.Filled, tone = Tone.Primary)
        }
    }
}
