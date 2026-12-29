package org.opentubex.app.platforms.media

import androidx.compose.foundation.gestures.ScrollableDefaults
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.filter
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.CoreTransport
import org.opentubex.app.core.t
import org.opentubex.app.design.FtCard
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ShimmerHost
import org.opentubex.app.design.SkeletonLine
import org.opentubex.app.design.cardBackground
import org.opentubex.app.items.EffectSheets
import org.opentubex.app.items.Effects
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.platforms.chat.TwitchChatPanel
import org.opentubex.app.player.BelowPlayer
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.playerSize
import org.opentubex.app.shell.pages.LocalPagePadding
import org.opentubex.app.shell.pages.PageState
import org.opentubex.app.watch.AmbientCards
import org.opentubex.app.watch.DescriptionCard
import org.opentubex.app.watch.FollowWatchPage
import org.opentubex.app.watch.GlowingCard
import org.opentubex.app.watch.InfoSkeleton
import org.opentubex.app.watch.PAGE_GUTTER
import org.opentubex.app.watch.PAGE_TOP
import org.opentubex.app.watch.PageSheet
import org.opentubex.app.watch.PanelPlace
import org.opentubex.app.watch.PhoneDescriptionCard
import org.opentubex.app.watch.PhonePlaylistCard
import org.opentubex.app.watch.PhoneQueueCard
import org.opentubex.app.watch.ResizableCard
import org.opentubex.app.watch.WatchPanel
import org.opentubex.app.watch.WatchPanelContent
import org.opentubex.app.watch.WatchUi
import org.opentubex.app.watch.cardMargin
import org.opentubex.app.watch.hasDescription

/** The sidebar needs this much beside the media, as in scss-partials/_watch-layout.scss. */
private val SIDEBAR_FROM = 1051.dp
private const val VIDEO_RATIO = 16f / 9f

/** Media of another site: its player, what yt-dlp knows about it, and panels such as the chat of a Twitch stream. */
@Composable
fun MediaPage(page: PageState) {
    var handle by remember { mutableStateOf(WatchSessions.handle(page.tabId)?.takeIf { it.route == page.route.fullPath }) }
    // A gesture draws this page next to the one on screen, whose video must not make way for that.
    if (page.isPresented) {
        LaunchedEffect(page.tabId, page.route) {
            try {
                WatchSessions.open(page.tabId, page.route, page.isIncognito).also {
                    // The page can leave the screen while it opens.
                    it.action("presented", buildJsonObject { put("presented", page.isPresented) })
                }
            } catch (error: CoreException) {
                Effects.report(error)
            }
            // Also after a failure, as a core that restarted opens the page again.
            handle = WatchSessions.handle(page.tabId)
        }
        DisposableEffect(page.tabId) {
            WatchSessions.setPresented(page.tabId, true)
            onDispose { WatchSessions.setPresented(page.tabId, false) }
        }
    }
    val sessionId = handle?.sessionId?.collectAsStateWithLifecycle()?.value
    val items = rememberItemActions(page.navigator)
    val ui = remember(sessionId, page, items) { sessionId?.let { MediaUi(it, items, page) } }
    val state = if (ui == null) null else rememberMediaSlice<MediaState>(ui, "media.page")
    val watch = remember(ui) { WatchUi(page.tabId).also { it.items = items } }
    if (ui != null) FollowWatchPage(watch, handle, videoId = null)
    val window = Otx.window
    watch.usesSheets = window.isPhone
    val isLight = !Otx.colors.isDark
    if (ui != null) {
        LaunchedEffect(ui, window.isPhone, window.isNarrow, window.width > window.height, isLight) {
            ui.call("watch.layout") {
                put("phone", window.isPhone)
                put("narrow", window.isNarrow)
                put("portrait", window.width <= window.height)
                put("lightTheme", isLight)
            }
        }
        DownloadRequests(ui, state)
    }
    val isLoading = state == null || state.loading != null
    LaunchedEffect(page, isLoading) { page.setLoading(isLoading) }

    AmbientCards(state?.ambient == true) { if (window.isPhone) PhoneLayout(page, state, ui, watch) else WideLayout(page, state, ui, watch) }
}

