package org.opentubex.app.watch

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.rememberScrollableState
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.currentCompositionLocalContext
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.CoreTransport
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.Otx
import org.opentubex.app.items.EffectSheets
import org.opentubex.app.items.ItemList
import org.opentubex.app.items.pageScrollbar
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.videoMorphTarget
import org.opentubex.app.player.BelowPlayer
import org.opentubex.app.player.PlayerGlow
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.controls.NavigationKeys.takesNavigationKeys
import org.opentubex.app.player.maxPlayerHeight
import org.opentubex.app.player.rememberPlayerAspect
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.PageSheetSlot
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.pages.LocalPage
import org.opentubex.app.shell.pages.LocalPagePadding
import org.opentubex.app.shell.pages.PageState
import org.opentubex.app.shell.pages.ShowsBarsAtTop
import org.opentubex.app.shell.tabs.TabStore

/** Between the edges of the window and the page, unless that fills them. */
internal val PAGE_GUTTER = 10.dp

/** From the header to the player, where the page does not start right below it. */
internal val PAGE_TOP = 36.dp

/**
 * The page of a video: the player, and all that is about the video. The core
 * runs the page, see src/nativeCore/watch, and this draws it.
 */
@Composable
fun WatchPage(page: PageState) {
    val videoId = page.route.segments.getOrNull(1).orEmpty()
    val ui = viewModel(key = "watch") { WatchUi(page.tabId).also { ui -> WatchSessions.handle(page.tabId)?.let { ui.resume(it, videoId) } } }
    ui.tabId = page.tabId
    ui.items = rememberItemActions(page.navigator)
    var handle by remember { mutableStateOf(WatchSessions.handle(page.tabId)) }

    // A swipe back draws the page before this one, whose video must not load for that.
    if (page.isPresented) {
        DisposableEffect(page.tabId) {
            WatchSessions.setPresented(page.tabId, true)
            handle = WatchSessions.handle(page.tabId)
            // The next video of the tab takes over without a pause.
            onDispose { if (!isWatching(page.tabId)) WatchSessions.setPresented(page.tabId, false) }
        }
        LaunchedEffect(page.tabId, page.route) {
            // A core that restarted knows no pages, so this one opens again.
            Core.state.collectLatest { state ->
                if (state !is Core.State.Ready) return@collectLatest
                open(page, ui)
                handle = WatchSessions.handle(page.tabId)
            }
        }
        RunSession(ui, handle, page, videoId)
        LaunchedEffect(ui, handle) { handle?.let { ui.remember(it) } }
        // While a video loads or cannot play, Back leaves like it does from the player.
        BackHandler(LocalShellLayout.current.isTv && handle != null && !PlayerSlot.isFullscreen) { handle?.let(WatchSessions::leave) }
    }

    val state = ui.state
    Box(Modifier.fillMaxSize().reportsActivity(ui).takesNavigationKeys(forPage = true)) {
        when {
            state?.hiddenAsAgeRestricted == true -> Box(Modifier.fillMaxSize().padding(24.dp), Alignment.Center) {
                FtStatusMessage(t("Age Restricted.This video is age restricted"), icon = "user-lock")
            }
            (state?.shorts != null || state == null && opensAsShort(page)) && !LocalShellLayout.current.isTv -> ShortsPage(ui, handle, isPreview = !page.isPresented)
            else -> AmbientCards(state?.ambient == true) { VideoPage(ui, handle, isPreview = !page.isPresented) }
        }
    }
}

/** The link says that it is a Short, before the page has told. */
private fun opensAsShort(page: PageState) = page.route.query["short"] == "true" && Settings.get("useCustomShortsPlayer", true)

private fun isWatching(tabId: String): Boolean = TabStore.active?.let { it.id == tabId && it.route.path.startsWith("/watch/") } == true

private suspend fun open(page: PageState, ui: WatchUi) {
    try {
        WatchSessions.open(page.tabId, page.route, page.isIncognito)
        // The tab only has a session to tell since now.
        if (page.isPresented) WatchSessions.setPresented(page.tabId, true)
        ui.openError = null
    } catch (error: CoreException) {
        if (!error.isRestart) ui.openError = error.message
    }
}

