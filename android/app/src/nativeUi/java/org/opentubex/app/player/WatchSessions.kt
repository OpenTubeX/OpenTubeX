package org.opentubex.app.player

import android.app.Application
import android.content.Context
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.CoreTransport
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.items.Effects
import org.opentubex.app.player.engine.AppVisibilityWatcher
import org.opentubex.app.player.engine.MediaInfo
import org.opentubex.app.player.engine.PlaybackRequest
import org.opentubex.app.player.engine.PlayerController
import org.opentubex.app.player.engine.PlayerEvent
import org.opentubex.app.player.engine.PlayerState.Phase
import org.opentubex.app.player.engine.PoTokenMinter
import org.opentubex.app.player.engine.SavedPlayback
import org.opentubex.app.player.engine.cast.CastController
import org.opentubex.app.player.engine.control.SeekHistories
import org.opentubex.app.player.engine.source.PlaybackFormat
import org.opentubex.app.player.engine.source.PlaybackSource
import org.opentubex.app.player.engine.tracks.AudioChoice
import org.opentubex.app.player.engine.tracks.PickedAudio
import org.opentubex.app.player.menu.TimestampNotes
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.player.stage.ShortsFeed
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.tabs.HistoryEntry
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabSession
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.tabs.entryFor

/**
 * Connects the pages of the core that play media with the one native player.
 * It passes on the commands of the page whose video plays, tells the core what
 * the player does, and decides which page has the player. Main thread only.
 *
 * The video goes on while its tab shows another page, or another tab shows. A
 * video that starts in one tab pauses the one of another, which keeps its place
 * and gets the player back when the viewer asks for it. See
 * src/nativeCore/watch/player.js for the commands and reports.
 */
object WatchSessions {
    private const val TAG = "WatchSessions"

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val handles = HashMap<String, WatchHandle>()
    /** The core's pages that the app has closed, which can still send what they sent before they heard of it. */
    private val closedSessions = HashSet<String>()
    /** The incognito tabs that have played a video, whose seek histories end with them. */
    private val incognitoTabs = HashSet<String>()
    private lateinit var application: Application
    private lateinit var controller: PlayerController
    private lateinit var reports: PlaybackReports
    private val isAppVisible = MutableStateFlow(true)
    /** The route that Play in Background asked for in a tab whose player page is open. */
    private var backgroundRoute: String? = null

    val player: PlayerController get() = controller

    /** The page whose video is in the player, also while something else shows. */
    var current: WatchHandle? by mutableStateOf(null)
        internal set
    private var currentPlayerId = 0

    /** The tab whose video is in the player, also while another page shows. */
    val playingTab: String? get() = current?.tabId

    fun start(context: Context) {
        application = context.applicationContext as Application
        controller = PlayerController.get(context)
        controller.setUsesDeviceVolume(true)
        controller.rewindLimit = { target, now -> current?.model?.sponsorBlock?.limitRewind(target, now) ?: target }
        reports = PlaybackReports(scope, controller, isAppVisible)
        CastReports(CastController.get(application)) { current }
        AppVisibilityWatcher(application) { isVisible ->
            isAppVisible.value = isVisible
            if (!isVisible) saveProgress()
        }
        scope.launch { CoreTransport.events.collect { onEvent(it.name, it.data as? JsonObject ?: return@collect) } }
        scope.launch { CoreTransport.events.collect { prefetch(it.name, it.data) } }
        scope.launch { CoreTransport.events.collect { forgetSeekHistory(it.name, it.data) } }
        scope.launch { controller.events.collect(::onPlayerEvent) }
        scope.launch { controller.state.map { it.copy(source = null) }.distinctUntilChanged().collect { state -> current?.let { reports.onState(it, state) } } }
        scope.launch { snapshotFlow { TabStore.session }.collect { it?.let(::onTabs) } }
        // A new core knows no pages, so the ones that are open open again.
        scope.launch {
            Core.state.collect { state ->
                when (state) {
                    is Core.State.Starting -> {
                        closedSessions.clear()
                        for (handle in handles.values) {
                            handle.session.value = null
                            val hadEnded = current === handle && controller.state.value.phase == Phase.ENDED
                            if (handle.load != null && handle.restart == null) handle.restart = if (hadEnded) WatchHandle.Restart.HadEnded else WatchHandle.Restart.GoesOn
                        }
                    }
                    is Core.State.Ready -> handles.values.filter { it.session.value == null && it.route.isNotEmpty() }.forEach(::reopen)
                    is Core.State.Failed -> {}
                }
            }
        }
        Effects.playInBackground = ::playInBackground
        PlayerStage.start(context, controller)
    }

