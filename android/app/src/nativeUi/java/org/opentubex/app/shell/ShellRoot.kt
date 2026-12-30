package org.opentubex.app.shell

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import androidx.compose.ui.zIndex
import androidx.navigationevent.compose.LocalNavigationEventDispatcherOwner
import androidx.navigationevent.compose.rememberNavigationEventDispatcherOwner
import kotlin.math.roundToInt
import org.opentubex.app.core.Core
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.Backdrop
import org.opentubex.app.design.BarLevel
import org.opentubex.app.design.BehindSystemBars
import org.opentubex.app.design.LeavesFieldBehind
import org.opentubex.app.design.LocalBackdrop
import org.opentubex.app.design.LocalOtxWindow
import org.opentubex.app.design.LocalWindowBackdrop
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PageBackground
import org.opentubex.app.design.recordsBackdrop
import org.opentubex.app.design.rememberBackdrop
import org.opentubex.app.design.trapsKeyFocus
import org.opentubex.app.shell.bars.BottomBar
import org.opentubex.app.shell.bars.ConnectionBanner
import org.opentubex.app.shell.bars.HEADER_HEIGHT
import org.opentubex.app.shell.bars.Header
import org.opentubex.app.shell.bars.NavigationRail
import org.opentubex.app.shell.bars.NavigationRailState
import org.opentubex.app.shell.bars.ProgressBar
import org.opentubex.app.shell.bars.TAB_STRIP_HEIGHT
import org.opentubex.app.shell.bars.TV_RAIL_WIDTH
import org.opentubex.app.shell.bars.TabStrip
import org.opentubex.app.shell.bars.TvRail
import org.opentubex.app.shell.bars.bottomBarHeight
import org.opentubex.app.shell.bars.headerGestures
import org.opentubex.app.shell.bars.railCoversPage
import org.opentubex.app.shell.bars.rememberProgress
import org.opentubex.app.shell.find.FindInPage
import org.opentubex.app.shell.find.FindLayer
import org.opentubex.app.shell.keys.LinkHintLayer
import org.opentubex.app.shell.keys.ShownControls
import org.opentubex.app.shell.keys.entersPageAbove
import org.opentubex.app.shell.keys.entersRail
import org.opentubex.app.shell.keys.staysInRow
import org.opentubex.app.shell.organizer.Organizer
import org.opentubex.app.shell.organizer.OrganizerMotion
import org.opentubex.app.shell.organizer.OrganizerScreen
import org.opentubex.app.shell.organizer.TabPreviews
import org.opentubex.app.shell.overlays.LayerHost
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.overlays.ToastHost
import org.opentubex.app.shell.pages.LocalPagePadding
import org.opentubex.app.shell.pages.LocalPageScroll
import org.opentubex.app.shell.pages.PageHost
import org.opentubex.app.shell.pages.PageScroll
import org.opentubex.app.shell.pages.TabSwipe
import org.opentubex.app.shell.panels.Tutorial
import org.opentubex.app.shell.panels.TutorialOverlay
import org.opentubex.app.shell.panels.TutorialTarget
import org.opentubex.app.shell.panels.UpdatePrompts
import org.opentubex.app.shell.panels.WellbeingPrompts
import org.opentubex.app.shell.panels.tutorialTarget
import org.opentubex.app.shell.search.SearchBar
import org.opentubex.app.shell.search.SearchList
import org.opentubex.app.shell.search.SearchState
import org.opentubex.app.shell.search.leavesWithSearch
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabSession
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.ui.AnnouncementRegion
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.rememberBackPreview
import org.opentubex.app.watch.rememberScreenColumns

/** Between the margin of a TV and its pages. */
private val TV_PAGE_GAP = 16.dp
private const val DRAWER_SCRIM = 0.6f

