package org.opentubex.app.player.stage

import android.app.Activity
import android.graphics.Rect
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.engine.cast.CastController
import org.opentubex.app.player.engine.session.PictureInPicture
import org.opentubex.app.shell.PlayerSlot

/** The player counts as resting once it has not moved for this long. */
private const val REST_MS = 100L

/** The Picture-in-Picture window of the activity that shows the player. */
internal object PipWindow {
    private var window: PictureInPicture? by mutableStateOf(null)
    val isSupported: Boolean get() = window?.isSupported == true

    /** Where the video is, which changes with every frame while its page scrolls. */
    private val bounds = MutableStateFlow<Rect?>(null)

    fun enter(): Boolean {
        window?.videoBounds = bounds.value
        return window?.enter() == true
    }

    /** Tells the system what the window would show, for when the viewer leaves the app. */
    @Composable
    fun Follow(activity: Activity) {
        DisposableEffect(activity) {
            val own = PictureInPicture(activity, WatchSessions.player)
            window = own
            PlayerSlot.onUserLeaveHint = {
                own.videoBounds = bounds.value
                own.onUserLeaveHint()
            }
            onDispose {
                if (window === own) window = null
                PlayerSlot.onUserLeaveHint = {}
            }
        }
        val current = window ?: return
        LaunchedEffect(current) {
            val player = WatchSessions.player
            val state = player.state.map { listOf(it.key, it.format, it.phase, it.isPlaybackIntended, it.video) }.distinctUntilChanged()
            combine(state, player.mediaActions, player.settingsChanges) { _, _, _ -> }.collectLatest { current.update() }
        }
        LaunchedEffect(current) {
            val casting = CastController.get(activity).state.map { it.isCasting }
            combine(casting, snapshotFlow { PlayerSlot.isAppLocked }) { isCasting, isLocked -> isCasting || isLocked }.distinctUntilChanged().collectLatest { current.isBlocked = it }
        }
        // Each change is a call to the system that blocks, so a video that moves only reports where it comes to rest.
        LaunchedEffect(current) {
            bounds.collectLatest {
                delay(REST_MS)
                current.videoBounds = it
            }
        }
        // A bar at the bottom is no place to leave the app from: the window opens in the middle then.
        val place = PlayerStage.place
        DisposableEffect(place) {
            if (place != PlayerStage.Place.Inline && place != PlayerStage.Place.Fullscreen && place != PlayerStage.Place.PictureInPicture) {
                bounds.value = null
                current.videoBounds = null
            }
            onDispose { }
        }
    }

    fun moveTo(bounds: androidx.compose.ui.geometry.Rect) {
        if (PlayerStage.place == PlayerStage.Place.PictureInPicture || bounds.isEmpty) return
        this.bounds.value = Rect(bounds.left.toInt(), bounds.top.toInt(), bounds.right.toInt(), bounds.bottom.toInt())
    }
}