    // Pages

    /**
     * Opens the player page of a tab, or shows another route in the one it has.
     *
     * @param area `watch`, or what the core calls another page that plays media, see [WatchHandle.area]
     */
    suspend fun open(tabId: String, route: Route, isIncognito: Boolean, area: String = "watch"): WatchHandle {
        val isUnseen = TabStore.takeUnseen(tabId)
        handles[tabId]?.takeIf { it.area != area || it.mountRevision != TabStore.session?.tab(tabId)?.mountRevision }?.let { close(tabId) }
        val handle = handles.getOrPut(tabId) { WatchHandle(tabId, area, scope) }
        val background = when {
            backgroundRoute == route.fullPath -> "audio"
            // The page is open now, so its next videos play with their picture again.
            handle.isBackgroundSession -> ""
            else -> null
        }
        backgroundRoute = null
        // The core takes a moment to let go of the video.
        val changesVideo = handle.session.value != null && route.path != Route(handle.route).path
        if (changesVideo) {
            if (current === handle) controller.halt()
            handle.load = null
            handle.hasFailed = false
        }
        val isNew = handle.session.value == null && handle.load == null
        if (changesVideo) handle.isUnseen = false else if (isUnseen && isNew) handle.isUnseen = true
        val opensVideo = changesVideo || isNew
        val plays = playsWhenOpened(tabId, route) && (!handle.isUnseen || Settings.get("autoplayVideosOpenedInBackground", true))
        if (opensVideo && (background == "audio" || plays)) {
            // The route stands in for a title that nobody knows yet.
            expect(handle, MediaInfo(title = TabStore.session?.tab(tabId)?.entry?.title?.takeIf { it != route.fullPath }.orEmpty()))
        }
        handle.isBackgroundSession = background == "audio"
        handle.isDetached = false
        handle.isMinimizing = false
        // The core takes the timestamp off the address once it has used it, but not off the history of a tab that has
        // left the page by then. The video goes on where it is when the tab comes back, or the core restarts.
        val isSamePage = route.fullPath == handle.openedRoute && route.path == Route(handle.route).path
        handle.openedRoute = route.fullPath
        // Previous can go back to the video that the tab showed before.
        val previousRoute = TabStore.session?.tab(tabId)?.let { tab -> tab.history.getOrNull(tab.historyIndex - 1)?.route }
        openInCore(handle, if (isSamePage) handle.route else route.fullPath, isIncognito, background, previousRoute = previousRoute)
        return handle
    }

    /** Whether the video of a page that opens in this tab plays without being asked, see `autoplay` in src/nativeCore/watch/player.js. */
    private fun playsWhenOpened(tabId: String, route: Route): Boolean {
        val isShort = route.query["short"] == "true" && Settings.get("useCustomShortsPlayer", true)
        return TabStore.session?.activeTabId == tabId && (isShort || Settings.get("autoplayVideos", true))
    }

    /** The video of a page plays once it has loaded, also if the viewer leaves the app before that. */
    private fun expect(handle: WatchHandle, info: MediaInfo) {
        handle.startsPaused = false
        controller.expect(handle.coming, info)
    }

    fun handle(tabId: String): WatchHandle? = handles[tabId]

    /** The page of the tab came on screen, or left it. */
    fun setPresented(tabId: String, presented: Boolean) {
        val handle = handles[tabId] ?: return
        if (handle.isPresented == presented) return
        handle.isPresented = presented
        if (presented) offerPlayer(handle)
    }

    /** Ends the page of a tab and its playback. */
    fun close(tabId: String) {
        val handle = handles.remove(tabId) ?: return
        if (current === handle) {
            reports.report(handle, currentPlayerId, "state")
            CastController.get(application).stop(resumes = false)
            giveUpPlayer(handle)
        }
        handle.session.value?.let(closedSessions::add)
        handle.model.stop()
        if (handle.model.isShorts) ShortsFeed.Frames.clear()
        handle.action("close")
        controller.stopExpecting(handle.coming)
    }

    /** The viewer closed the app, which ends every video. */
    fun closeAll() = handles.keys.toList().forEach(::close)