/** Everything the app draws. [onRetry] loads the core again after it failed. */
@Composable
internal fun ShellRoot(onRetry: () -> Unit) {
    val layout = rememberShellLayout()
    val state by Core.state.collectAsState()
    val session = TabStore.session
    val isDark = Otx.colors.background.luminance() < 0.5f
    val isSystemDark = isSystemInDarkTheme()
    val columns = rememberScreenColumns()
    // A core that restarted has to hear these again.
    if (state is Core.State.Ready) {
        LaunchedEffect(isDark, isSystemDark) { Core.launch("shell.appearance", AppearanceInput(isDark, isSystemDark)) }
        LaunchedEffect(columns) { Core.launch("shell.screen", ScreenInput(columns)) }
    }

    // The storage error covers everything, and Back leaves the app then.
    val backOwner = rememberNavigationEventDispatcherOwner(enabled = state !is Core.State.Failed)
    CompositionLocalProvider(LocalShellLayout provides layout, LocalOverlays provides ShellOverlays, LocalContentColor provides Otx.colors.text, LocalNavigationEventDispatcherOwner provides backOwner) {
        PageBackground {
            ShownView()
            // What a sheet over a fullscreen video blurs.
            val blurs = Otx.colors.blurs
            val video = if (PlayerSlot.isFullscreen) rememberBackdrop(maxOf(blurs.card, blurs.searchBar), Color.Black) else null
            if (session != null) Shell(session, layout, video)
            // At one place of the composition in every mode, so that the video goes on without a gap. In the small
            // window of Picture-in-Picture it covers the pages, which keep their state and scroll positions.
            PlayerSlot.overlay?.let { player ->
                val isCovered = isPageCovered() && !PlayerSlot.isInPictureInPicture
                Box(Modifier.fillMaxSize().zIndex(if (PlayerSlot.isInPictureInPicture) 10f else if (PlayerSlot.coversBars) 1.5f else 0.5f).then(if (isCovered) Modifier.clearAndSetSemantics {} else Modifier).recordsBackdrop(video)) {
                    CompositionLocalProvider(LocalWindowBackdrop provides video) { player() }
                }
            }
            // The bars of the last run show at once. Only a first start has nothing to draw yet.
            var showsSplash by remember { mutableStateOf(session == null || !ShellCache.isFilled) }
            val hidesSplash by rememberSetting("hideStartupSplash", false)
            if (showsSplash) Splash(isReady = session != null && state is Core.State.Ready, isBlank = hidesSplash, onGone = { showsSplash = false }, Modifier.zIndex(8f))
            (state as? Core.State.Failed)?.let { Box(Modifier.fillMaxSize().zIndex(9f)) { StorageErrorScreen(it.message, onRetry) } }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BoxScope.Shell(session: TabSession, layout: ShellLayout, video: Backdrop?) {
    val tab = session.active
    val navigation = rememberCachedSlice("shell.navigation", NavigationState()).value
    val status = rememberCachedSlice("shell.status", ShellStatus()).value
    val wellbeing = rememberSlice("shell.wellbeing", WellbeingState())
    val progress = rememberProgress()
    val density = LocalDensity.current
    val scroll = remember(density) { PageScroll(with(density) { 8.dp.toPx() }) }
    val swipe = remember { TabSwipe() }

    LaunchedEffect(session.tabs.map(Tab::id)) {
        val ids = session.tabs.mapTo(HashSet(), Tab::id)
        SearchState.forget(ids)
        TabPreviews.retain(ids)
    }
    LaunchedEffect(tab.id, tab.entry.key) {
        FindInPage.close()
        SearchState.followRoute(tab.id, tab.route)
        scroll.showBars()
        NavigationRailState.isDrawerOpen = false
        if (!layout.isTv) SearchState.close()
    }

    HoldPageGestures(swipe.neighbor != null || Organizer.isPulled || Organizer.isMorphing)
    val railCovers = !layout.hasBottomBar && !layout.isTv && railCoversPage(tab.route)
    LaunchedEffect(railCovers) { NavigationRailState.isDrawer = railCovers }
    val isCovered = isPageCovered()
    if (isCovered) LeavesFieldBehind()
    val inert = (if (isCovered) Modifier.clearAndSetSemantics {} else Modifier).drawWithContent { if (!SettingsWindow.coversTabs()) drawContent() }

    val sides = WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)
    // The same insets as the header's, as a display cutout can be taller than the status bar.
    val margin = layout.tvMargin
    val top = WindowInsets.safeDrawing.asPaddingValues().calculateTopPadding() + if (layout.isTv) margin.calculateTopPadding() + TV_PAGE_GAP else HEADER_HEIGHT + if (layout.isTablet && TabStore.tabsEnabled) TAB_STRIP_HEIGHT else 0.dp
    val hidesLabels by rememberSetting("hideLabelsSideBar", false)
    val fontSize by rememberSetting("fontSize", 100)
    val railWidth = when {
        layout.isTv -> margin.calculateStartPadding(LocalLayoutDirection.current) + TV_RAIL_WIDTH
        layout.hasBottomBar || railCovers -> 0.dp
        NavigationRailState.isExpanded -> 200.dp
        hidesLabels -> 50.dp
        else -> 104.dp * maxOf(1f, fontSize / 100f)
    }
    val start by animateDpAsState(railWidth, ShellMotion.settle(200), label = "rail")
    // The rail also covers what the system or a cutout takes there.
    val railEnd = if (start == 0.dp) start else start + WindowInsets.safeDrawing.asPaddingValues().calculateStartPadding(LocalLayoutDirection.current)

    BehindSystemBars(BarLevel.Page, top = if (PlayerSlot.coversBars) Color.Black else Otx.colors.card)
    // Bars above and beside the page. The organizer lies over them, and the page
    // over the organizer while it moves into its card.
    if (!layout.isTv) Column(Modifier.fillMaxWidth().zIndex(1f).then(inert).aboveHeader(Otx.colors.card).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top))) {
        if (layout.isTablet && TabStore.tabsEnabled) Box(Modifier.windowInsetsPadding(sides)) { TabStrip(session, status.canSendTabs) }
        Header(
            tab, status,
            drag = Modifier.headerGestures(session, swipe, enabled = !isCovered && !SearchState.isOpen && TabStore.tabsEnabled, opensOrganizer = !layout.isTablet),
        )
    }
    val bottomInset = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    val isTyping = WindowInsets.isImeVisible
    val barHeight = if (layout.hasBottomBar) bottomBarHeight() + if (rememberSetting("floatingNavigationBar", false).value) 12.dp else 0.dp else 0.dp
    val pagePadding = bottomInset + margin.calculateBottomPadding() + (if (layout.isTv) TV_PAGE_GAP else 0.dp) + barHeight + PlayerSlot.dockedHeight + if (progress != null) 10.dp else 0.dp
    var pageBounds by remember { mutableStateOf(Rect.Zero) }
    val blurs = Otx.colors.blurs
    val backdrop = rememberBackdrop(maxOf(blurs.card, blurs.searchBar))
    Box(
        Modifier
            .fillMaxSize()
            .zIndex(if (Organizer.isMorphing) 3f else 0f)
            .padding(start = start, top = top, end = margin.calculateEndPadding(LocalLayoutDirection.current))
            .windowInsetsPadding(sides)
            .onGloballyPositioned { pageBounds = it.boundsInRoot() }
            .morphsIntoCard { pageBounds }
            .then(inert)
            .imePadding()
            .recordsBackdrop(backdrop),
    ) {
        val pageOwner = rememberNavigationEventDispatcherOwner(enabled = !isCovered && !SearchState.isOpen && !SearchState.isFocused && !NavigationRailState.isDrawerOpen)
        val window = Otx.window
        val insetSides = sides.asPaddingValues()
        val direction = LocalLayoutDirection.current
        val room = window.width - railWidth - margin.calculateEndPadding(direction) - insetSides.calculateStartPadding(direction) - insetSides.calculateEndPadding(direction)
        val pageWidth = if (layout.isTv) room - TV_PAGE_GAP else if (window.isNarrow) room else minOf(room - 20.dp, window.width * 0.92f)
        CompositionLocalProvider(
            LocalOtxWindow provides remember(window, pageWidth) { window.withPage(pageWidth) },
            LocalWindowBackdrop provides backdrop,
            LocalNavigationEventDispatcherOwner provides pageOwner,
            LocalPageScroll provides scroll,
            LocalPagePadding provides remember(isTyping, pagePadding) { PaddingValues(bottom = if (isTyping) 0.dp else pagePadding) },
        ) {
            if (!tab.canGoBack && Settings.get("confirmCloseApp", true)) BackHandler(onBack = ShellActions::requestExit)
            PageHost(tab, swipe, allowsBack = !isCovered, Modifier.fillMaxSize().then(if (layout.isTv) Modifier.entersRail(start) else Modifier).staysInRow().nestedScroll(scroll))
        }
    }

    if (layout.isTv) TvRail(tab, navigation, status, margin, Modifier.zIndex(1f).then(inert))
    else if (!layout.hasBottomBar) RailArea(tab, navigation, railCovers, top, Modifier.zIndex(if (railCovers) 1.1f else 1f).then(inert))

    PageSheetSlot.content?.let { sheet -> Box(Modifier.fillMaxSize().zIndex(1.2f).graphicsLayer { alpha = PageSheetSlot.opacity() }.then(inert)) { sheet() } }

    BottomArea(tab, navigation, status, progress, scroll, isTyping, railEnd, Modifier.zIndex(1f).then(inert))
    CompositionLocalProvider(LocalBackdrop provides backdrop) { SearchOverlay(tab, layout, top, start) }

    OrganizerMotion()
    if (Organizer.isShown) OrganizerScreen(session, status.canSendTabs, Modifier.zIndex(2f))
    Box(Modifier.fillMaxSize().zIndex(4f)) {
        val behind = video ?: backdrop
        val settings = if (SettingsWindow.isOpen) rememberBackdrop(maxOf(blurs.card, blurs.searchBar)) else null
        CompositionLocalProvider(LocalBackdrop provides behind) { SettingsWindowHost(settings) }
        FindLayer(top)
        CompositionLocalProvider(LocalBackdrop provides (settings ?: behind)) {
            for (name in HostedOverlays.open.toList()) key(name) { HostedOverlay(name) }
            if (Tutorial.isOpen) TutorialOverlay()
        }
        val position by rememberSetting("toastPosition", "bottom-center")
        val isTop = position.startsWith("top")
        ToastHost(
            Modifier
                // Over prompts, but not over the rows of a sheet.
                .zIndex(if (ShellOverlays.hasSheet) 0f else 1f)
                .align(if (isTop) Alignment.TopCenter else Alignment.BottomCenter)
                .imePadding()
                .padding(horizontal = 29.dp)
                .padding(top = if (isTop) top + 12.dp else 0.dp, bottom = if (isTop) 0.dp else (if (layout.hasBottomBar && !isTyping) 12.dp else 29.dp) + if (isTyping) 0.dp else pagePadding + if (status.connection != "online") 48.dp else 0.dp),
        )
        CompositionLocalProvider(LocalBackdrop provides (settings ?: behind)) { LayerHost() }
        AnnouncementRegion()
        LinkHintLayer { listOf(tab.entry.key, scroll.changes, SettingsWindow.target) }
    }
    UpdatePrompts()
    WellbeingPrompts(wellbeing)
}