/** What a page on screen does with its session: follows it, tells it about the window, and does what it asks for. */
@Composable
private fun RunSession(ui: WatchUi, handle: WatchHandle?, page: PageState, videoId: String) {
    FollowWatchPage(ui, handle, videoId)
    WatchSlice<UpNext?>(ui, "watch.upNext") { ui.upNext = it }
    val session = ui.sessionId ?: return
    val window = Otx.window
    val isLight = !Otx.colors.isDark
    ui.usesSheets = window.isPhone
    val layoutMode by rememberSetting("capacitorLayoutMode", "auto")
    // Where the video can also span all columns, see src/renderer/helpers/watchLayout.js.
    val isWide = ui.columns > 0 && layoutMode != "phone" && !LocalShellLayout.current.isTv
    val layout = LayoutInput(session, phone = window.isPhone, portrait = window.height >= window.width, narrow = window.width <= 600.dp, wide = isWide, columns = ui.columns, lightTheme = isLight)
    LaunchedEffect(layout) { Core.launch("watch.layout", layout) }
    val isLoading = ui.state?.let { it.loading && it.error == null } ?: true
    LaunchedEffect(isLoading) { page.setLoading(isLoading) }
    val state = ui.state
    val showsNotice = ui.openError != null || (state != null && (state.error != null || state.hiddenAsAgeRestricted || state.upcoming?.hasTrailer == false))
    val isTv = LocalShellLayout.current.isTv
    DisposableEffect(showsNotice) {
        PlayerStage.showsNotice = showsNotice
        // A television shows the next video in fullscreen again, as it knows nothing else.
        if (showsNotice && !isTv) PlayerStage.fullscreen.exit()
        onDispose { PlayerStage.showsNotice = false }
    }
    LaunchedEffect(session) {
        CoreTransport.events.filter { it.name == "watch.customizeDownload" }.collect { event ->
            val data = event.data as? JsonObject ?: return@collect
            if ((data["sessionId"] as? JsonPrimitive)?.contentOrNull == session) EffectSheets.show("download", data, ui.navigator)
        }
    }
}

/** Autoplay stops when nobody has touched the app for hours, so the core hears about touches and keys. */
private fun Modifier.reportsActivity(ui: WatchUi): Modifier = onPreviewKeyEvent { ui.reportActivity(); false }.pointerInput(ui) {
    awaitPointerEventScope {
        while (true) if (awaitPointerEvent(PointerEventPass.Initial).type == PointerEventType.Press) ui.reportActivity()
    }
}