    private suspend fun openInCore(handle: WatchHandle, route: String, isIncognito: Boolean, background: String?, title: String? = null, previousRoute: String? = null) {
        handle.route = route
        handle.model.start()
        handle.isTabShown = TabStore.session?.activeTabId == handle.tabId
        handle.toldDetached = handle.isDetached
        val input = OpenInput(
            handle.tabId, route, title, presented = handle.isTabShown == true, detached = handle.isDetached, incognito = isIncognito, background = background, previousRoute = previousRoute,
            openedInBackground = handle.isUnseen,
        )
        Core.awaitReady()
        // The core opens the page also when the viewer leaves it meanwhile, and then has to close it.
        withContext(NonCancellable) {
            val opened = Core.call<OpenInput, Opened>("${handle.area}.open", input)
            if (handles[handle.tabId] === handle) {
                handle.session.value = opened.sessionId
                setTabPresented(handle, TabStore.session?.activeTabId == handle.tabId)
            }
            // A page that the tab has opened since then is the same one in the core.
            else if (handles[handle.tabId] == null) Core.launch("${handle.area}.close", Session(opened.sessionId))
        }
        currentCoroutineContext().ensureActive()
    }

    private fun reopen(handle: WatchHandle) {
        scope.launch {
            try {
                openInCore(handle, handle.route, TabStore.session?.tab(handle.tabId)?.isIncognito == true, "audio".takeIf { handle.isBackgroundSession })
            } catch (error: CoreException) {
                Log.w(TAG, "The page of ${handle.tabId} did not open again: ${error.message}")
                controller.stopExpecting(handle.coming)
            }
        }
    }

    /** Plays the sound of a video in the mini player, while the tab stays on its page. */
    private fun playInBackground(route: Route, preview: PagePreview) {
        val tab = TabStore.active ?: return
        if (isPlayerRoute(tab.entry.route)) {
            // Its page is open, so it shows the video, which still starts with sound only.
            backgroundRoute = route.fullPath
            if (route.fullPath != tab.entry.route) {
                TabStore.open(route.fullPath, preview, tabId = tab.id)
                return
            }
            // The tab stays as it is, so nothing else opens the page again.
            handles[tab.id]?.let(::takePlayer)
            scope.launch {
                try {
                    open(tab.id, route, tab.isIncognito)
                } catch (error: CoreException) {
                    Effects.report(error)
                }
            }
            return
        }
        // A video that failed has nothing to go on with, so a new page loads it again.
        handles[tab.id]?.takeIf { it.area != "watch" || it.hasFailed }?.let { close(tab.id) }
        val handle = handles.getOrPut(tab.id) { WatchHandle(tab.id, "watch", scope) }
        val isSameVideo = handle.load != null && Route(handle.route).path == route.path
        handle.isBackgroundSession = true
        if (!isSameVideo) {
            updateEntry(handle, route.fullPath, preview.title)
            return openDetached(handle, route.fullPath, preview, tab.isIncognito)
        }
        handle.isDetached = true
        // First, as the core then goes on with the sound only, and its commands reach just the page that has the player.
        takePlayer(handle)
        scope.launch {
            try {
                openInCore(handle, handle.route, tab.isIncognito, "audio", preview.title)
            } catch (error: CoreException) {
                Effects.report(error)
            }
        }
    }

    /** Loads a video in the mini player. */
    private fun openDetached(handle: WatchHandle, route: String, preview: PagePreview, isIncognito: Boolean) {
        handle.isDetached = true
        // The viewer may put the phone away before it has loaded.
        expect(handle, MediaInfo(title = preview.title.orEmpty(), artworkUrl = preview.thumbnail))
        scope.launch {
            try {
                openInCore(handle, route, isIncognito, "audio".takeIf { handle.isBackgroundSession }, preview.title)
            } catch (error: CoreException) {
                controller.stopExpecting(handle.coming)
                Effects.report(error)
            }
        }
    }

    /** The page of the tab's history that plays in the mini player goes on with another video, to which Back then leads. */
    private fun updateEntry(handle: WatchHandle, route: String, title: String?) {
        handle.entryKey?.let { TabStore.updateEntry(handle.tabId, it, route, title) }
    }

    /** Whether the tab on screen is the one of the page, and shows it. */
    internal fun isPageOpen(handle: WatchHandle): Boolean = TabStore.session?.let { it.activeTabId == handle.tabId && it.tab(handle.tabId)?.entry?.route?.let(::isPlayerRoute) == true } == true

    private fun isPlayerRoute(route: String) = Route(route).path.let { it.startsWith("/watch/") || it == "/external-media" }