/** Fills the space of the tabs and the status bar. The header below them has its own background. */
private fun Modifier.aboveHeader(color: Color) = drawBehind { drawRect(color, size = Size(size.width, size.height - HEADER_HEIGHT.toPx())) }

/** Lets keys, gamepads and the find bar reach what is on screen. */
@Composable
private fun ShownView() {
    val view = LocalView.current
    DisposableEffect(view) {
        ShownControls.view = view
        onDispose { if (ShownControls.view === view) ShownControls.view = null }
    }
}

/** Something above the pages has the attention of screen readers and Back. */
internal fun isPageCovered() = ShellOverlays.isModalOpen || Organizer.isOpen || SettingsWindow.isOpen || Tutorial.isOpen || HostedOverlays.open.isNotEmpty()

/** Shrinks the page into the picture of its card while the organizer opens. */
private fun Modifier.morphsIntoCard(bounds: () -> Rect): Modifier = graphicsLayer {
    val progress = Organizer.progress.value
    if (progress <= 0f) return@graphicsLayer
    val card = Organizer.cardBounds
    val page = bounds()
    // Without a card in view to shrink into, or on a page too low to fill it, the page only fades.
    if (card == null || page.width <= 0f || page.height < card.height * page.width / card.width) {
        alpha = 1f - progress
        return@graphicsLayer
    }
    val target = card.width / page.width
    val scale = lerp(1f, target, progress)
    transformOrigin = TransformOrigin(0f, 0f)
    scaleX = scale
    scaleY = scale
    translationX = lerp(0f, card.left - page.left, progress)
    translationY = lerp(0f, card.top - page.top, progress)
    shape = CardWindow(lerp(page.height, card.height / target, progress), lerp(0f, 12.dp.toPx() / scale, progress))
    clip = true
    // The card shows its own picture once the page has arrived.
    alpha = if (progress >= 1f) 0f else 1f
}