/** The core asks for the download sheet when an entry of the download menu needs it. */
@Composable
private fun DownloadRequests(ui: MediaUi, state: MediaState?) {
    val current by rememberUpdatedState(state)
    LaunchedEffect(ui) {
        CoreTransport.events
            .filter { it.name == "watch.customizeDownload" && (it.data as? JsonObject)?.get("sessionId")?.jsonPrimitive?.content == ui.sessionId }
            .collect { current?.downloadInput?.let { EffectSheets.show("download", it, ui.navigator) } }
    }
}

/** The player, or what takes its place while there is nothing to play. */
@Composable
private fun PlayerArea(page: PageState, state: MediaState?, modifier: Modifier = Modifier) = Box(Modifier.fillMaxWidth(), Alignment.Center) {
    // In a low window the page below stays in reach.
    val room = modifier.widthIn(max = Otx.window.height * 0.8f * VIDEO_RATIO).fillMaxWidth()
    val place = room.aspectRatio(VIDEO_RATIO)
    when {
        state == null || state.loading != null -> LoadingBox(state?.loading, place)
        state.upcoming != null -> UpcomingBox(state.upcoming, place)
        else -> MediaPlayer.content(page, WatchSessions.handle(page.tabId)?.let { room.playerSize(it) } ?: place)
    }
}

