package org.opentubex.app.player.engine

import android.app.Application
import android.os.PowerManager
import androidx.media3.common.Player
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What changes for the player while nobody sees the app. Picture-in-Picture counts as seeing it. */
internal class BackgroundControl(
    application: Application,
    private val scope: CoroutineScope,
    private val player: Player,
    private val loadControl: PlayerLoadControl,
    private val settings: () -> EngineSettings,
    /** The video is seen again, or no longer. */
    private val onChange: () -> Unit,
    private val onAppShown: () -> Unit,
) {
    val isVisible get() = visibility.isVisible
    /** Whether the app has been hidden for a while. */
    var isOffScreen = false
        private set
    private val visibility = AppVisibilityWatcher(application, ::onVisibilityChanged)
    private val awake = application.getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "${application.packageName}:between-videos").apply { setReferenceCounted(false) }
    /** A page that opened still looks for the streams of its video. */
    var expectsVideo = false
        set(value) {
            field = value
            if (value && !visibility.isVisible) awake.acquire(BETWEEN_VIDEOS_MS)
        }
    private val isPlaying get() = player.playWhenReady && player.playbackState != Player.STATE_IDLE && player.playbackState != Player.STATE_ENDED
    private var hiding: Job? = null
    private var stall: Job? = null

    /** Whether the video stops loading in the background instead of going on in its lowest quality. */
    val dropsVideo get() = !visibility.isVisible && settings().dropsVideoInBackground && settings().playsInBackground

    private fun onVisibilityChanged(isVisible: Boolean) {
        hiding?.cancel()
        updateLoading()
        if (isVisible) {
            isOffScreen = false
            onChange()
            onAppShown()
            return
        }
        // The next video has not loaded yet, or the countdown to it runs.
        if (expectsVideo || player.playWhenReady && !isPlaying) awake.acquire(BETWEEN_VIDEOS_MS)
        hiding = scope.launch {
            // Going back from Picture-in-Picture to the app hides it for a moment.
            delay(HIDDEN_GRACE_MS)
            if (!settings().playsInBackground) player.pause()
            onChange()
            // A short visit to another app keeps the quality.
            delay(OFF_SCREEN_DELAY_MS)
            isOffScreen = true
            onChange()
        }
    }

    /** Call it whenever playback starts, stops or stalls. */
    fun update() {
        // The player only keeps the device awake while it has a video. The page needs that as well to load the next one.
        if (isPlaying) rest() else if (player.mediaItemCount > 0 || player.playWhenReady) awake.acquire(BETWEEN_VIDEOS_MS)
        updateLoading()
    }

    /** The device may sleep, as the player keeps it awake itself, or as no video follows. */
    fun rest() = awake.release()

    private fun updateLoading() {
        val isHidden = !visibility.isVisible
        loadControl.isIdle = isHidden && !player.playWhenReady
        // A stalled video still counts as playing, so the service would keep the
        // device awake until the connection returns, even for a whole night.
        if (!isHidden || !player.playWhenReady || player.playbackState != Player.STATE_BUFFERING) {
            stall?.cancel()
            stall = null
        } else if (stall == null) {
            stall = scope.launch {
                delay(MAX_STALL_MS)
                player.pause()
            }
        }
    }

    private companion object {
        const val HIDDEN_GRACE_MS = 250L
        const val BETWEEN_VIDEOS_MS = 30_000L
        const val OFF_SCREEN_DELAY_MS = 30_000L
        /** Long enough for a dead zone on a train. */
        const val MAX_STALL_MS = 10 * 60_000L
    }
}