    /** Follows the tabs: what is closed ends, and what leaves its page goes on in the mini player or ends. */
    private fun onTabs(session: TabSession) {
        for (handle in handles.values.toList()) {
            val tab = session.tab(handle.tabId)
            if (tab == null || tab.isUnloaded || tab.mountRevision != handle.mountRevision) {
                close(handle.tabId)
                continue
            }
            if (isPlayerRoute(tab.entry.route)) {
                handle.isDetached = false
                handle.entryKey = tab.entry.key
            } else if (!handle.isDetached) {
                if (goesOnWithoutPage(handle)) handle.isDetached = true else close(handle.tabId)
            }
            setTabPresented(handle, session.activeTabId == handle.tabId)
        }
        // A regular tab that replaces the last one takes over its ID, and a hidden tab is still open.
        for (tabId in incognitoTabs.filterNot { session.tab(it)?.isIncognito ?: (it in TabStore.hiddenTabIds) }) {
            incognitoTabs.remove(tabId)
            controller.forgetIncognitoSeekHistories(tabId)
        }
    }

    /** A page whose video is unavailable or still loads has no player to go on with. */
    private fun goesOnWithoutPage(handle: WatchHandle): Boolean =
        current === handle && handle.load != null && (handle.isMinimizing || Settings.get("keepPlayingOnNavigation", true)) && !Settings.get("tvLayout", false)

    private fun setTabPresented(handle: WatchHandle, presented: Boolean) {
        // Until the page has opened, there is nobody to tell.
        if (handle.session.value == null || handle.isTabShown == presented && handle.toldDetached == handle.isDetached) return
        handle.isTabShown = presented
        handle.toldDetached = handle.isDetached
        handle.action("presented", buildJsonObject {
            put("presented", presented)
            put("detached", handle.isDetached)
        })
    }

    /** The mini player's Close button: the video ends where it is. */
    fun dismiss(handle: WatchHandle) {
        if (handle.isDetached) close(handle.tabId)
        else {
            controller.pause()
            PlayerStage.isMiniHidden = true
        }
    }

    /** Shows the page of a video again that plays in the mini player. */
    fun returnToPage(handle: WatchHandle) {
        val session = TabStore.session ?: return
        val (tab, entry) = entryToReturnTo(handle) ?: return
        if (session.activeTabId != tab.id) TabStore.activate(tab.id)
        when {
            !handle.isDetached -> {}
            // Going back to the page keeps the history as it was.
            entry in tab.history -> TabStore.go(tab.id, 1)
            else -> TabStore.open(entry, tab.id)
        }
    }

    /** The page that [returnToPage] shows, which its tab can still have to open. */
    internal fun entryToReturnTo(handle: WatchHandle): Pair<Tab, HistoryEntry>? {
        val tab = TabStore.session?.tab(handle.tabId) ?: return null
        if (!handle.isDetached) return tab to tab.entry
        val next = tab.history.getOrNull(tab.historyIndex + 1)?.takeIf { Route(it.route).path == Route(handle.route).path }
        val opened = PlayerSlot.pageAhead?.entry?.takeIf { it.route == handle.route }
        return tab to (next ?: opened ?: HistoryEntry(handle.route, handle.model.page.title.ifEmpty { handle.route }))
    }

    /** Where a video goes on in the mini player if no other page came before its own. */
    internal const val PAGE_BELOW = "/subscriptions"

    /** Whether the page before the one of the video shows once that is docked. Another video there would take its place. */
    internal fun returnsWhenMinimized(handle: WatchHandle): Boolean =
        TabStore.session?.tab(handle.tabId)?.let { tab -> tab.history.getOrNull(tab.historyIndex - 1) }?.let { !isPlayerRoute(it.route) } == true

    /** Whether Back leaves the video in the mini player. */
    internal fun docksWithBack(handle: WatchHandle): Boolean = goesOnWithoutPage(handle) && returnsWhenMinimized(handle)

    /** Leaves the page for the one before it, while the video goes on. */
    fun minimize(handle: WatchHandle) {
        val tab = TabStore.session?.tab(handle.tabId) ?: return
        handle.isMinimizing = true
        if (returnsWhenMinimized(handle)) TabStore.go(tab.id, -1) else TabStore.open(PlayerSlot.pageBelow ?: entryFor(PAGE_BELOW), tab.id)
        handle.isMinimizing = false
    }