@Composable
private fun PhoneLayout(page: PageState, state: MediaState?, ui: MediaUi?, watch: WatchUi) = Column(Modifier.fillMaxSize()) {
    val showsPlayer = state?.error == null && state?.isAgeRestricted != true
    var playerBottom by remember { mutableFloatStateOf(0f) }
    if (showsPlayer) Box(Modifier.onGloballyPositioned { playerBottom = it.boundsInRoot().bottom }) { PlayerArea(page, state) }
    if (showsPlayer) WatchSessions.handle(page.tabId)?.let { BelowPlayer(it) }
    Box(Modifier.weight(1f).fillMaxWidth()) {
        if (state == null || ui == null || state.loading != null) DetailsSkeleton()
        else if (state.isAgeRestricted) AgeRestricted()
        else if (state.error != null) ErrorPage(state.error, ui)
        else LazyColumn(
            Modifier.fillMaxSize(), rememberLazyListState(),
            contentPadding = PaddingValues(top = 16.dp, bottom = LocalPagePadding.current.calculateBottomPadding() + 40.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            flingBehavior = ScrollableDefaults.flingBehavior(),
        ) { details(state, ui, watch, isWide = false) }
    }
    if (ui != null && state != null) PageSheet(watch, { if (showsPlayer) playerBottom else 0f }) { panel ->
        if (panel == WatchPanel.Chat) TwitchChatPanel(ui, state.chat, PanelPlace.Sheet, watch::closePanel)
        else WatchPanelContent(watch, panel, PanelPlace.Sheet, watch::closePanel)
    }
}

private fun LazyListScope.details(state: MediaState, ui: MediaUi, watch: WatchUi, isWide: Boolean) {
    item("details") { GlowingCard { DetailsCard(state, ui, watch) } }
    if (state.metadata.rows.isNotEmpty()) item("metadata") { GlowingCard { MetadataCard(state.metadata) } }
    val video = watch.video
    if (video?.hasDescription == true) item("description") {
        if (isWide) GlowingCard(onlyExpanded = true) { DescriptionCard(watch, video) } else PhoneDescriptionCard(video, { watch.open(WatchPanel.Description) })
    }
    if (isWide) return
    watch.state?.panels?.nextInQueue?.let { title -> item("queue") { PhoneQueueCard(title, { watch.open(WatchPanel.Queue) }) } }
    if (state.panels.playlist) item("playlist") { PhonePlaylistCard({ watch.open(WatchPanel.Playlist) }) }
}

/** The media with its details, and panels beside them, or below where the window is too narrow. */
@Composable
private fun WideLayout(page: PageState, state: MediaState?, ui: MediaUi?, watch: WatchUi) {
    val panels = state?.panels ?: MediaPanels()
    val hasPanels = panels.chatOpen || panels.transcriptOpen || panels.chaptersOpen || panels.queue || panels.playlist
    val isBeside = hasPanels && Otx.window.width >= SIDEBAR_FROM && !panels.theater
    val bottom = LocalPagePadding.current.calculateBottomPadding()
    Row(Modifier.fillMaxSize().padding(horizontal = PAGE_GUTTER + cardMargin()).padding(top = if (Otx.window.width > 680.dp) PAGE_TOP else PAGE_GUTTER), Arrangement.spacedBy(16.dp)) {
        LazyColumn(
            Modifier.weight(2f).fillMaxHeight(), contentPadding = PaddingValues(bottom = bottom + 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            if (state?.error != null && ui != null) item("error") { Box(Modifier.fillMaxWidth().cardBackground(Otx.shapes.large).heightIn(max = 480.dp)) { ErrorPage(state.error, ui) } }
            else if (state?.isAgeRestricted == true) item("ageRestricted") { AgeRestricted() }
            else {
                item("player") {
                    Column {
                        PlayerArea(page, state, Modifier.clip(Otx.shapes.small))
                        WatchSessions.handle(page.tabId)?.let { BelowPlayer(it) }
                    }
                }
                if (state == null || ui == null || state.loading != null) item("skeleton") { DetailsSkeleton() } else details(state, ui, watch, isWide = true)
            }
            if (!isBeside && state != null && ui != null) sidePanels(state, ui, watch)
        }
        if (isBeside && state != null && ui != null) LazyColumn(
            Modifier.weight(1f).widthIn(min = 380.dp).fillMaxHeight(), rememberSideScroll(panels, state.hasDetails), contentPadding = PaddingValues(bottom = bottom + 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) { sidePanels(state, ui, watch) }
    }
}

/** Panels open above the ones that are there. The list would keep its place at those, and leave the new one out of view. */
@Composable
private fun rememberSideScroll(panels: MediaPanels, hasDetails: Boolean): LazyListState {
    val scroll = rememberLazyListState()
    LaunchedEffect(panels.chaptersOpen, panels.transcriptOpen, panels.chatOpen, hasDetails) { scroll.requestScrollToItem(0) }
    return scroll
}

private val CHAT_SKELETON_HEIGHT = 500.dp
private const val CHAT_SKELETON_ROWS = 12

private fun LazyListScope.sidePanels(state: MediaState, ui: MediaUi, watch: WatchUi) {
    val panels = state.panels
    fun panel(panel: WatchPanel) = item(panel.id) {
        GlowingCard(onlyExpanded = panel == WatchPanel.Chapters) { ResizableCard(panel) { WatchPanelContent(watch, panel, PanelPlace.Card, { watch.toggle(panel) }, it) } }
    }
    if (panels.chaptersOpen) panel(WatchPanel.Chapters)
    if (panels.transcriptOpen) panel(WatchPanel.Transcript)
    if (panels.chatOpen && state.hasDetails) item("chat") {
        GlowingCard { FtCard(padding = PaddingValues(0.dp)) { TwitchChatPanel(ui, state.chat, PanelPlace.Card, { watch.toggle(WatchPanel.Chat) }) } }
    } else if (panels.chatOpen && state.loading != null) item("chat") { ChatSkeleton() }
    if (panels.queue) panel(WatchPanel.Queue)
    if (panels.playlist) panel(WatchPanel.Playlist)
}

/** Takes the place of the Twitch chat that opens with the media. */
@Composable
private fun ChatSkeleton() = FtCard(Modifier.height(CHAT_SKELETON_HEIGHT), padding = PaddingValues(0.dp)) {
    ShimmerHost {
        Column(Modifier.fillMaxSize().padding(16.dp), Arrangement.spacedBy(12.dp)) {
            SkeletonLine(Modifier.padding(vertical = 8.dp).fillMaxWidth(0.3f).height(18.dp))
            for (index in 0 until CHAT_SKELETON_ROWS) Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                SkeletonLine(Modifier.width(25.dp).height(25.dp).clip(CircleShape))
                SkeletonLine(Modifier.fillMaxWidth(if (index % 3 == 0) 0.9f else if (index % 3 == 1) 0.6f else 0.75f).height(14.dp))
            }
        }
    }
}

@Composable
private fun AgeRestricted() = FtStatusMessage(
    t("Age Restricted.This video is age restricted"), Modifier.padding(16.dp), "user-lock",
)

/** What the details of the media look like while they load. */
@Composable
private fun DetailsSkeleton() = InfoSkeleton(null, Modifier.padding(top = 16.dp))
