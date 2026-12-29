package org.opentubex.app.player

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import org.opentubex.app.core.Core
import org.opentubex.app.items.Effects
import org.opentubex.app.player.engine.ComingVideo
import org.opentubex.app.player.engine.SavedPlayback
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.shell.tabs.TabStore

/**
 * The player page of a tab, which the core runs. [sessionId] is null until the
 * page has opened.
 *
 * @param area what the names of the page's slices, methods and events start
 *   with. Other pages than `watch` that play media speak the same language.
 */
class WatchHandle internal constructor(val tabId: String, val area: String, scope: CoroutineScope) {
    /** Changes when the tab reloads, which ends this page. */
    internal val mountRevision = TabStore.session?.tab(tabId)?.mountRevision

    internal val session = MutableStateFlow<String?>(null)
    /** The input of the `watch.*`, `comments.*` and other slices of the page. */
    val sessionId: StateFlow<String?> = session.asStateFlow()

    /** What the player shows about the video of this page. */
    val model = PlayerModel(this, scope)

    /** The route that the page shows, also while the tab is somewhere else. */
    var route: String by mutableStateOf("")
        internal set

    /** The route that last opened the page. The core can have changed [route] since then. */
    internal var openedRoute: String? = null

    /** Whether the page itself is on screen. */
    var isPresented: Boolean by mutableStateOf(false)
        internal set

    /** The tab has left the page, and its video goes on in the mini player. */
    var isDetached: Boolean by mutableStateOf(false)
        internal set

    /** The page waited in a hidden tab for the tab to show, and its first video did not load since. */
    internal var isUnseen = false

    /** Whether its tab is the one on screen. */
    internal var isTabShown: Boolean? = null
    /** Whether the core knows that the page itself does not show. */
    internal var toldDetached = false

    /** The page's entry in the history of its tab, null for a video that began in the mini player. */
    internal var entryKey: String? = null

    /** The viewer docked the page, which keeps it also where leaving would end it. */
    internal var isMinimizing = false
    /** Play in Background started it, so it stays with audio until the page opens. */
    internal var isBackgroundSession = false

    /** What the core last asked to play, null while the page has no player, and where it was when another tab took the player. */
    internal var load: Load? = null
    internal var saved: SavedPlayback? = null
    /** Set until the page of a core that restarted has loaded the same video again. */
    internal var restart: Restart? = null

    /** The video of [load] starts without being asked, which it does once its page shows. */
    internal var startsByItself = false

    /** Whether the video of [load] has played, which a core that restarted has to know. */
    internal var hasPlayed = false
    /** The page asked for the player while the core restarted, and whether to play. */
    internal var takes: Boolean? = null

    /** The core's video is not in the player, as another tab's is. */
    val isWaiting: Boolean get() = waits
    internal var waits by mutableStateOf(false)

    /** The video of the page while it loads, for the media controls. */
    internal val coming = object : ComingVideo {
        override fun skip(toNext: Boolean) = WatchSessions.skip(this@WatchHandle, toNext)
        override fun pause() { startsPaused = true }
    }
    internal var startsPaused = false

    /** The page shows an error instead of its video, so asking for the video again needs a new page. */
    internal var hasFailed = false

    internal enum class Restart {
        /** Goes on as the viewer left it, or with the next video when it ends before the core is back. */
        GoesOn,
        /** Waits like a video that opens without autoplay, as its end is over. */
        HadEnded,
    }

    internal class Load(val playerId: Int, val command: JsonObject) {
        val videoId: String = (command["videoId"] as? JsonPrimitive)?.contentOrNull.orEmpty()
    }

    /** Runs an action of the page, such as `skipNext` or `openPanel`. */
    fun action(name: String, input: JsonObject = JsonObject(emptyMap())) = call("$area.$name", input)

    /** Runs any method of the core that takes the session, such as `sponsorblock.vote`. */
    fun call(method: String, input: JsonObject = JsonObject(emptyMap())) {
        val id = session.value ?: return
        Core.launch(method, JsonObject(input + ("sessionId" to JsonPrimitive(id)))) { Effects.report(it) }
    }
}
