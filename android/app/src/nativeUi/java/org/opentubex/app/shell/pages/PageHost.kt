package org.opentubex.app.shell.pages

import android.view.KeyEvent
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import kotlin.coroutines.cancellation.CancellationException
import kotlin.math.abs
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.design.Otx
import org.opentubex.app.design.pageBackground
import org.opentubex.app.shell.HoldPageGestures
import org.opentubex.app.shell.LocalNavigator
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.VideoDocking
import org.opentubex.app.shell.windowGlow
import org.opentubex.app.shell.find.isFindable
import org.opentubex.app.shell.isPageCovered
import org.opentubex.app.shell.keys.ShownControls
import org.opentubex.app.shell.organizer.TabPicture
import org.opentubex.app.shell.organizer.TabPreviews
import org.opentubex.app.shell.organizer.capturesPreview
import org.opentubex.app.shell.tabs.HistoryEntry
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.tabs.shownTitle
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.ShellType

/** Room at the bottom of a page that the bars above it cover. Lists take it as content padding, so they scroll behind the bars. */
val LocalPagePadding = staticCompositionLocalOf { PaddingValues() }

private const val REFRESH_LIMIT_MS = 55_000L
private const val FOCUS_ATTEMPTS = 75
private const val QUICK_ATTEMPTS = 25
/** Pages usually have a control within seconds. Those that load from a slow connection get it later. */
private fun focusInterval(attempt: Int) = if (attempt < QUICK_ATTEMPTS) 120L else 500L

/** A page on screen, moved sideways by a gesture. */
private class ShownPage(
    val tab: Tab, val entry: HistoryEntry, val isCurrent: Boolean, val offset: () -> Float, val shade: () -> Float = { 0f }, val hasShadow: Boolean = false, val ahead: PageAhead? = null,
)

/** The page that comes next, which fades in over the one on screen while something outside of the pages leads to it. */
class PageAhead(val tab: Tab, val entry: HistoryEntry, val opacity: () -> Float, val contentOpacity: () -> Float)

/** The neighbor that a swipe on the header brings in, and by how much. */
@Stable
class TabSwipe {
    internal val offset = Animatable(0f)
    var neighbor: Tab? by mutableStateOf(null)
        internal set
    /** Where the neighbor waits: 1 after the current tab, -1 before it. */
    internal var side by mutableStateOf(1)
    internal var width by mutableStateOf(0f)
}

/**
 * Shows the page of the selected tab. Pages keep their scroll positions and
 * inputs while they can be returned to. Back slides the page away and shows the
 * one before it, or moves its video down into the mini player. Swipes on the
 * header bring in the neighboring tab.
 *
 * @param allowsBack false while something above the pages answers to Back
 */
