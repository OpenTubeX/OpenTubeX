package org.opentubex.app.shell

import android.view.KeyEvent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Job
import org.opentubex.app.shell.pages.PageAhead
import org.opentubex.app.shell.tabs.HistoryEntry

/** What the shell and the player tell each other. The player package fills this in at startup. */
object PlayerSlot {
    /** Draws the mini player and a video that covers the window, above the pages and below the shell's sheets. */
    var overlay: (@Composable BoxScope.() -> Unit)? by mutableStateOf(null)

    /** A video covers the bars of the shell or dims them. The mini player slides behind them. */
    var coversBars: Boolean by mutableStateOf(false)

    /** What a video leaves its page for when none came before it, while a finger drags it away. */
    var pageBelow: HistoryEntry? by mutableStateOf(null)

    /** The page of the video in the mini player, on the way back to it. */
    var pageAhead: PageAhead? by mutableStateOf(null)

    /** Takes the video along when the gesture of Back leaves its page. */
    var docking: VideoDocking? = null

    /** The light of the video on the background of the window, drawn from the corner of the window at `origin`. See [windowGlow]. */
    var glow: () -> (DrawScope.(origin: Offset) -> Unit)? = { null }

    /** Room at the bottom of pages, above the bottom bar, that a docked mini bar takes. */
    var dockedHeight: Dp by mutableStateOf(0.dp)

    /** A video fills the window, so the bars, banners and gestures of the shell step back. */
    var isFullscreen: Boolean by mutableStateOf(false)

    /** Ends fullscreen for Back and for things that open above the page. False when there was none. */
    var exitFullscreen: () -> Boolean = { false }

    /** The position in seconds of the video that a tab plays, for reloads. */
    var position: (tabId: String) -> Double? = { null }

    /** Whether the video of a tab goes on outside of its page, such as in the mini player or on another device. Unloading the tab would end it. */
    var needsTab: (tabId: String) -> Boolean = { false }

    /** Frees what the buffer of the player has no use for, and returns how many bytes of the app's memory the rest of it takes. */
    var trimBuffer: () -> Int = { 0 }

    /** Runs a player action by its keyboard shortcut, such as from the command palette. */
    var runShortcut: (shortcut: String) -> Unit = {}

    /** A focused player uses letters and arrows itself, which Vim-style keys then leave to it. */
    var takesKeys: () -> Boolean = { false }

    /** Starts the current video over. */
    var restart: () -> Unit = {}

    /** The app went out of view for good, or came back. */
    var onVisibilityChanged: (visible: Boolean) -> Unit = {}

    /** The user leaves the app, which can go on in picture-in-picture before Android 12. */
    var onUserLeaveHint: () -> Unit = {}

    /** The lock screen covers the app, which the video must not leave by itself then. */
    var isAppLocked: Boolean by mutableStateOf(false)

    /** Only the video shows, in a small window. */
    var isInPictureInPicture: Boolean by mutableStateOf(false)
        internal set

    /** A key before anything of the interface gets it. Returns whether the player took it. */
    var onKey: (event: KeyEvent) -> Boolean = { false }

    /** Where the navigation at the bottom begins, on which the mini bar sits. The shell keeps it up to date. */
    var bottomEdge: BottomEdge by mutableStateOf(BottomEdge())
        internal set

    /** Whether a tab is in Music Mode, which its profile picture marks. */
    var isMusicMode: (tabId: String) -> Boolean = { false }
}

/** The way of a video from its page into the mini player, which the gesture of Back leads like a finger on the video. */
interface VideoDocking {
    /** Whether the video of the page that shows goes on in the mini player after Back, and is on its way there now. */
    fun begin(): Boolean

    /** @param part of the whole way, from 0 to 1 */
    fun moveTo(part: Float)

    /** Goes the rest of the way and leaves the page, or returns to it. The job ends on arrival. */
    fun end(commits: Boolean): Job
}

/** What is below a bar that docks at the bottom of the window. */
@Immutable
class BottomEdge(
    /** The width of the rail beside the pages. */
    val start: Dp = 0.dp,
    /** From the bottom of the window to the top of the navigation. */
    val height: Dp = 0.dp,
    /** What lies on the navigation, such as the progress of a refresh. */
    val above: Dp = 0.dp,
    /** The navigation floats above the page, so what docks on it does too. */
    val isFloating: Boolean = false,
    /** From 0 to 1, how far the navigation has moved out of the window. */
    val hidden: () -> Float = { 0f },
)

/** Draws the part of [PlayerSlot.glow] that lies behind this. */
@Composable
internal fun Modifier.windowGlow(): Modifier {
    val glow = PlayerSlot.glow() ?: return this
    var place by remember { mutableStateOf(Offset.Zero) }
    // Not where a swipe moves it, as the light goes along.
    return onPlaced { place = it.positionInWindow() }.drawBehind { clipRect { glow(-place) } }
}

/** The fill of a bar beside or above the page. On tablets, the light of the video shines through it. */
@Composable
internal fun Modifier.barBackground(color: Color): Modifier =
    if (PlayerSlot.glow() == null || !LocalShellLayout.current.letsGlowThrough) background(color) else windowGlow().background(color.copy(alpha = color.alpha * 0.1f))