/** The part of the page that its card shows, from the top. */
private class CardWindow(private val height: Float, private val corner: Float) : Shape {
    override fun createOutline(size: androidx.compose.ui.geometry.Size, layoutDirection: LayoutDirection, density: Density): Outline =
        Outline.Rounded(RoundRect(0f, 0f, size.width, height, CornerRadius(corner)))
}

/** The rail beside the page, or over it while a video plays there. */
@Composable
private fun RailArea(tab: Tab, navigation: NavigationState, isDrawer: Boolean, top: Dp, modifier: Modifier) {
    if (!isDrawer) {
        val narrowing = rememberBackPreview(NavigationRailState.isExpanded && !SearchState.isOpen, NavigationRailState::collapse)
        NavigationRail(tab, navigation, modifier.padding(top = top).tutorialTarget(TutorialTarget.Navigation), narrowing)
        return
    }
    val open by animateFloatAsState(if (NavigationRailState.isDrawerOpen) 1f else 0f, ShellMotion.settle(200), label = "drawer")
    if (open <= 0f) return
    val leaving = rememberBackPreview(NavigationRailState.isDrawerOpen) { NavigationRailState.isDrawerOpen = false }
    BehindSystemBars(BarLevel.Drawer, bottom = Color.Black.copy(alpha = if (NavigationRailState.isDrawerOpen) DRAWER_SCRIM else 0f))
    val outwards = if (LocalLayoutDirection.current == LayoutDirection.Rtl) 1 else -1
    Box(modifier.fillMaxSize().padding(top = top)) {
        Box(
            Modifier.fillMaxSize().graphicsLayer { alpha = open * (1f - leaving()) }.background(Color.Black.copy(alpha = DRAWER_SCRIM))
                .clickable(remember { MutableInteractionSource() }, indication = null, onClickLabel = t("Close")) { NavigationRailState.isDrawerOpen = false },
        )
        NavigationRail(tab, navigation, Modifier.graphicsLayer { translationX = outwards * size.width * (1f - open * (1f - leaving())) })
    }
}