    /**
     * Back on a television, which leaves all videos that played one after
     * another for the page that the first of them opened from.
     */
    fun leave(handle: WatchHandle) {
        val tab = TabStore.session?.tab(handle.tabId) ?: return
        val index = (tab.historyIndex - 1 downTo 0).firstOrNull { !isPlayerRoute(tab.history[it].route) }
        if (index != null) TabStore.go(tab.id, index - tab.historyIndex) else TabStore.replace(tab.id, TabStore.landingPage)
    }

    // Who has the player

    /** Gives a page that shows the player, unless another tab still plays. Only a video that starts by itself takes it from that one. */
    private fun offerPlayer(handle: WatchHandle) {
        val load = handle.load ?: return
        if (current === handle) return
        val isBusy = current != null && controller.state.value.isPlaybackIntended
        val isShown = handle.isPresented || handle.isDetached
        if (isShown && (handle.startsByItself || !isBusy)) return take(handle, load, play = null)
        handle.waits = true
        // The page of the tab on screen can still be about to show. Ending the service now would also end the one that its video starts.
        if (!isShown && handle.isTabShown == true) return
        handle.startsByItself = false
        controller.stopExpecting(handle.coming)
    }

    /** The viewer wants to play the video of this page, which takes the player from another one. */
    fun takePlayer(handle: WatchHandle) {
        if (current === handle) controller.play() else handle.load?.let { take(handle, it, play = true) }
    }

    /** Without the speed of a hold, whose end no longer reaches the player that goes on from here. */
    private fun saveCurrent(): SavedPlayback? {
        current?.model?.seeking?.releaseSpeed()
        return controller.save()
    }

    private fun take(handle: WatchHandle, load: WatchHandle.Load, play: Boolean?) {
        // A core that restarts first has to say again how to play the video.
        if (handle.session.value == null) {
            handle.takes = handle.takes == true || play == true
            return
        }
        val previous = current
        if (previous != null && previous !== handle) {
            previous.saved = saveCurrent()
            controller.pause()
            reports.report(previous, currentPlayerId, "pause")
            previous.waits = true
        }
        handle.waits = false
        handle.startsByItself = false
        val saved = handle.saved
        handle.saved = null
        load(handle, load, saved, play)
    }

    // From the core

    private fun onEvent(name: String, data: JsonObject) {
        val dot = name.indexOf('.')
        if (dot < 0) return
        val sessionId = data.text("sessionId")
        // One that still closes must not reach the page that its tab has opened since.
        if (sessionId in closedSessions) return
        val handle = handles.values.find { it.area == name.substring(0, dot) && (it.session.value == sessionId && sessionId != null || it.tabId == data.text("tabId")) } ?: return
        when (name.substring(dot + 1)) {
            "player" -> onCommand(handle, sessionId ?: return, data)
            "title" -> data.text("title")?.let { title ->
                val tab = TabStore.session?.tab(handle.tabId) ?: return
                val entry = if (handle.isDetached) tab.history.find { it.key == handle.entryKey } else tab.entry
                // The tab can have gone on to another page by the time this arrives.
                if (entry != null && data.text("route")?.let { Route(it).path == Route(entry.route).path } != false) TabStore.setTitle(tab.id, entry.key, title)
            }
            "navigate" -> navigate(handle, data)
            "leave" -> leave(handle)
            "expectsVideo" -> {
                if (data["expected"]?.jsonPrimitive?.booleanOrNull != true) controller.stopExpecting(handle.coming)
                else if (!controller.isExpecting(handle.coming)) expect(handle, if (current === handle) controller.state.value.info else handle.model.info)
            }
            "failed" -> onFailed(handle, data)
            "stopCasting" -> if (current === handle) CastController.get(application).stop(resumes = false)
        }
    }

    /** The page says why its video cannot play. One behind another page has to say it in a message, which leads to it. */
    private fun onFailed(handle: WatchHandle, data: JsonObject) {
        handle.hasFailed = true
        closeFailed(handle)
        if (!handle.isDetached) return
        val route = handle.route
        ShellOverlays.toast(Toast(data.text("message").orEmpty(), data.text("icon") ?: "circle-exclamation", durationMs = FAILURE_MS, isImportant = true) {
            // Another video may have replaced it meanwhile.
            if (handles[handle.tabId] === handle && handle.isDetached && handle.route == route) returnToPage(handle)
        })
    }

