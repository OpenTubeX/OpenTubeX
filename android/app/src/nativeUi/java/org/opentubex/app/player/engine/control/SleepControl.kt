package org.opentubex.app.player.engine.control

import android.os.SystemClock
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Runs a [SleepTimer] next to the player. */
internal class SleepControl(
    private val scope: CoroutineScope,
    private val playback: () -> SleepTimer.Playback,
    /** Playback has to stop, at a position in seconds when the timer ended with a chapter. */
    private val onExpire: (seekTo: Double?) -> Unit,
) {
    private val timer = SleepTimer(SystemClock::elapsedRealtime)
    private var check: Job? = null

    val state get() = timer.state

    fun start(mode: SleepMode): Boolean = timer.start(mode, playback()).also { update() }

    fun cancel() {
        timer.cancel()
        update()
    }

    /** Call it whenever playback starts, stops, changes its speed or goes to another video. */
    fun update() {
        check?.cancel()
        val action = timer.update(playback())
        if (action is SleepTimer.Action.Expire) {
            onExpire(action.seekTo)
            return
        }
        val delayMs = timer.nextCheckMs(playback()) ?: return
        check = scope.launch {
            delay(delayMs)
            // The next check replaces this job, so it has to run outside of it.
            scope.launch { update() }
        }
    }

    fun onSeeked() {
        timer.onSeeked(playback())
        update()
    }

    fun takeEndOfVideo(videoId: String): Boolean = timer.takeEndOfVideo(videoId)
}
