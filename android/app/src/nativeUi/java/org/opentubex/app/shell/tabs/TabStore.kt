package org.opentubex.app.shell.tabs

import android.content.Context
import android.os.SystemClock
import android.util.Log
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.encodeToJsonElement
import org.opentubex.app.BuildConfig
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.CoreTransport
import org.opentubex.app.core.Settings
import org.opentubex.app.shell.AvatarInput
import org.opentubex.app.shell.BackgroundPageInput
import org.opentubex.app.shell.CoreHistoryEntry
import org.opentubex.app.shell.CoreSavedTabs
import org.opentubex.app.shell.CoreTab
import org.opentubex.app.shell.CoreTabs
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.PathInput
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.TabRouteInput
import org.opentubex.app.shell.pages.PageStates

private const val TAG = "Tabs"
private const val SAVE_DELAY_MS = 250L
private const val PUBLISH_DELAY_MS = 100L
/** Pages around the current one that show again without loading. */
private const val KEPT_PAGES = 4

/** Paths that older versions had pages for, and that restored and synced tabs can still hold. */
private val REMOVED_PAGES = setOf("/", "/removed-videos", "/settings", "/settings/profile", "/downloads", "/about")
private val YT_DLP_PAGES = setOf("/external-media", "/external-channel", "/external-playlist", "/external-category", "/twitch")

/** Tabs that turning tabs off hid, until they are turned on again. */
private class HiddenTabs(val session: TabSession, val activationHistory: List<String>)

/**
 * The app's tabs and the pages in them, for the life of the process. Follows
 * the rules of src/renderer/tabs/CapacitorTabService.js. Main thread only.
 */
object TabStore {
    internal val scope: CoroutineScope = MainScope()
    private var file: SavedTabsFile? = null
    private val writing = Mutex()
    private var saving: Job? = null
    /** The tabs changed since they were last read for the file. */
    private var hasUnsaved = false
    private var writtenTabs: SavedTabs? = null
    /** What [updatedAt] is the date of. */
    private var datedTabs: SavedTabs? = null
    private var updatedAt = System.currentTimeMillis()
    private var syncSessionId = "mobile"
    private var activationHistory = emptyList<String>()
    private var hidden: HiddenTabs? by mutableStateOf(null)
    private val presentedAt = HashMap<String, Long>()

    /** Null until the saved tabs are known. */
    var session: TabSession? by mutableStateOf(null)
        private set

    /**
     * The keys of pages that came into a hidden tab, and that did not show yet. The WebView interface loads them there,
     * so whether their videos start is a setting of its own.
     */
    private val unseenPages = HashSet<String>()

    val tabsEnabled: Boolean by derivedStateOf { !Settings.get("tvLayout", false) && Settings.get("enableMobileTabs", true) }
    val landingPage: String get() = "/" + Settings.get("landingPage", "home")
    val active: Tab? get() = session?.active

    private val loadedTabs get() = (session?.tabs.orEmpty() + hidden?.session?.tabs.orEmpty()).filterNot(Tab::isUnloaded)

    /** The tabs that come back once tabs are turned on again. */
    val hiddenTabIds: List<String> get() = hidden?.session?.tabs.orEmpty().map(Tab::id)

    /** The keys of all pages that can show again. */
    val liveKeys: Set<String> get() = loadedTabs.flatMapTo(HashSet()) { tab -> tab.history.map(HistoryEntry::key) }

    /** The keys of the pages that a few steps back or forward lead to, which keep what they loaded. */
    val keysNearCurrent: Set<String>
        get() = loadedTabs.flatMapTo(HashSet()) { tab ->
            tab.history.subList((tab.historyIndex - KEPT_PAGES).coerceAtLeast(0), (tab.historyIndex + KEPT_PAGES + 1).coerceAtMost(tab.history.size)).map(HistoryEntry::key)
        }

    /** Called once per process, after the last known settings were read. */
    fun start(context: Context) {
        val saved = SavedTabsFile(File(context.noBackupFilesDir, "native-ui-tabs.json")).also { file = it }.read()
        if (saved != null) restore(saved)
        val started = session.takeIf { saved != null }
        scope.launch { importAndPublish(saved, started) }
        scope.launch { snapshotFlow { tabsEnabled }.collect { enabled -> if (session != null) { if (enabled) showHidden() else hideOthers() } } }
        scope.launch { snapshotFlow { Settings.get("rememberTabNavigationHistory", false) }.collect { scheduleSave() } }
    }