    /** Ends the video that the mini player shows once its page has none, and one that the page showed before the one that failed. */
    private fun closeFailed(handle: WatchHandle) {
        if (current !== handle || !handle.hasFailed || handle.load != null) return
        if (!handle.isDetached && controller.state.value.videoId == Route(handle.route).segments.getOrNull(1)) return
        giveUpPlayer(handle)
    }

    private fun giveUpPlayer(handle: WatchHandle) {
        current = null
        reports.stop()
        controller.close()
    }

    /** Videos that probably open next, or whose link a finger is on. See src/nativeCore/watch/mediaPrefixCache.js. */
    private fun prefetch(name: String, data: JsonElement) = when (name) {
        "prefetch.media" -> controller.prefetch(Core.json.decodeFromJsonElement(data))
        "prefetch.intent" -> controller.prefetchOnly((data as JsonObject).text("videoId").orEmpty())
        "prefetch.clear" -> controller.forgetPrefetched()
        else -> {}
    }

    /** Videos that leave the watch history take the places that the viewer left in them along. */
    private fun forgetSeekHistory(name: String, data: JsonElement) = when (name) {
        "seekHistory.forget" -> controller.forgetSeekHistories(Core.json.decodeFromJsonElement<VideoIds>(data).videoIds)
        "seekHistory.clear" -> controller.clearSeekHistories()
        else -> {}
    }

    @Serializable
    private class VideoIds(val videoIds: List<String>)

    private fun navigate(handle: WatchHandle, data: JsonObject) {
        val route = data.text("route")
        if (route != null && data["samePage"]?.jsonPrimitive?.booleanOrNull == true) handle.route = route
        val isInPlace = data["samePage"]?.jsonPrimitive?.booleanOrNull == true
        // A video in the mini player goes on to the next one in place, so the tab stays on the page it shows. Only
        // media of other sites opens its page, see `watchRouter` in TabWatchContent.vue.
        if (handle.isDetached && route != null && Route(route).path.startsWith("/watch/")) {
            updateEntry(handle, route, data.text("title"))
            if (!isInPlace) replaceDetached(handle, route, PagePreview(data.text("title")))
            return
        }
        when (data.text("kind")) {
            "back" -> TabStore.go(handle.tabId, -1)
            "replace" -> if (route != null) TabStore.replace(handle.tabId, route, data.text("title"), data.text("replacesPath"))
            else -> if (route != null) TabStore.open(route, data.text("title")?.let(::PagePreview), handle.tabId)
        }
        // YouTube videos and other media play in different pages, and no page opens by itself while the app is hidden.
        val opened = TabStore.session?.tab(handle.tabId)?.takeIf { !isInPlace && !isAppVisible.value && isPlayerRoute(it.entry.route) } ?: return
        scope.launch {
            try {
                open(handle.tabId, Route(opened.entry.route), opened.isIncognito)
            } catch (error: CoreException) {
                Log.w(TAG, "The next page of ${handle.tabId} did not open: ${error.message}")
            }
        }
    }

    /** YouTube videos and other media play in different pages, of which the mini player gets the next one. */
    private fun replaceDetached(previous: WatchHandle, route: String, preview: PagePreview) {
        val next = WatchHandle(previous.tabId, "watch", scope)
        next.isBackgroundSession = previous.isBackgroundSession
        next.entryKey = previous.entryKey
        // Before the other one closes, as Android starts no playback service again once the app is hidden.
        openDetached(next, route, preview, TabStore.session?.tab(previous.tabId)?.isIncognito == true)
        close(previous.tabId)
        handles[next.tabId] = next
    }