@Composable
internal fun PageHost(tab: Tab, swipe: TabSwipe, allowsBack: Boolean, modifier: Modifier = Modifier) {
    val states = rememberSaveableStateHolder()
    val back = remember { Animatable(0f) }
    var isGoingBack by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val reducesMotion = Otx.reducedMotion

    LaunchedEffect(TabStore.session) { for (key in PageStates.trim()) states.removeState(key) }

    val settling = remember { Mutex() }
    PredictiveBackHandler(enabled = allowsBack && tab.canGoBack) { events ->
        var isFirst = true
        var start = 0f
        var direction = 1f
        var docking: VideoDocking? = null
        // A second Back while the page still slides waits for it.
        val isQueued = settling.isLocked
        try {
            events.collect { event ->
                if (reducesMotion || isQueued) return@collect
                if (isFirst) {
                    isFirst = false
                    docking = PlayerSlot.docking?.takeIf { it.begin() }
                    start = event.touchX
                    direction = if (event.swipeEdge == androidx.activity.BackEventCompat.EDGE_RIGHT) -1f else 1f
                }
                docking?.let { return@collect it.moveTo(event.progress) }
                isGoingBack = true
                // The button of Back has no place.
                val way = if (event.touchX.isNaN()) event.progress * swipe.width else (event.touchX - start) * direction
                back.snapTo(way.coerceIn(0f, swipe.width) * direction)
            }
        } catch (cancelled: CancellationException) {
            val returned = docking?.end(commits = false)
            if (!isQueued) scope.launch {
                settling.withLock {
                    if (returned != null) return@withLock returned.join()
                    back.animateTo(0f, ShellMotion.settle(180))
                    isGoingBack = false
                }
            }
            throw cancelled
        }
        val docked = docking?.end(commits = true)
        // On its own, as the next gesture cancels this one's coroutine.
        scope.launch {
            settling.withLock {
                if (docked != null) return@withLock docked.join()
                if (!isQueued && isGoingBack && swipe.width > 0f) {
                    val remaining = 1f - abs(back.value) / swipe.width
                    back.animateTo(swipe.width * direction, ShellMotion.settle(maxOf(120, (300 * remaining).toInt())))
                }
                TabStore.go(tab.id, -1)
                back.snapTo(0f)
                isGoingBack = false
            }
        }
    }

    val page = PageStates.get(tab.id, tab.entry)
    HoldPageGestures(isGoingBack || page.revealsPageBelow)
    val neighbor = swipe.neighbor
    val previous = tab.history.getOrNull(tab.historyIndex - 1)?.takeIf { isGoingBack || page.revealsPageBelow } ?: PlayerSlot.pageBelow?.takeIf { it.key != tab.entry.key }
    val pages = buildList {
        if (previous != null) {
            add(ShownPage(tab, previous, isCurrent = false, offset = { if (isGoingBack) -0.25f * (swipe.width - abs(back.value)) * (if (back.value < 0) -1 else 1) else 0f }, shade = {
                if (isGoingBack && swipe.width > 0f) 0.3f * (1f - abs(back.value) / swipe.width) else 0f
            }))
        }
        if (neighbor != null) add(ShownPage(neighbor, neighbor.entry, isCurrent = false, offset = { swipe.offset.value + swipe.width * swipe.side }))
        add(ShownPage(tab, tab.entry, isCurrent = true, offset = { back.value + swipe.offset.value }, hasShadow = isGoingBack))
        PlayerSlot.pageAhead?.takeIf { it.entry.key != tab.entry.key && it.entry.key != previous?.key && it.entry.key != neighbor?.entry?.key }
            ?.let { add(ShownPage(it.tab, it.entry, isCurrent = false, offset = { 0f }, ahead = it)) }
    }
    Box(modifier.onSizeChanged { swipe.width = it.width.toFloat() }.clipToBounds()) {
        for (shown in pages) key(shown.entry.key) {
            // Passing by an unloaded tab must not load its page.
            if (shown.tab.isUnloaded && !shown.isCurrent) UnloadedPage(shown)
            else PageFrame(shown, states, isMoving = isGoingBack || neighbor != null, isAlone = pages.size == 1)
        }
    }
}

/** What a tab last showed, while a swipe passes it. */
@Composable
private fun UnloadedPage(shown: ShownPage) {
    Column(
        Modifier.fillMaxSize().graphicsLayer { translationX = shown.offset() }.pageBackground().padding(24.dp).clearAndSetSemantics {},
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
    ) {
        TabPicture(shown.entry.route, details = null, image = TabPreviews.get(shown.tab), Modifier.clip(Otx.shapes.medium))
        Text(shown.tab.shownTitle(), style = ShellType.title, textAlign = TextAlign.Center, maxLines = 3)
    }
}

