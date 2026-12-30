package org.opentubex.app.player.stage

import android.app.Application
import android.content.Context
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.AndroidUiDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import org.opentubex.app.items.VideoMorphLayer
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.controls.NavigationKeys
import org.opentubex.app.player.controls.Shortcuts
import org.opentubex.app.player.engine.PlayerController
import org.opentubex.app.player.engine.cast.CastController
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.pages.PageState

/** The player on the page of a video. */
class PageSlot(val handle: WatchHandle, val page: PageState) {
    /** In pixels of the window. */
    var bounds: Rect by mutableStateOf(Rect.Zero)
    /** The page has scrolled so far that nearly nothing of the player is left. */
    var isScrolledAway: Boolean by mutableStateOf(false)
}

/** Where the video is, and what surrounds it. There is one player, so there is one stage. */
object PlayerStage {
    enum class Place {
        Hidden,
        /** On its page. */
        Inline,
        /** In the bar above the navigation. */
        Mini,
        Fullscreen,
        PictureInPicture,
    }

    /** With the clock of the display, as animations outlive the page that started them. */
    private val scope = CoroutineScope(SupervisorJob() + AndroidUiDispatcher.Main + Dispatchers.Main.immediate)
    val slots = mutableStateMapOf<String, PageSlot>()
    val fullscreen = Fullscreen()
    val docks = Docks()
    val mini = MiniMotion(scope)

    /** The shape of the window, which [PlayerOverlay] keeps up to date. */
    var isPortrait: Boolean by mutableStateOf(true)
        internal set
    var isPhone: Boolean by mutableStateOf(true)
        internal set

    /** The page says why its video does not play, which the last one must not cover, as it can still fill the window. */
    var showsNotice: Boolean by mutableStateOf(false)

    /** The viewer sent the bar away. */
    var isMiniHidden: Boolean by mutableStateOf(false)

    /** The slot on the page of the video that plays, while that page shows. */
    val slot: PageSlot? get() = WatchSessions.current?.takeIf { it.isPresented && WatchSessions.isPageOpen(it) }?.let { slots[it.tabId] }
    /** The page of one video has gone and the one of the next is about to come. The player waits for it where it is. */
    private var isBetweenPages by mutableStateOf(false)
    /** Whether the video belongs on its page, which can still be on its way. */
    val isOnPage: Boolean get() = slot != null || isBetweenPages && WatchSessions.current?.let(WatchSessions::isPageOpen) == true

    val place: Place by derivedStateOf {
        val handle = WatchSessions.current
        when {
            handle == null -> Place.Hidden
            PlayerSlot.isInPictureInPicture -> Place.PictureInPicture
            fullscreen.isActive && isOnPage && !showsNotice -> Place.Fullscreen
            isOnPage && slot?.isScrolledAway != true -> Place.Inline
            isMiniHidden -> Place.Hidden
            else -> Place.Mini
        }
    }

    internal fun present(slot: PageSlot) {
        slots[slot.handle.tabId] = slot
        NavigationKeys.reset()
        isBetweenPages = false
        WatchSessions.setPresented(slot.handle.tabId, true)
    }

    internal fun remove(slot: PageSlot) {
        val handle = slot.handle
        if (slots[handle.tabId] !== slot) return
        if (WatchSessions.current === handle) isBetweenPages = true
        slots -= handle.tabId
        WatchSessions.setPresented(handle.tabId, false)
    }

    internal fun start(context: Context, controller: PlayerController) {
        VideoSurface.start { controller.player }
        PlayerSlot.overlay = {
            PlayerOverlay()
            VideoMorphLayer()
        }
        PlayerSlot.docking = BackDocking
        PlayerSlot.glow = { Ambient.glow }
        PlayerSlot.exitFullscreen = { fullscreen.isActive.also { if (it) fullscreen.exit() } }
        PlayerSlot.position = { tabId -> WatchSessions.current?.takeIf { it.tabId == tabId }?.let { controller.position } ?: WatchSessions.handle(tabId)?.saved?.positionSeconds }
        val cast = CastController.get(context.applicationContext as Application)
        PlayerSlot.needsTab = { tabId -> WatchSessions.playingTab == tabId && (place == Place.Mini || place == Place.PictureInPicture || cast.state.value.isCasting) }
        PlayerSlot.trimBuffer = controller::trimBuffer
        PlayerSlot.takesKeys = { slot != null && NavigationKeys.isOnPlayer }
        PlayerSlot.runShortcut = { Shortcuts.run(it) }
        PlayerSlot.restart = {
            controller.seekTo(0.0)
            controller.play()
        }
        PlayerSlot.isMusicMode = { tabId -> WatchSessions.handle(tabId)?.model?.options?.musicMode == true }
        scope.launch {
            var before = place
            var last: Pair<WatchHandle, Boolean>? = null
            snapshotFlow { Triple(WatchSessions.current?.let { it to isOnPage }, place, PlayerSlot.isInPictureInPicture) }.collect { (current, _, isInPictureInPicture) ->
                if (current != null && current != last) onPageChanged(controller, current.first, current.second)
                // The next video starts on its page.
                if (current?.second != true && !isInPictureInPicture) fullscreen.exit()
                last = current
                // That can have hidden the bar, which the video must not leave for first.
                val place = place
                if (place == before) return@collect
                // Here instead of in the composition, as it has to start with the very next frame.
                if (place != Place.Mini || WatchSessions.current?.isBackgroundSession == false) mini.onPlaceChanged(before, place)
                before = place
                PlayerSlot.isFullscreen = place == Place.Fullscreen
                if (place != Place.Inline && place != Place.Fullscreen) WatchSessions.current?.model?.controls?.closeMenu()
                if (place == Place.Hidden && WatchSessions.current == null) VideoSurface.show(VideoSurface.Kind.None)
            }
        }
    }

    /** Another tab only shows the bar of a video that plays. One that is paused waits on its page. */
    private fun onPageChanged(controller: PlayerController, handle: WatchHandle, isOnPage: Boolean) {
        if (isOnPage) isMiniHidden = false
        else if (!handle.isDetached && !controller.state.value.isPlaybackIntended) isMiniHidden = true
    }
}