    /**
     * The tabs that the WebView interface saved, null when it saved none. A page of
     * the core that ends says nothing about that, and starting without the tabs then
     * would lose them for good.
     */
    private suspend fun webViewTabs(): SavedTabs? {
        while (true) {
            Core.awaitReady()
            try {
                return Core.call<JsonElement>("shell.savedTabs").takeUnless { it is JsonNull }?.let(::parseWebViewTabs)
            } catch (error: CoreException) {
                Log.e(TAG, "Failed to read the tabs of the WebView interface", error)
                // The next page has them too.
                if (!error.isRestart) return null
            }
        }
    }

    private suspend fun importAndPublish(saved: SavedTabs?, started: TabSession?) {
        // The WebView interface has the newer tabs before the first start of this one, and when the user went back to it since.
        val imported = webViewTabs()
        if (saved == null || (imported != null && imported.updatedAt > saved.updatedAt)) {
            val shown = session
            restore(imported)
            if (started != null && shown != null) keepUsed(shown, started)
        }
        var kept: SavedTabs? = null
        // Again for every core, as a new one knows no tabs.
        Core.state.collectLatest { state ->
            if (state !is Core.State.Ready) return@collectLatest
            var isFirst = true
            // One at a time, so that a slow answer never lets an older state win.
            snapshotFlow { session to Settings.get("rememberTabNavigationHistory", false) }.conflate().collect {
                if (!isFirst) delay(PUBLISH_DELAY_MS)
                isFirst = false
                val current = savedTabs() ?: return@collect
                val tabs = session?.toCore() ?: return@collect
                try {
                    withContext(Dispatchers.Default) {
                        CoreTransport.call("shell.setTabs", Core.json.encodeToJsonElement(tabs))
                        if (current != kept) CoreTransport.call("shell.saveTabs", Core.json.encodeToJsonElement(current.toCore()))
                    }
                    kept = current
                } catch (error: CoreException) {
                    Log.w(TAG, "Failed to pass the tabs on: ${error.message}")
                }
            }
        }
    }

    /** Keeps the pages that opened while the core started, such as from a link, next to the tabs that replace the ones on screen. */
    private fun keepUsed(shown: TabSession, started: TabSession) {
        for (tab in shown.tabs) {
            val before = started.tab(tab.id)?.entry
            // A page that replaces its own route, such as for a filter, keeps its key.
            if (before != null && before.key == tab.entry.key && before.route == tab.entry.route) continue
            val isActive = tab.id == shown.activeTabId
            change { current ->
                when {
                    current.tab(tab.id) != null -> current.updating(tab.id) { tab }.let { if (isActive) it.activating(tab.id) else it }
                    tabsEnabled -> current.adding(tab, isActive)
                    else -> current.updating(current.activeTabId) { tab.copy(id = it.id, isPinned = it.isPinned) }
                }
            }
        }
    }

    suspend fun awaitReady() {
        snapshotFlow { session }.first { it != null }
    }

    private fun restore(saved: SavedTabs?) {
        hidden = null
        activationHistory = emptyList()
        presentedAt.clear()
        val behavior = Settings.get("startupBehavior", "loadLastActiveTab")
        val kept = saved.takeUnless { behavior == "emptySession" }
        updatedAt = kept?.updatedAt?.takeIf { it > 0 } ?: System.currentTimeMillis()
        syncSessionId = saved?.syncSessionId ?: syncSessionId
        val rememberHistory = Settings.get("rememberTabNavigationHistory", false)
        var next = restoreSession(kept?.session, landingPage, rememberHistory)
        next = next.copy(tabs = next.tabs.map { tab ->
            tab.copy(history = tab.history.mapIndexed { index, entry -> if (index == tab.historyIndex) entry else entry.copy(route = resolve(entry.route)) })
        })
        if (behavior == "loadLandingPage") next = next.showingLandingPage()
        if (!tabsEnabled) next = hide(next)
        for (tab in next.tabs) {
            next = when {
                tab.id == next.activeTabId || behavior == "loadAllTabs" -> next.loading(tab.id)
                behavior != "restoreTabLoadState" -> next.unloading(tab.id)
                else -> next
            }
        }
        // Every page loads anew.
        session = null
        commit(next)
        // Starting changes nothing. With a new date, the tabs would win over newer ones that the core still has to read.
        datedTabs = if (kept == null) null else undatedTabs()
    }