    private fun onCommand(handle: WatchHandle, sessionId: String, data: JsonObject) {
        val playerId = data["playerId"]?.jsonPrimitive?.intOrNull ?: return
        val command = data.text("command")
        if (command == "load") {
            // The page can start before the answer that names it. One that closes still sends other commands.
            handle.session.value = sessionId
            onLoadCommand(handle, WatchHandle.Load(playerId, data))
            return
        }
        if (command == "release" && handle.load?.playerId == playerId) handle.load = null
        if (current !== handle || playerId != currentPlayerId) return
        val position = data["position"]?.jsonPrimitive?.doubleOrNull
        when (command) {
            "play" -> controller.play()
            "pause" -> controller.pause()
            "retry" -> controller.retry()
            "seek" -> if (position != null) {
                handle.model.endsHere = false
                controller.seekTo(position, byViewer = data["recordSeek"]?.jsonPrimitive?.booleanOrNull == true)
            }
            // Another video or stream of the page loads, and plays by itself.
            "release" -> {
                reports.stop()
                controller.halt()
                closeFailed(handle)
            }
            "showEndScreen" -> {
                // The viewer can have started the video over before the page heard of its end.
                if (controller.state.value.let { it.isPlaybackIntended && it.phase != Phase.ENDED }) return
                controller.pause()
                handle.model.endsHere = true
            }
            "dockPanel" -> PlayerStage.docks.set(data.text("panel") ?: return, data["open"]?.jsonPrimitive?.booleanOrNull == true)
            "copyTimestamp" -> if (position != null) TimestampNotes.copyLink(handle.model, position)
            "toggleChapterLoop" -> data["index"]?.jsonPrimitive?.intOrNull?.let(handle.model::toggleChapterLoop)
            "previewSegment" -> handle.model.sponsorBlock.preview(data.number("startTime") ?: return, data.number("endTime") ?: return, data["mute"]?.jsonPrimitive?.booleanOrNull == true)
            "muteSegment" -> handle.model.sponsorBlock.muteNow(data.text("uuid") ?: return, data.number("startTime") ?: return, data.number("endTime") ?: return)
            else -> Log.w(TAG, "Unknown command $command")
        }
    }

    private fun onLoadCommand(handle: WatchHandle, load: WatchHandle.Load) {
        val isSameVideo = handle.load?.videoId == load.videoId
        val restart = handle.restart.takeIf { isSameVideo }
        val takes = handle.takes
        handle.restart = null
        handle.takes = null
        handle.load = load
        handle.isUnseen = false
        handle.hasFailed = false
        if (!isSameVideo) handle.hasPlayed = false
        if (restart != null && handle.hasPlayed) reports.reportRestored(handle, load.playerId)
        if (current === handle) return when (restart) {
            WatchHandle.Restart.GoesOn -> load(handle, load, saved = saveCurrent(), play = controller.state.value.isPlaybackIntended)
            WatchHandle.Restart.HadEnded -> load(handle, load, saved = null, play = false)
            null -> load(handle, load, saved = null, play = null)
        }
        if (restart != null) {
            // It still waits for the player where it was, unless the viewer came back to it meanwhile.
            if (takes != null) take(handle, load, play = takes.takeIf { it })
            return
        }
        handle.saved = null
        handle.startsByItself = load.command["autoplay"]?.jsonPrimitive?.booleanOrNull != false
        offerPlayer(handle)
    }

    private fun load(handle: WatchHandle, load: WatchHandle.Load, saved: SavedPlayback?, play: Boolean?) {
        val sessionId = handle.session.value ?: return
        val command = load.command
        val source = read(command) ?: return
        val key = "$sessionId/${load.playerId}"
        val previousKey = controller.state.value.key
        val isReplacement = command["replacesSource"]?.jsonPrimitive?.booleanOrNull == true && previousKey == key && saved == null
        val videoId = command.text("videoId").orEmpty()
        val sameVideo = current === handle && controller.state.value.videoId == videoId
        // A player that replaces a failed one goes on like it.
        val kept = saved ?: if (sameVideo && command["handoff"] is JsonObject) saveCurrent() else null
        val audio = Core.json.decodeFromJsonElement<AudioInput>(command["audio"]?.takeIf { it !is JsonNull } ?: JsonObject(emptyMap()))
        val picked = audio.picked?.let { PickedAudio(it.label, it.language) }
        // The core only knows the track, and not in which channels the viewer picked it.
        val before = if (sameVideo && picked != null) controller.save()?.audio?.picked?.takeIf { it.label == picked.label && it.language == picked.language } else null
        val choice = AudioChoice(before ?: picked, audio.channelLanguage, audio.dubLanguages, audio.stableVolume)
        val mints = (command["sabrData"] as? JsonObject)?.get("canMintPoToken")?.jsonPrimitive?.booleanOrNull == true
        val mintPoToken: PoTokenMinter? = if (mints) ({ Core.call<Session, Token>("${handle.area}.sabrToken", Session(sessionId)).poToken }) else null
        val format = when (command.text("format")) {
            "audio" -> PlaybackFormat.AUDIO
            "legacy" -> PlaybackFormat.LEGACY
            else -> PlaybackFormat.DASH
        }
        // The new player starts without a repeated part, which would forget its chapter.
        val loopedChapter = handle.model.loopedChapter
        current = handle
        currentPlayerId = load.playerId
        PlayerStage.isMiniHidden = false
        val starts = command["autoplay"]?.jsonPrimitive?.booleanOrNull != false && !handle.startsPaused
        handle.startsPaused = false
        if (isReplacement) {
            controller.replaceSource(source, format, choice, mintPoToken)
            if (starts) controller.play()
        } else {
            val isIncognito = TabStore.session?.tab(handle.tabId)?.isIncognito == true
            if (isIncognito) incognitoTabs += handle.tabId
            controller.load(
                PlaybackRequest(
                    key = key,
                    videoId = videoId,
                    source = source,
                    info = source.title?.takeIf(String::isNotEmpty)?.let { MediaInfo(title = it) } ?: controller.infoOf(handle.coming) ?: MediaInfo(),
                    format = format,
                    startSeconds = saved?.positionSeconds ?: command.number("startTime"),
                    playWhenReady = play ?: if (saved != null) false else starts,
                    speed = saved?.speed ?: command.number("playbackRate")?.toFloat() ?: 1f,
                    quality = saved?.quality ?: command.text("videoQuality") ?: "1080",
                    audio = saved?.audio ?: choice,
                    mintPoToken = mintPoToken,
                    seekHistoryKey = if (isIncognito) SeekHistories.incognitoKey(handle.tabId, videoId) else videoId,
                ),
            )
            handle.model.onLoading(keepsSpeed = kept != null || (command["handoff"] as? JsonObject)?.number("playbackRate") != null)
            if (kept != null) {
                controller.restore(kept.copy(key = key))
                handle.model.keepLoopedChapter(loopedChapter)
            }
            if (saved != null) handle.model.resume()
        }
        reports.start(handle, load.playerId)
    }