/** The connection banner, progress and navigation at the bottom, which leave together. */
@Composable
private fun BoxScope.BottomArea(
    tab: Tab,
    navigation: NavigationState,
    status: ShellStatus,
    progress: Float?,
    scroll: PageScroll,
    isTyping: Boolean,
    start: Dp,
    modifier: Modifier,
) {
    val layout = LocalShellLayout.current
    val alwaysShown by rememberSetting("alwaysShowNavigationBar", false)
    val isFloating by rememberSetting("floatingNavigationBar", false)
    val hides = layout.hasBottomBar && scroll.hidesBars && !alwaysShown
    val hidden by animateFloatAsState(if (hides) 1f else 0f, if (hides) ShellMotion.fastEffects() else ShellMotion.defaultEffects(), label = "bar")
    val barHeight = bottomBarHeight()
    val systemBar = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    val inset = systemBar + layout.tvMargin.calculateBottomPadding()
    val above = (if (progress != null) 10.dp else 0.dp) + if (status.connection != "online") 48.dp else 0.dp
    val edge = remember(start, barHeight, inset, above, isFloating, layout.hasBottomBar) {
        BottomEdge(start, inset + if (layout.hasBottomBar) barHeight + if (isFloating) 12.dp else 0.dp else 0.dp, above, layout.hasBottomBar && isFloating) { if (layout.hasBottomBar) hidden else 0f }
    }
    SideEffect { PlayerSlot.bottomEdge = edge }
    BehindSystemBars(
        BarLevel.Page,
        bottom = when {
            PlayerSlot.coversBars -> Color.Black
            // At the side of the window, it is over the page.
            systemBar == 0.dp || isTyping || edge.isFloating -> Color.Transparent
            layout.hasBottomBar && !hides -> Otx.colors.navigation
            // The mini player takes the place of the navigation.
            PlayerSlot.dockedHeight > 0.dp || !layout.hasBottomBar && progress != null -> Otx.colors.card
            else -> Color.Transparent
        },
    )
    // The bar goes with the keyboard at once, and what is above it stays above the keyboard.
    Column(
        modifier.align(Alignment.BottomCenter).padding(start = start, end = layout.tvMargin.calculateEndPadding(LocalLayoutDirection.current)).fillMaxWidth().entersPageAbove().onFocusChanged { if (it.hasFocus) scroll.showBars() }.graphicsLayer {
            translationY = if (layout.hasBottomBar && !isTyping) hidden * (barHeight + inset + if (isFloating) 24.dp else 0.dp).toPx() else 0f
        },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Bottom,
    ) {
        ConnectionBanner(status, Modifier.padding(bottom = 12.dp))
        if (progress != null && !PlayerSlot.isFullscreen) ProgressBar(progress)
        when {
            PlayerSlot.isFullscreen -> {}
            isTyping -> Box(Modifier.imePadding())
            layout.hasBottomBar -> BottomBar(tab, navigation, Modifier.tutorialTarget(TutorialTarget.Navigation))
            // Behind the bar of the system, the page would show below the progress or the mini player.
            else -> Box(Modifier.fillMaxWidth().height(inset).then(if (progress != null || PlayerSlot.dockedHeight > 0.dp) Modifier.background(Otx.colors.card) else Modifier))
        }
    }
}