    private fun TabSession.showingLandingPage(): TabSession {
        val shown = tabs.find { it.route.path == landingPage }
        if (shown != null) return activating(shown.id)
        if (tabsEnabled) return adding(createTab(landingPage))
        // Hidden tabs would pile up if every start added one.
        return updating(activeTabId) { tab ->
            createTab(landingPage, id = tab.id).copy(isPinned = tab.isPinned, placementOpenerTabId = tab.placementOpenerTabId)
        }
    }

    /**
     * The app opens again after it was closed, while its process lived on. That
     * starts like a new one: without incognito tabs, and with the page that the
     * startup setting asks for.
     */
    fun reopen() {
        val closed = withHidden() ?: return
        restore(SavedTabs(closed.persisted(Settings.get("rememberTabNavigationHistory", false)), syncSessionId, updatedAt))
    }

    /** Pages that no longer exist, or not in this build, lead to the landing page. */
    fun resolve(route: String): String {
        val page = Route(route)
        val path = page.path.trimEnd('/').ifEmpty { "/" }
        // Files of this device play without yt-dlp
        if (path in REMOVED_PAGES || (!BuildConfig.BUNDLES_YT_DLP && path in YT_DLP_PAGES && !page.isLocalFile)) return landingPage
        return route
    }

    /** Until its tab loads, a page that this device does not have stays, as sync would take it from the devices that do. */
    private fun TabSession.withAvailablePages() = copy(tabs = tabs.map { tab ->
        val route = if (tab.isUnloaded) tab.entry.route else resolve(tab.entry.route)
        if (route == tab.entry.route) tab else tab.replacing(route)
    })

    /**
     * Only the shown tab builds its page. The others do so once they show, so
     * they count as loaded, instead of waiting for a page that does not come.
     */
    private fun TabSession.withoutWaitingTabs(): TabSession {
        if (tabs.none { it.id != activeTabId && (it.isLoading || it.load == TabLoad.Mounting) }) return this
        return copy(tabs = tabs.map { tab ->
            if (tab.id == activeTabId) tab else tab.copy(load = if (tab.isUnloaded) TabLoad.Unloaded else TabLoad.Loaded, isLoading = false)
        })
    }

    private fun commit(changed: TabSession, notify: Boolean = true) {
        val next = changed.withAvailablePages().withoutWaitingTabs()
        // An unloaded tab loads like any other once it shows.
        val before = session.loadedPages()
        val pages = next.loadedPages()
        unseenPages.retainAll(pages)
        unseenPages += pages - before - next.active.entry.key
        val previousActive = session?.activeTabId
        activationHistory = (listOfNotNull(next.activeTabId, previousActive) + activationHistory).distinct().filter { next.tab(it) != null }
        if (next.activeTabId != previousActive || presentedAt.isEmpty()) presentedAt[next.activeTabId] = SystemClock.elapsedRealtime()
        presentedAt.keys.retainAll(next.tabs.mapTo(HashSet(), Tab::id))
        session = next
        if (previousActive != null && previousActive != next.activeTabId) next.tab(previousActive)?.let(::lookUpTitle)
        if (notify) scheduleSave()
    }

    private fun TabSession?.loadedPages(): Set<String> = this?.tabs.orEmpty().filterNot(Tab::isUnloaded).mapTo(HashSet()) { it.entry.key }

    private inline fun change(update: (TabSession) -> TabSession): Boolean {
        val current = session ?: return false
        val next = update(current)
        if (next == current) return false
        commit(next)
        return true
    }

    // Pages

    /**
     * Opens a page in a tab, or in a new one. Without tabs, new ones open in
     * place, and an incognito page nowhere, as the tab would keep it in its history.
     *
     * @return the tab it opened in, or null when it opened nowhere
     */
    fun open(
        route: String,
        preview: PagePreview? = null,
        tabId: String? = null,
        newTab: Boolean = false,
        makeActive: Boolean = true,
        lazyLoad: Boolean = false,
        incognito: Boolean = false,
    ): String? {
        val current = session ?: return null
        val target = resolve(route)
        rememberAvatar(target, preview)
        val source = current.tab(tabId ?: current.activeTabId)
        // What opens from an incognito tab stays incognito.
        if (newTab && tabsEnabled) return create(target, preview?.title.orEmpty(), makeActive, incognito || source?.isIncognito == true, lazyLoad)
        // A closed source tab opens nothing.
        val tab = source ?: return null
        if (incognito && !tab.isIncognito) return null
        prefetch(target)
        change { session -> session.updating(tab.id) { it.pushing(target, preview?.title) } }
        return tab.id
    }