    private fun read(command: JsonObject): PlaybackSource? = try {
        Core.json.decodeFromJsonElement<PlaybackSource>(command)
    } catch (error: IllegalArgumentException) {
        Log.e(TAG, "The core sent a source that the player cannot read", error)
        null
    }

    // To the core

    private fun onPlayerEvent(event: PlayerEvent) {
        val handle = current ?: return
        val model = handle.model
        if (event.key != controller.state.value.key) return
        reports.onEvent(handle, currentPlayerId, event)
        when (event) {
            is PlayerEvent.Loaded -> {
                model.captions.setStream(controller.state.value)
                model.useNormalSpeedForMusic()
            }
            is PlayerEvent.Repeated -> model.repeats++
            is PlayerEvent.ViewerSeek -> model.endsHere = false
            is PlayerEvent.SkipRequested -> skip(handle, event.toNext)
            is PlayerEvent.MarkerRequested -> TimestampNotes.addMarker(model)
            is PlayerEvent.SleepTimerExpired -> ShellOverlays.toast(Toast(t("Video.Player.Sleep Timer.Timer ended"), "clock"))
            else -> {}
        }
    }

    fun skip(handle: WatchHandle, toNext: Boolean) = handle.action(if (toNext) "skipNext" else "skipPrevious")

    /** Tells the page about something that only the interface knows. */
    fun report(handle: WatchHandle, name: String, data: JsonObject? = null) {
        if (current === handle) reports.report(handle, currentPlayerId, name, data)
    }

    /** Android can end the app at any time once it is hidden. */
    private fun saveProgress() {
        if (handles.isEmpty()) return
        current?.let { reports.report(it, currentPlayerId, "timeupdate".takeIf { controller.state.value.isPlaying } ?: "state") }
        for (area in handles.values.map(WatchHandle::area).distinct()) Core.launch("$area.flush", JsonObject(emptyMap()))
    }

    private const val FAILURE_MS = 7000L

    private fun JsonObject.text(name: String): String? = (this[name] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.number(name: String): Double? = (this[name] as? JsonPrimitive)?.doubleOrNull

    @Serializable
    private class OpenInput(
        val tabId: String, val route: String, val title: String?, val presented: Boolean, val detached: Boolean, val incognito: Boolean, val background: String?,
        val previousRoute: String?, val openedInBackground: Boolean,
    )
    @Serializable private class Opened(val sessionId: String)
    @Serializable private class Session(val sessionId: String)
    @Serializable private class Token(val poToken: String? = null)
    @Serializable
    private class AudioInput(val picked: Picked? = null, val channelLanguage: String? = null, val dubLanguages: List<String>? = null, val stableVolume: Boolean = false) {
        @Serializable class Picked(val label: String? = null, val language: String? = null)
    }
}
