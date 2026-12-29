package org.opentubex.app.watch

import android.os.SystemClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import java.util.WeakHashMap
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.items.ActiveTabNavigator
import org.opentubex.app.items.Effects
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.shell.Navigator
import org.opentubex.app.shell.tabs.TabStore

private const val ACTIVITY_INTERVAL_MS = 30_000L

/**
 * The panels of a watch page.
 *
 * @param id what the core calls them
 * @param dock the name of the ones that also show beside a video that fills the window
 */
enum class WatchPanel(val id: String, val dock: String? = id) {
    Description("description", dock = null),
    Comments("comments"),
    Transcript("transcript"),
    Chat("chat", dock = "liveChat"),
    Chapters("chapters"),
    Playlist("playlist"),
    Queue("queue"),
    SponsorBlock("sponsorBlock"),
    /** The playlists that the video can be saved in. */
    Save("save", dock = null),
    /** The info card and description of a Short. */
    Metadata("metadata"),
    /** Only beside a video that fills the window, as pages show the videos themselves. */
    Recommendations("recommendations"),
    ;

    fun title(ui: WatchUi? = null): String = when (this) {
        Description -> t("Description.Title")
        Comments -> t("Comments.Comments")
        Transcript -> t("Video.Transcript.Title")
        Chat -> t(if (ui?.state?.panels?.chatIsReplay == true) "Video.Live Chat Replay" else "Video.Live Chat")
        Chapters -> ui?.video?.chapters?.title?.ifEmpty { null } ?: t("Chapters.Chapters")
        Playlist -> t("Playlist.Playlist")
        Queue -> t("Video.Queue")
        SponsorBlock -> t("Settings.SponsorBlock Settings.SponsorBlock Settings")
        Save -> t("User Playlists.Save to")
        Metadata -> t("Video.Metadata")
        Recommendations -> t("Up Next")
    }

    companion object {
        fun of(id: String?): WatchPanel? = entries.find { it.id == id }
    }
}

/**
 * What the core tells about an open watch page, and the actions on it. The page
 * keeps the last values, so that going back shows them at once.
 */
@Stable
class WatchUi(internal var tabId: String) : ViewModel() {
    var sessionId: String? by mutableStateOf(null)
        internal set
    var video: Video? by mutableStateOf(null)
        internal set
    var state: WatchState? by mutableStateOf(null)
        internal set
    var upNext: UpNext? by mutableStateOf(null)
        internal set
    /** The page could not even open, such as when the core has no storage. */
    var openError: String? by mutableStateOf(null)
        internal set

    /** The sheet that is open, which shows before the core has confirmed it. */
    var panel: WatchPanel? by mutableStateOf(null)
        private set
    private var confirmedPanel: String? = null

    /** Panels open as sheets below the player instead of beside the video. */
    internal var usesSheets = true
    /** How many columns of panels the page has room for beside the video. */
    internal var columns by mutableIntStateOf(0)
    /** Up Next shows beside the video that fills the window, where nothing follows it. */
    internal var isUpNextDocked by mutableStateOf(false)
    internal lateinit var items: ItemActions
    /** Brings the player back into view, once a timestamp was tapped. */
    internal var showPlayer: () -> Unit = {}

    val navigator: Navigator get() = items.navigator

    /** What the link that opened the page called the video. */
    internal val linkTitle: String? get() = TabStore.session?.tab(tabId)?.entry?.let { entry -> entry.title.takeUnless { it.isEmpty() || it == entry.route } }

    /** Runs an action of the core on this page, such as `comments.sort`. */
    fun run(method: String, input: JsonObjectBuilder.() -> Unit = {}) {
        val id = sessionId ?: return
        Core.launch(method, buildJsonObject { input(); put("sessionId", id) }) { Effects.report(it) }
    }

    /** Like [run], and waits for the answer. Null when it failed, which the user has been told. */
    suspend inline fun <reified Result> ask(method: String, noinline input: JsonObjectBuilder.() -> Unit = {}): Result? {
        val id = sessionId ?: return null
        return try {
            Core.call<JsonObject, Result>(method, buildJsonObject { input(); put("sessionId", id) })
        } catch (error: CoreException) {
            Effects.report(error)
            null
        }
    }

    fun seek(seconds: Double) {
        run("watch.seek") { put("seconds", seconds) }
        showPlayer()
    }

    /** An action of the toolbar that needs no menu of the app, or the [choice] of an entry of its submenu. */
    fun action(id: String, choice: String? = null) {
        val opens = when (id) {
            "sponsorBlock" -> WatchPanel.SponsorBlock
            "liveChat" -> WatchPanel.Chat
            "transcript" -> WatchPanel.Transcript
            else -> null
        }
        if (opens != null && usesSheets) return open(opens)
        run("watch.action") {
            put("id", id)
            if (choice != null) put("choice", choice)
        }
    }