    /** Opens a page that a gesture has already shown. */
    fun open(entry: HistoryEntry, tabId: String) = change { session -> session.updating(tabId) { it.pushing(entry) } }

    fun replace(tabId: String, route: String, title: String? = null, replacesPath: String? = null) =
        change { session -> session.updating(tabId) { it.replacing(resolve(route), title, replacesPath) } }

    fun go(tabId: String, offset: Int) = change { session -> session.updating(tabId) { it.going(offset) ?: it } }

    fun setTitle(tabId: String, key: String, title: String) = change { session -> session.updating(tabId) { it.titled(key, title) } }

    /** The video page behind [key] plays another video by now, though other pages cover it. */
    fun updateEntry(tabId: String, key: String, route: String, title: String?) =
        change { session -> session.updating(tabId) { it.updatingEntry(key, route, title) } }

    /** @param key the page that loads, which a gesture can also show next to the one of the tab */
    fun setLoading(tabId: String, key: String, loading: Boolean) =
        change { session -> session.updating(tabId) { if (it.entry.key == key) it.copy(isLoading = loading) else it } }

    fun setPlaying(tabId: String, playing: Boolean) = change { session -> session.updating(tabId) { it.copy(isPlaying = playing) } }

    /** Starts loading a video before its page shows, or when a finger goes down on its link. */
    fun prefetch(route: String) {
        val target = Route(route)
        if (!target.path.startsWith("/watch/") || "short=true" in route) return
        Core.launch("shell.prefetch", PathInput(target.path, target.query["timestamp"]?.toDoubleOrNull()?.takeIf { it > 2 }))
    }

    private fun rememberAvatar(route: String, preview: PagePreview?) {
        preview?.avatar?.let { Core.launch("shell.rememberAvatar", AvatarInput(route, it)) }
    }

    // Tabs

    fun create(
        route: String = landingPage,
        title: String = "",
        makeActive: Boolean = true,
        incognito: Boolean = false,
        lazyLoad: Boolean = false,
    ): String? {
        if (!tabsEnabled) return null
        val current = session ?: return null
        val isUnloaded = lazyLoad && !makeActive
        val tab = createTab(resolve(route), title).copy(
            isIncognito = incognito,
            load = if (isUnloaded) TabLoad.Unloaded else TabLoad.Mounting,
            isLoading = !isUnloaded && makeActive,
        )
        if (makeActive) prefetch(tab.entry.route)
        commit(current.adding(tab, makeActive, Settings.get("newTabPosition", "afterCurrentInOrder")))
        if (!makeActive && title.isEmpty()) lookUpTitle(tab)
        return tab.id
    }

    /**
     * Pages load only while their tab is shown. One that opened out of view, or
     * that the user left before it had loaded, would show its address as title.
     */
    private fun lookUpTitle(tab: Tab) {
        if (tab.isUntitled) Core.launch("shell.titleTab", TabRouteInput(tab.id, tab.entry.route))
    }

    /** Tells the core that a page opened out of view, as seeing its link saw its news. Incognito tabs leave no trace. */
    fun openedInBackground(tabId: String) {
        val tab = session?.tab(tabId)?.takeUnless(Tab::isIncognito) ?: return
        Core.launch("shell.openedInBackground", BackgroundPageInput(tab.entry.route, tab.isUnloaded))
    }

    fun activate(tabId: String) = change { it.loading(tabId).activating(tabId) }

    /** Selects the tab [offset] places further, around the ends. */
    fun activateNext(offset: Int) {
        val current = session?.takeIf { it.tabs.size > 1 } ?: return
        val index = current.tabs.indexOfFirst { it.id == current.activeTabId }
        activate(current.tabs[(index + offset).mod(current.tabs.size)].id)
    }

    /** @param makeActive background copies load once selected */
    fun duplicate(tabId: String, makeActive: Boolean = true): String? {
        val current = session?.takeIf { tabsEnabled } ?: return null
        val source = current.tab(tabId) ?: return null
        val tab = createTab(source.entry.route, source.title).copy(isIncognito = source.isIncognito)
        commit(current.adding(tab, makeActive, Settings.get("newTabPosition", "afterCurrentInOrder")))
        return tab.id
    }

    /** Closes a tab. The interface asks to leave the app before it closes the last one. */
    fun close(tabId: String): Boolean {
        val current = session?.takeIf { it.tab(tabId) != null } ?: return false
        var next = current
        if (current.activeTabId == tabId && current.tabs.size > 1) {
            val replacement = replacement(tabId) ?: return false
            next = next.loading(replacement).activating(replacement)
        }
        commit(next.closing(tabId, landingPage))
        return true
    }