@Composable
private fun PageFrame(shown: ShownPage, states: SaveableStateHolder, isMoving: Boolean, isAlone: Boolean) {
    val page = PageStates.get(shown.tab.id, shown.entry)
    val isPresented = shown.isCurrent
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    // Nothing recomposes while the app is hidden, so the page follows the window itself.
    fun followWindow() = page.moveTo(minOf(lifecycle.currentState, if (page.isPresented) Lifecycle.State.RESUMED else Lifecycle.State.STARTED).coerceAtLeast(Lifecycle.State.CREATED))
    SideEffect {
        page.isPresented = isPresented
        page.offset = shown.offset
        followWindow()
    }
    DisposableEffect(page, lifecycle) {
        val observer = LifecycleEventObserver { _, _ -> followWindow() }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            page.isPresented = false
            page.hasFocus = false
            page.moveTo(Lifecycle.State.CREATED)
        }
    }
    val focus = remember { FocusRequester() }
    if (isPresented) FocusPage(focus, page)
    if (isPresented) LaunchedEffect(shown.tab.id, shown.tab.mountRevision) { TabStore.completeMount(shown.tab.id, shown.tab.mountRevision) }

    Box(
        Modifier
            .fillMaxSize()
            .graphicsLayer {
                translationX = shown.offset()
                alpha = page.opacity() * (shown.ahead?.opacity?.invoke() ?: 1f)
            }
            .then(if (shown.hasShadow) Modifier.edgeShadow() else Modifier)
            // The window has the same background, so a page needs its own only over another one.
            .then(if (isAlone) Modifier else Modifier.pageBackground())
            .drawWithContent {
                drawContent()
                val shade = shown.shade()
                if (shade > 0f) drawRect(Color.Black, alpha = shade)
            }
            .then(if (isPresented) Modifier.semantics { isFindable = true } else Modifier.clearAndSetSemantics {})
            .onFocusChanged {
                page.hasFocus = it.hasFocus
                if (it.hasFocus) page.hadFocus = true
            }
            .focusRequester(focus)
            .focusRestorer()
            .focusGroup(),
    ) {
        if (isPresented) Box(Modifier.matchParentSize().windowGlow())
        states.SaveableStateProvider(shown.entry.key) {
            CompositionLocalProvider(
                LocalPage provides page,
                LocalNavigator provides page.navigator,
                LocalViewModelStoreOwner provides page,
                LocalLifecycleOwner provides page,
            ) {
                val definition = remember(page.route.path) { PageRegistry.find(page.route) }
                Box(Modifier.fillMaxSize().graphicsLayer { alpha = shown.ahead?.contentOpacity?.invoke() ?: 1f }.capturesPreview(shown.tab, shown.entry, isActive = isPresented && !isMoving)) {
                    if (definition == null) UnavailablePage(page.route)
                    else RefreshablePage(page) { definition.content(page) }
                }
            }
        }
    }
}

/** Leads remotes from elsewhere to what had the focus in the page that shows, or to its first control. */
internal object PageFocus {
    private var page: PageState? = null
    private var requester: FocusRequester? = null
    /** Counts the keys, as the next one ends what the last one led to. */
    var keys = 0
        private set
    /** Counts those that lead the focus somewhere else. */
    var moves = 0
        private set
    private val MOVING = setOf(
        KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_TAB,
    )
    /** The control outside of the page that the user last went to. */
    private var reached: Int? = null
    /** The user pressed a key while nothing had the focus. */
    var isLost = false
        private set

    fun show(page: PageState, requester: FocusRequester) {
        this.page = page
        this.requester = requester
    }

    fun onKey(event: KeyEvent) {
        if (event.action != KeyEvent.ACTION_DOWN) return
        keys++
        if (event.keyCode in MOVING) moves++
    }

    /** Once the interface has handled the key. */
    fun afterKey(event: KeyEvent) {
        if (event.action != KeyEvent.ACTION_DOWN || event.keyCode !in MOVING) return
        // Looking for the control goes through all that show, too much for each key that is held in a list.
        staysOutside()
        isLost = page?.hasFocus != true && reached == null
    }

    /** Lets what has the focus outside of the page keep it when a page opens, such as the tab that a key chose. */
    fun staysOutside() {
        reached = if (page?.hasFocus == true) null else ShownControls.focused()?.id
    }

    /**
     * The user went to something outside of the page. When a page leaves with the focus, or a part of it or a
     * player does, Android gives it to the first control of the window instead.
     */
    fun isHeldOutside(): Boolean = reached != null && ShownControls.focused()?.id == reached

    /** Nothing has the focus, or the control where Android starts, which has nothing above it or before it in its row. */
    fun isAtStart(): Boolean {
        val controls = ShownControls.merged().filter { SemanticsProperties.Focused in it.config && !it.boundsInRoot.isEmpty }
        val focused = controls.find { it.config[SemanticsProperties.Focused] } ?: return true
        val place = focused.boundsInRoot
        val isRtl = focused.layoutInfo.layoutDirection == LayoutDirection.Rtl
        return controls.none { control ->
            val other = control.boundsInRoot
            other.bottom <= place.top || other.top < place.bottom && if (isRtl) other.left >= place.right else other.right <= place.left
        }
    }