@Composable
private fun VideoPage(ui: WatchUi, handle: WatchHandle?, isPreview: Boolean) = BoxWithConstraints(Modifier.fillMaxSize()) {
    val window = Otx.window
    val state = ui.state
    val video = ui.video
    val usesSheets = window.isPhone
    val columns = if (usesSheets) 0 else fittingColumns(maxWidth)
    SideEffect { ui.columns = columns }
    if (state != null) SideEffect { lastPlaces = state.places.copy(shown = lastPlaces.shown) }
    val places = state?.places ?: lastPlaces
    val layout = places.layoutFor(columns)
    val hasStart = columns > 0 && places.hasShown(layout.start)
    val hasEnd = columns > 0 && places.hasShown(layout.end)
    val hasSidebar = hasStart || hasEnd
    val isTheater = hasSidebar && state?.theater?.enabled == true && state.theater.possible
    val fillsWidth = window.width <= 680.dp && window.width.value / window.height.value <= 178f / 125
    val gutter = if (fillsWidth) 0.dp else PAGE_GUTTER
    val cardMargin = if (usesSheets) 0.dp else cardMargin()
    val top = if (fillsWidth) 0.dp else if (window.width > 680.dp) PAGE_TOP else PAGE_GUTTER
    // An error or a start time takes the place of the video, in the usual shape.
    val aspect = if (handle == null || isPreview && PlayerSlot.pageAhead == null || state?.error != null || state?.upcoming != null) 16f / 9 else rememberPlayerAspect(handle)
    val maxPlayerHeight = maxPlayerHeight()
    val playerHeight = minOf((maxWidth - (gutter + cardMargin) * 2) / aspect, maxPlayerHeight)
    val keepsVisible by rememberSetting("keepPlayerVisibleOnScroll", true)
    // The page of a video that cannot play yet or at all has nothing to keep in view.
    val hasPlayer = state?.error == null && state?.upcoming?.hasTrailer != false
    val isPinned = keepsVisible && hasPlayer && !hasSidebar && playerHeight >= 135.dp && playerHeight <= window.height / 2
    val shape = PageShape(hasStart, hasEnd, isTheater, isPinned, gutter, cardMargin, top, aspect, maxPlayerHeight)

    val scope = rememberCoroutineScope()
    val scroll = rememberSaveable(saver = PlayerScroll.Saver) { PlayerScroll() }
    val list = rememberLazyListState()
    var playerBottom by remember { mutableFloatStateOf(0f) }
    ui.showPlayer = {
        scope.launch { list.animateScrollToItem(0) }
        scope.launch { scroll.show() }
    }

    val padding = LocalPagePadding.current
    val upNext = rememberItemList(ui.upNext?.list)
    val commentsBelow = !usesSheets && "comments" in layout.below
    val showsCommentsInline = commentsBelow && state?.panels?.comments == true
    if (upNext != null) {
        val column = listOf(layout.start, layout.below, layout.end).firstOrNull { "recommendations" in it }.orEmpty().filter { it != "comments" || state?.panels?.comments == true }
        // It would move the panels after it out of reach if it grew by itself.
        val isLast = if (columns == 0) !showsCommentsInline else column.lastOrNull() == "recommendations"
        val isDocked = ui.isUpNextDocked
        SideEffect { upNext.loadsAtEnd = isLast || isDocked }
    }
    val session = ui.sessionId
    val comments = if (showsCommentsInline && session != null) rememberComments(session) else null
    // The card has margins of its own around its padding.
    val isNarrow = rememberIsNarrow(list, 26.dp)
    val gap = if (usesSheets) 12.dp else 16.dp
    val inset = if (usesSheets) 16.dp else 0.dp
    val card = Modifier.padding(horizontal = inset)
    // Phones give it their whole width.
    val upNextInset = if (fillsWidth) 0.dp else if (usesSheets) 10.dp else inset
    val start = if (usesSheets) 0.dp else gutter + cardMargin
    // In theater mode, they start level with the cards below the video.
    val sideTop = if (isTheater) 16.dp else top
    val upNextColumns = upNextColumns(maxWidth - shape.sideWidth(maxWidth) * (if (hasStart && hasEnd) 2 else 1) - gutter - cardMargin * 2)

    WatchLayout(
        shape, scroll,
        player = {
            Box(Modifier.fillMaxSize().then(if (isPreview) Modifier else Modifier.videoMorphTarget())) {
                if (handle != null) PlayerArea(
                    ui, handle,
                    Modifier.fillMaxSize().clip(if (fillsWidth) RectangleShape else Otx.shapes.medium).onGloballyPositioned { playerBottom = it.boundsInRoot().bottom },
                    isPreview, glows = false,
                )
            }
        },
        glow = { if (handle != null && !isPreview) PlayerGlow(handle) },
        main = {
            ShowsBarsAtTop(list)
            Column(Modifier.fillMaxSize()) {
                // Below a player that stays in view, the page also keeps its distance.
                if (isPinned) {
                    if (handle != null) BelowPlayer(handle, Modifier.padding(horizontal = start))
                    Spacer(Modifier.height(16.dp))
                }
                LazyColumn(Modifier.weight(1f).fillMaxWidth().pageScrollbar(list), list, contentPadding = PaddingValues(start = if (hasStart) cardMargin else start, end = if (hasEnd) cardMargin else start, bottom = padding.calculateBottomPadding())) {
                    item("belowPlayer") {
                        Column {
                            if (!isPinned && handle != null) BelowPlayer(handle)
                            // The list keeps its place by its first visible entry, so this one is never empty.
                            Spacer(Modifier.height(if (isPinned) 1.dp else 17.dp))
                        }
                    }
                    infoItems(ui, video, state, usesSheets, card, gap)
                    if (!usesSheets) panelItems(ui, layout.below - "comments", card, gap) { upNext(ui, ui.upNext, upNext, inset, upNextColumns) }
                    // Without room beside the video, the panels that stand there come next.
                    if (columns == 0) {
                        if (!usesSheets) panelItems(ui, layout.end, Modifier.padding(horizontal = 8.dp), gap) {}
                        upNext(ui, ui.upNext, upNext, upNextInset)
                    }
                    if (comments != null) inlineComments(comments, ui, isNarrow, inset)
                    else if (commentsBelow && (state == null || state.loading)) item("comments:skeleton") { CommentsPart(isFirst = true, isLast = true, inset) { CommentsSkeleton(Modifier.padding(16.dp)) } }
                }
            }
            if (upNext != null && (columns == 0 || "recommendations" in layout.below)) FollowUpNext(upNext, list, if (columns == 0) 1 else upNextColumns)
            // Below them is only the end of their card.
            if (comments != null) ShowHighlighted(comments, list, after = 1)
        },
        start = { SideColumn(ui, layout.start, upNext, gap, PaddingValues(start, sideTop, cardMargin, padding.calculateBottomPadding())) },
        end = { SideColumn(ui, layout.end, upNext, gap, PaddingValues(cardMargin, sideTop, start, padding.calculateBottomPadding())) },
        // Dragging beside the video or over it moves the page too.
        modifier = Modifier.fillMaxSize().scrollable(rememberScrollableState { delta -> scroll.scrollPage(delta, list) }, Orientation.Vertical),
    )
    if (usesSheets && !isPreview) PageSheet(ui, { if (hasPlayer) playerBottom else 0f })
}