    fun reopenClosed(closedTabId: String? = null): String? {
        val current = session?.takeIf { tabsEnabled } ?: return null
        val next = current.reopening(closedTabId)
        if (next == current) return null
        commit(next)
        return next.activeTabId
    }

    fun clearClosed() = change { it.copy(closedTabs = emptyList()) }

    fun setPinned(tabId: String, pinned: Boolean) = change { it.pinning(tabId, pinned) }

    fun move(tabId: String, index: Int) = change { it.moving(tabId, index) }

    /** Builds the page anew. A video or other media continues where it was. */
    fun reload(tabId: String): Boolean {
        val route = session?.tab(tabId)?.route ?: return false
        val position = if (route.path.startsWith("/watch/") || route.path == "/external-media") PlayerSlot.position(tabId)?.toInt() ?: 0 else 0
        return change { session ->
            val prepared = if (position <= 0) session else session.updating(tabId) { it.replacing(route.with("oneTimeTimestamp", "$position").fullPath) }
            prepared.reloading(tabId)
        }
    }

    fun load(tabId: String) = change { it.loading(tabId) }

    /** Whether the page of a tab, which opens now, waited in the background for the tab to show. */
    fun takeUnseen(tabId: String): Boolean = session?.tab(tabId)?.let { unseenPages.remove(it.entry.key) } == true

    fun unload(tabId: String): Boolean {
        val current = session ?: return false
        val tab = current.tab(tabId)?.takeUnless(Tab::isUnloaded) ?: return false
        var next = current
        if (current.activeTabId == tab.id) {
            val replacement = replacement(tabId)?.takeIf { current.tabs.size > 1 } ?: return false
            next = next.loading(replacement).activating(replacement)
        }
        commit(next.unloading(tabId))
        return true
    }

    fun replacement(tabId: String, excluded: Set<String> = emptySet()): String? =
        session?.replacementFor(tabId, Settings.get("tabCloseFocus", "lastActiveTab"), activationHistory, excluded)

    fun completeMount(tabId: String, revision: Int) = change { it.completingMount(tabId, revision) }

    /**
     * Frees memory by unloading the least recently shown background tabs.
     *
     * @return how many
     */
    fun unloadLeastRecentlyShown(percentage: Int): Int {
        val current = session ?: return 0
        val candidates = current.tabs
            .filter { it.id != current.activeTabId && it.load == TabLoad.Loaded && !it.isPlaying && !it.isLoading && !PlayerSlot.needsTab(it.id) && !PageStates.hasDraft(it.id) }
            .sortedBy { presentedAt[it.id] ?: 0 }
        val share = if (percentage in 10..100) percentage else 50
        val unloaded = candidates.take((candidates.size * share + 99) / 100)
        if (unloaded.isEmpty()) return 0
        commit(unloaded.fold(current) { session, tab -> session.unloading(tab.id, automatically = true) })
        return unloaded.size
    }

    // Turning tabs off

    private fun hide(current: TabSession): TabSession {
        val shown = current.active
        hidden = HiddenTabs(
            current.tabs.filter { it.id != shown.id }.fold(current) { session, tab -> session.unloading(tab.id) },
            activationHistory,
        )
        return current.copy(
            tabs = listOf(shown.copy(isPinned = false, placementOpenerTabId = null)),
            closedTabs = emptyList(),
            selectionRevision = current.selectionRevision + 1,
        )
    }

    private fun hideOthers() {
        val current = session?.takeIf { hidden == null } ?: return
        commit(hide(current))
    }

    private fun showHidden() {
        val restored = hidden ?: return
        val next = withHidden() ?: return
        activationHistory = restored.activationHistory
        hidden = null
        commit(next.copy(selectionRevision = next.selectionRevision + 1))
    }

    private fun withHidden(): TabSession? {
        val current = session ?: return null
        val restored = hidden?.session ?: return current
        return current.copy(
            tabs = restored.tabs.map { tab ->
                if (tab.id == current.activeTabId) current.active.copy(isPinned = tab.isPinned, placementOpenerTabId = tab.placementOpenerTabId) else tab
            },
            closedTabs = restored.closedTabs,
        )
    }

    // Sync