    private var given = -1
    private var isFirst = false
    /** The page has given the focus to what has it, and no key came after that. */
    val isGiven get() = given == keys
    /** As [isGiven], but nothing in the page had it before. What is better to start with, and shows only now, may take it. */
    val isStart get() = isGiven && isFirst

    /** False while the page has no controls. */
    fun request(): Boolean {
        if (!isGiven) isFirst = page?.hadFocus == false
        given = keys
        return runCatching { requester?.requestFocus(FocusDirection.Enter) == true }.getOrDefault(false).also { if (!it) given = -1 }
    }
}

/**
 * Remotes, gamepads and keyboards go on in the page that opened. Coming back to
 * a page leads to what had the focus there. Something outside of the page that
 * still has it, such as the rail, keeps it.
 */
@Composable
private fun FocusPage(focus: FocusRequester, page: PageState) {
    val inputMode = LocalInputModeManager.current
    SideEffect { PageFocus.show(page, focus) }
    LaunchedEffect(page) {
        var isNew = true
        // What has the focus can also leave the page later, such as when a video turns out not to play.
        snapshotFlow { page.hasFocus to PlayerSlot.isFullscreen }.collectLatest { (hasFocus, isBehindVideo) ->
            if (hasFocus) isNew = false
            if (hasFocus || isBehindVideo) return@collectLatest
            val moves = PageFocus.moves
            // Its content may still have to load.
            repeat(FOCUS_ATTEMPTS) { attempt ->
                delay(focusInterval(attempt))
                if (inputMode.inputMode != InputMode.Keyboard || PageFocus.moves != moves || isPageCovered() || ShownControls.isTyping) return@collectLatest
                if (PageFocus.isHeldOutside()) {
                    // Only what the page was opened from may still be about to leave, such as a menu.
                    if (isNew && attempt < QUICK_ATTEMPTS) return@repeat
                    return@collectLatest
                }
                if (isNew || PageFocus.isAtStart()) PageFocus.request()
            }
        }
    }
}

/** The page above casts a shadow on the one below it while it slides. */
private fun Modifier.edgeShadow() = drawBehind {
    val width = 16.dp.toPx()
    val shade = Color.Black.copy(alpha = 0.3f)
    drawRect(Brush.horizontalGradient(listOf(Color.Transparent, shade), startX = -width, endX = 0f), Offset(-width, 0f), Size(width, size.height))
    drawRect(Brush.horizontalGradient(listOf(shade, Color.Transparent), startX = size.width, endX = size.width + width), Offset(size.width, 0f), Size(width, size.height))
}

@Composable
private fun RefreshablePage(page: PageState, content: @Composable () -> Unit) {
    val enabled by rememberSetting("enablePullToRefresh", true)
    val scope = rememberCoroutineScope()
    val state = rememberPullToRefreshState()
    var isRefreshing by remember { mutableStateOf(false) }
    fun start() {
        if (!isRefreshing) scope.launch {
            isRefreshing = true
            withTimeoutOrNull(REFRESH_LIMIT_MS) { refresh(page) }
            isRefreshing = false
        }
    }
    val requests = page.refreshRequests
    // Not again when the page comes back.
    val before = remember { requests }
    LaunchedEffect(requests) { if (requests != before) start() }
    if (!enabled || page.route.path == "/stats") {
        content()
        return
    }
    PullToRefreshBox(
        isRefreshing = isRefreshing,
        onRefresh = ::start,
        state = state,
        modifier = Modifier.fillMaxSize(),
        indicator = {
            PullToRefreshDefaults.Indicator(state, isRefreshing, Modifier.align(Alignment.TopCenter), containerColor = Otx.colors.card, color = Otx.colors.primary)
        },
    ) {
        Box(Modifier.fillMaxSize().then(remember(page) { PagePull(page).modifier })) { content() }
    }
}

/** Runs the page's own refresh. Pages without one load anew, which ends once they say that they loaded. */
private suspend fun refresh(page: PageState) {
    page.onRefresh?.let { refresh ->
        refresh()
        return
    }
    TabStore.reload(page.tabId)
    delay(500)
    snapshotFlow { TabStore.session?.tab(page.tabId)?.isLoading != true }.first { it }
}