    fun open(panel: WatchPanel) {
        this.panel = panel
        run("watch.openPanel") { put("panel", panel.id) }
    }

    fun closePanel() {
        if (panel == null) return
        panel = null
        run("watch.openPanel") { put("panel", null as String?) }
    }

    /** Shows or hides a panel beside the video, on tablets. */
    fun toggle(panel: WatchPanel) = run("watch.togglePanel") { put("panel", panel.id) }

    /** The core opened or closed a panel itself, such as for a linked comment or the next video. */
    internal fun confirmPanel(id: String?) {
        if (id == confirmedPanel) return
        confirmedPanel = id
        panel = WatchPanel.of(id)
    }

    private var lastActivity = 0L

    /** Somebody is there, so autoplay goes on. The core only has to hear that now and then. */
    internal fun reportActivity() {
        val now = SystemClock.elapsedRealtime()
        if (now - lastActivity < ACTIVITY_INTERVAL_MS) return
        lastActivity = now
        run("watch.activity")
    }

    /** The page opens again for the video in the mini player, and shows at once what it knew. */
    internal fun resume(handle: WatchHandle, videoId: String) {
        val last = latest[handle]?.takeIf { it.video?.videoId == videoId } ?: return
        sessionId = last.sessionId
        video = last.video
        state = last.state
        upNext = last.upNext
    }

    /** Keeps what the page shows for [resume], while the caller runs. */
    internal suspend fun remember(handle: WatchHandle) = snapshotFlow { Shown(sessionId, video, state, upNext) }.collect { latest[handle] = it }

    /** What a page showed last, without the page itself, whose actions hold on to the activity. */
    private class Shown(val sessionId: String?, val video: Video?, val state: WatchState?, val upNext: UpNext?)

    private companion object {
        val latest = WeakHashMap<WatchHandle, Shown>()
    }

    /** The position of the video, when this page is the one that plays. Main thread only. */
    val position: Double? get() = if (WatchSessions.playingTab == tabId) WatchSessions.player.position else null
}

/**
 * Keeps [ui] up to date while the caller is on screen.
 *
 * @param videoId only takes what is about this video, as the page of a tab can
 *   still show the one before it for a moment. Null takes everything.
 */
@Composable
internal fun FollowWatchPage(ui: WatchUi, handle: WatchHandle?, videoId: String?) {
    LaunchedEffect(ui, handle) { handle?.sessionId?.collect { ui.sessionId = it } }
    WatchSlice<Video?>(ui, "watch.video") { if (it != null && (videoId == null || it.videoId == videoId)) ui.video = it }
    WatchSlice<WatchState?>(ui, "watch.state") {
        if (it != null && (videoId == null || it.videoId == videoId)) {
            ui.state = it
            ui.confirmPanel(it.panels.open)
        }
    }
}

/** Hands every value of a slice of the page to [accept] while the caller is on screen. */
@Composable
internal inline fun <reified Value> WatchSlice(ui: WatchUi, name: String, noinline accept: (Value) -> Unit) {
    val id = ui.sessionId ?: return
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(ui, id, name, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            Core.slice<SessionInput, Value>(name, SessionInput(id)).collect { accept(it) }
        }
    }
}

/** A slice of the page while the caller shows, null until it arrives. */
@Composable
internal inline fun <reified Value : Any> rememberWatchSlice(ui: WatchUi, name: String): Value? {
    var value by remember(ui, name) { mutableStateOf<Value?>(null) }
    WatchSlice<Value?>(ui, name) { value = it }
    return value
}

/** The page of a tab for panels that show outside of it, such as beside a video in fullscreen. */
@Composable
fun rememberWatchUi(handle: WatchHandle): WatchUi {
    val ui = remember(handle) { WatchUi(handle.tabId) }
    ui.items = rememberItemActions(ActiveTabNavigator)
    FollowWatchPage(ui, handle, videoId = null)
    return ui
}

/** Tells the core that a panel shows beside a video that fills the window, which can be the first time that it opens. */
@Composable
fun RunDockedPanel(handle: WatchHandle, panel: WatchPanel) {
    val dock = panel.dock ?: return
    val session = handle.sessionId.collectAsStateWithLifecycle().value
    DisposableEffect(session, handle.model.page.videoId, panel) {
        fun tell(isOpen: Boolean) = handle.action("dockPanel", buildJsonObject { put("panel", panel.id); put("open", isOpen) })
        tell(true)
        // The end of fullscreen does not close it.
        onDispose { if (!PlayerStage.docks.isOpen(dock)) tell(false) }
    }
}

/** The content of a panel beside a video that fills the window. The dock around it has the title and closes it. */
@Composable
fun WatchDock(handle: WatchHandle, panel: WatchPanel, onClose: () -> Unit, modifier: Modifier = Modifier) = WatchPanelContent(rememberWatchUi(handle), panel, PanelPlace.Dock, onClose, modifier)