    fun applySynced(synced: SyncedSession, readTabs: List<ReadTab>?): Boolean {
        val current = session?.takeIf { tabsEnabled } ?: return false
        if (synced.tabs.isEmpty()) return false
        val changedHere = readTabs != null && current.tabs.any { tab ->
            tab.syncUrl != null && readTabs.none { it.id == tab.id && it.url == tab.syncUrl }
        }
        val newIds = if (synced.sessionId == null || synced.sessionId == syncSessionId) emptyMap() else current.newIdsFor(synced)
        syncSessionId = synced.sessionId ?: syncSessionId
        commit(current.applying(synced, readTabs, newIds))
        // Tabs changed here are newer than the synced session.
        updatedAt = synced.updatedAt?.takeUnless { changedHere || newIds.isNotEmpty() } ?: System.currentTimeMillis()
        datedTabs = undatedTabs()
        return true
    }

    /** Opens another device's tabs next to the open ones. */
    fun openSynced(synced: SyncedSession): Boolean {
        if (!tabsEnabled || synced.tabs.isEmpty()) return false
        synced.tabs.forEachIndexed { index, tab ->
            val id = create(syncRoute(tab.url), normalizeLegacyTitle(tab.title), makeActive = index == synced.tabs.lastIndex, lazyLoad = true) ?: return false
            if (tab.isPinned) setPinned(id, true)
        }
        return true
    }

    private fun TabSession.toCore() = CoreTabs(
        tabs = tabs.map(Tab::toCore),
        closedTabs = closedTabs.asReversed().map(Tab::toCore),
        activeTabId = activeTabId,
        presentedTabId = activeTabId,
        selectionRevision = selectionRevision,
        // Tabs that are only hidden are not closed.
        syncSessions = listOf((withHidden() ?: this).toSynced(syncSessionId, updatedAt)),
    )

    // Saving

    private fun undatedTabs(): SavedTabs? = withHidden()?.let { SavedTabs(it.persisted(Settings.get("rememberTabNavigationHistory", false)), syncSessionId) }

    /**
     * What survives a restart, with the time of its last change, by which sync tells
     * whose tabs are newer. So whatever passes the tabs on reads this first.
     */
    private fun savedTabs(): SavedTabs? {
        val current = undatedTabs() ?: return null
        // Pages that load or play are no change worth a new date, nor is a new revision of the same tabs.
        val revision = current.session.selectionRevision
        if (current != datedTabs?.let { it.copy(session = it.session.copy(selectionRevision = revision)) }) updatedAt = System.currentTimeMillis()
        datedTabs = current
        return current.copy(updatedAt = updatedAt)
    }

    private fun scheduleSave() {
        hasUnsaved = true
        if (saving?.isActive == true) return
        saving = scope.launch {
            // What changes while the file is written waits for the next round.
            while (hasUnsaved) {
                delay(SAVE_DELAY_MS)
                // The next change, or hiding the app, tries again.
                if (!save()) break
            }
        }
    }

    /** Saves at once, before Android may end the hidden app. */
    fun flush() {
        if (!hasUnsaved) return
        saving?.cancel()
        scope.launch { save() }
    }

    /** @return false when the tabs could not be written */
    private suspend fun save(): Boolean = withContext(NonCancellable) {
        writing.withLock {
            // Read only once an earlier write has ended, so that older tabs never replace newer ones.
            hasUnsaved = false
            val target = file ?: return@withLock true
            val saved = savedTabs()?.takeIf { it != writtenTabs } ?: return@withLock true
            withContext(Dispatchers.IO) { runCatching { target.write(saved) } }
                .onSuccess { writtenTabs = saved }
                .onFailure {
                    hasUnsaved = true
                    Log.e(TAG, "Failed to save the tabs", it)
                }
                .isSuccess
        }
    }
}

private fun SavedTabs.toCore() = CoreSavedTabs(
    tabs = session.tabs.map(Tab::toCore),
    closedTabs = session.closedTabs.map(Tab::toCore),
    activeTabId = session.activeTabId,
    selectionRevision = session.selectionRevision,
    syncSessionId = syncSessionId,
    updatedAt = updatedAt,
)

private fun Tab.toCore() = CoreTab(
    id = id,
    title = title,
    isPinned = isPinned,
    isIncognito = isIncognito,
    isPlaying = isPlaying,
    isUnloaded = isUnloaded,
    isLoading = isLoading,
    loadState = if (isUnloaded) "unloaded" else "loaded",
    mountRevision = mountRevision,
    placementOpenerTabId = placementOpenerTabId,
    history = history.map { CoreHistoryEntry(it.route, it.title, it.titlePending) },
    historyIndex = historyIndex,
)