/** The panels at one side of the video, which scroll by themselves. */
@Composable
private fun SideColumn(ui: WatchUi, ids: List<String>, upNext: ItemList?, gap: Dp, padding: PaddingValues) {
    val scroll = rememberLazyListState()
    LazyColumn(Modifier.fillMaxSize().pageScrollbar(scroll), scroll, contentPadding = padding) {
        panelItems(ui, ids, Modifier, gap) { upNext(ui, ui.upNext, upNext, 0.dp) }
    }
    if (upNext != null && "recommendations" in ids) FollowUpNext(upNext, scroll)
}

/**
 * The panels of [ids] as entries of a column of the page.
 *
 * @param inset beside them
 * @param upNext puts Up Next in its place, whose videos are entries of their own
 */
private fun LazyListScope.panelItems(ui: WatchUi, ids: List<String>, inset: Modifier, gap: Dp, upNext: LazyListScope.() -> Unit) {
    val card = inset.padding(bottom = gap)
    val video = ui.video?.takeUnless { it.loading || ui.state?.isPrivate != false }
    val rest = ids.toMutableList()
    while (rest.isNotEmpty()) {
        // Those that open and close share an entry, so that the list keeps its place while they do.
        val group = rest.takeWhile { it in SIDE_PANELS }
        if (group.isNotEmpty()) item("panels:${group.first()}") { SidePanels(ui, group, ui.state?.panels ?: Panels(), card) }
        rest.subList(0, group.size).clear()
        when (rest.removeFirstOrNull()) {
            "description" -> if (video?.hasDescription == true) item("description") { GlowingCard(onlyExpanded = true) { DescriptionCard(ui, video, card) } }
            "summary" -> video?.summary?.let { summary -> item("summary") { SummaryCard(video.videoId, summary, card) } }
            "recommendations" -> upNext()
        }
    }
}

/** Where the panels went on the last page, for one that has not told yet. */
private var lastPlaces = PanelPlaces()

/** Up Next is somewhere below the cards of the page, whose number changes. */
@Composable
private fun FollowUpNext(list: ItemList, state: LazyListState, columns: Int = 1) {
    var before by remember(list) { mutableStateOf<Int?>(null) }
    LaunchedEffect(list, state, columns) {
        var last: Pair<Any, Int>? = null
        snapshotFlow {
            val shown = state.layoutInfo.visibleItemsInfo
            shown.firstOrNull { it.contentType == "upNextHeader" }?.index to shown.firstOrNull { it.contentType == "video" }?.let { it.key to it.index }
        }.collect { (header, row) ->
            if (header != null) before = header + 1
            // The list stays at its first entry, so another place of that one means that something above it changed.
            else if (row != null && (before == null || row.first == last?.first && row.second != last?.second)) upNextRow(list, row.first, columns)?.let { before = row.second - it }
            last = row
        }
    }
    before?.let { FollowRows(list, state, it, columns) }
}