/** The list of the search field, over the page. A tap beside it closes the search and reaches nothing else. */
@Composable
private fun BoxScope.SearchOverlay(tab: Tab, layout: ShellLayout, top: Dp, start: Dp) {
    if (!SearchState.isOpen && !SearchState.isFocused && !SearchState.isListFocused) return
    val focusManager = androidx.compose.ui.platform.LocalFocusManager.current
    val dismiss = {
        SearchState.close()
        focusManager.clearFocus()
    }
    val leaving = rememberBackPreview(onBack = dismiss)
    DisposableEffect(leaving) {
        SearchState.leaving = leaving
        onDispose { SearchState.leaving = null }
    }
    Box(
        Modifier
            .fillMaxSize()
            .zIndex(1.8f)
            .padding(top = if (layout.isTv) 0.dp else top)
            .background(if (layout.isTv) Color.Black.copy(alpha = 0.6f) else Color.Transparent)
            .pointerInput(Unit) {
                // Presses on the list are consumed by its rows, and nothing below this gets any.
                awaitEachGesture { if (!awaitFirstDown(requireUnconsumed = false).isConsumed) dismiss() }
            }
            .windowInsetsPadding(WindowInsets.ime),
        contentAlignment = AbsoluteAlignment.TopLeft,
    ) {
        if (layout.isTv) Column(Modifier.fillMaxWidth().padding(start = start + 16.dp).padding(end = layout.tvMargin.calculateEndPadding(LocalLayoutDirection.current)).padding(top = layout.tvMargin.calculateTopPadding() + 8.dp, bottom = layout.tvMargin.calculateBottomPadding()).trapsKeyFocus()) {
            SearchBar(tab, onClose = dismiss)
            SearchList(tab)
        }
        else {
            // The list begins at the edge of the field, which ends a little above the header.
            val field = SearchState.fieldBounds
            SearchList(
                tab,
                with(LocalDensity.current) { Modifier.absoluteOffset { IntOffset(field.left.roundToInt(), field.bottom.roundToInt() - top.roundToPx()) }.width(field.width.toDp()).leavesWithSearch() },
            )
        }
    }
}

/** A prompt of another area that shared code opened. */
@Composable
private fun HostedOverlay(name: String) {
    val content = HostedOverlays.content(name)
    if (content != null) content { HostedOverlays.close(name) }
    else LaunchedEffect(name) {
        // Nothing may wait for an answer that cannot come.
        android.util.Log.w("Shell", "No prompt is registered for $name")
        HostedOverlays.close(name)
    }
}