/** The cards about the video itself, from its title on. On tablets, its description and summary are panels. */
private fun LazyListScope.infoItems(ui: WatchUi, video: Video?, state: WatchState?, usesSheets: Boolean, card: Modifier, gap: Dp) {
    val notice = card.padding(bottom = gap)
    state?.paidTrailer?.let { message -> item("paidTrailer") { PaidTrailerNotice(message, notice) } }
    state?.upcoming?.takeIf { it.hasTrailer }?.let { upcoming -> item("upcoming") { UpcomingNotice(ui, upcoming, notice) } }
    if (video == null || video.loading || state == null) {
        if (ui.openError == null) item("info") { Column(if (usesSheets) Modifier.padding(bottom = 16.dp) else notice) { GlowingCard { InfoSkeleton(video?.title?.ifEmpty { null } ?: ui.linkTitle) } } }
        return
    }
    if (state.isPrivate) return
    item("info") {
        val isNarrow = usesSheets && Otx.window.width <= 600.dp
        GlowingCard { InfoCard(ui, video, state, isPhone = isNarrow, hidesStats = usesSheets && video.description != null, if (isNarrow) Modifier.padding(bottom = 16.dp) else notice) }
    }
    if (usesSheets && (video.hasDescription || (video.description != null && video.compactStats?.isEmpty == false))) item("description") {
        PhoneDescriptionCard(video, { ui.open(WatchPanel.Description) }, notice)
    }
    if (video.infoPanels.isNotEmpty()) item("infoPanels") { GlowingCard(onlyExpanded = true) { InfoPanelsCard(video.infoPanels, ui.navigator::openLink, notice) } }
    if (usesSheets) {
        val panels = state.panels
        panels.nextInQueue?.let { title -> item("queue") { PhoneQueueCard(title, { ui.open(WatchPanel.Queue) }, notice) } }
        if (panels.playlist) item("playlist") { PhonePlaylistCard({ ui.open(WatchPanel.Playlist) }, notice) }
        if (panels.comments) item("comments") {
            PhoneCommentsCard(state.commentPreviews, state.commentPreviewsPending || !state.secondaryReady, state.playing, { ui.open(WatchPanel.Comments) }, notice)
        }
        video.summary?.let { summary -> item("summary") { SummaryCard(video.videoId, summary, notice) } }
    }
}

/** The comments below the video as rows of the page, in one card. */
private fun LazyListScope.inlineComments(comments: CommentsUi, ui: WatchUi, isNarrow: Boolean, inset: Dp) =
    commentsCard(comments, ui.navigator, ui::seek, isNarrow, inset = 6.dp) { isFirst, isLast, content -> CommentsPart(isFirst, isLast, inset, content) }

@Composable
private fun CommentsPart(isFirst: Boolean, isLast: Boolean, inset: Dp, content: @Composable () -> Unit) =
    CardPart(isFirst, isLast, inset, onlyExpanded = true, margin = PaddingValues(bottom = 16.dp), padding = PaddingValues(start = 10.dp, end = 10.dp, bottom = 10.dp), content = content)

/** The sheet with the panel that is open, over the bars of the shell. It waits while the video fills the window. */
@Composable
internal fun PageSheet(
    ui: WatchUi, playerBottom: () -> Float, minTopShare: Float = 0f,
    panels: @Composable (WatchPanel) -> Unit = { panel -> WatchPanelContent(ui, panel, PanelPlace.Sheet, ui::closePanel) },
) {
    val locals by rememberUpdatedState(currentCompositionLocalContext)
    val bottom by rememberUpdatedState(playerBottom)
    val share by rememberUpdatedState(minTopShare)
    val content by rememberUpdatedState(panels)
    val sheet: @Composable BoxScope.() -> Unit = remember(ui) {
        {
            CompositionLocalProvider(locals) {
                // Out here, so that the sheet comes back from fullscreen where it was.
                val places = rememberSaveableStateHolder()
                if (!PlayerSlot.isFullscreen) PhoneSheet(ui.panel, places, { panel -> panel.title(ui) }, { bottom() }, ui::closePanel, share, ui.video?.videoId) { content(it) }
            }
        }
    }
    val page = LocalPage.current ?: return
    DisposableEffect(sheet) {
        PageSheetSlot.show(page, sheet)
        onDispose { PageSheetSlot.remove(sheet) }
    }
    // The queue's sheet has nothing left to show once the last video plays.
    val state = ui.state
    LaunchedEffect(ui.panel, state?.panels?.queue) { if (ui.panel == WatchPanel.Queue && state?.panels?.queue == 0) ui.closePanel() }
}
