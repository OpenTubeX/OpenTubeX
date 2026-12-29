package org.opentubex.app.player.engine.control

import kotlin.math.max

/** When playback stops by itself. */
sealed interface SleepMode {
    /** After this much playing time, which stands still while the video is paused. */
    data class Duration(val minutes: Int) : SleepMode
    /** With the video that was playing when it was set. */
    data class EndOfVideo(val videoId: String) : SleepMode
    data class EndOfChapter(val videoId: String, val endSeconds: Double) : SleepMode
}

/** The timer that runs, null without one, and what a [SleepMode.Duration] has left. */
data class SleepTimerState(val mode: SleepMode? = null, val remainingMs: Long = 0)

/**
 * Stops playback after some time, or with the video or chapter. It belongs to
 * the player, so it goes on with the next video. The owner calls [update]
 * whenever [nextCheckMs] is over, and tells about everything that changes the
 * playback.
 */
internal class SleepTimer(private val now: () -> Long) {
    /** What the player has to do. */
    sealed interface Action {
        data object None : Action
        /** Pause and tell the viewer, at [seekTo] seconds when the timer ended with a chapter. */
        data class Expire(val seekTo: Double? = null) : Action
    }

    /** What the timer needs to know about the player. Positions are in seconds. */
    class Playback(val videoId: String, val position: Double, val speed: Float, val isPlaying: Boolean)

    private var mode: SleepMode? = null
    private var remainingMs = 0L
    /** When a running duration ends, null while it stands still. */
    private var endsAtMs: Long? = null

    val state: SleepTimerState get() = SleepTimerState(mode, endsAtMs?.let { max(0, it - now()) } ?: remainingMs)

    fun start(next: SleepMode, playback: Playback): Boolean {
        when (next) {
            is SleepMode.Duration -> {
                if (next.minutes !in MIN_MINUTES..MAX_MINUTES || next.minutes % STEP_MINUTES != 0) return false
                remainingMs = next.minutes * 60_000L
            }
            is SleepMode.EndOfVideo -> if (next.videoId.isEmpty()) return false
            is SleepMode.EndOfChapter -> if (next.videoId.isEmpty() || !next.endSeconds.isFinite() || next.endSeconds <= playback.position) return false
        }
        endsAtMs = null
        mode = next
        if (next is SleepMode.Duration && playback.isPlaying) endsAtMs = now() + remainingMs
        return true
    }

    fun cancel() {
        mode = null
        endsAtMs = null
        remainingMs = 0
    }

    /** Continues or stops the countdown, and checks whether the time is over. */
    fun update(playback: Playback): Action {
        when (val current = mode) {
            is SleepMode.Duration -> {
                val endsAt = endsAtMs
                if (endsAt != null && now() >= endsAt) {
                    cancel()
                    return Action.Expire()
                }
                if (playback.isPlaying && endsAt == null) endsAtMs = now() + remainingMs
                else if (!playback.isPlaying && endsAt != null) {
                    remainingMs = endsAt - now()
                    endsAtMs = null
                }
            }
            is SleepMode.EndOfVideo -> if (current.videoId != playback.videoId) cancel()
            is SleepMode.EndOfChapter -> {
                if (current.videoId != playback.videoId) cancel()
                else if (playback.isPlaying && playback.position >= stopAt(current)) {
                    val stopAt = stopAt(current)
                    cancel()
                    return Action.Expire(stopAt)
                }
            }
            null -> {}
        }
        return Action.None
    }

    /** A seek behind the end of the chapter leaves it, so the timer no longer applies. */
    fun onSeeked(playback: Playback) {
        val current = mode as? SleepMode.EndOfChapter ?: return
        if (playback.position >= current.endSeconds) cancel()
    }

    /** Whether the video that ended is the one to stop with, so that the next one must not start. */
    fun takeEndOfVideo(videoId: String): Boolean {
        val target = when (val current = mode) {
            is SleepMode.EndOfVideo -> current.videoId
            is SleepMode.EndOfChapter -> current.videoId
            else -> return false
        }
        if (target != videoId) return false
        cancel()
        return true
    }

    /** How long until the next [update] matters, null while only changes of the playback do. */
    fun nextCheckMs(playback: Playback): Long? = when (val current = mode) {
        is SleepMode.Duration -> endsAtMs?.let { max(0, it - now()) }
        is SleepMode.EndOfChapter ->
            if (!playback.isPlaying || playback.speed <= 0) null
            else max(4, ((stopAt(current) - playback.position) / playback.speed * 1000).toLong())
        else -> null
    }

    private fun stopAt(mode: SleepMode.EndOfChapter) = max(0.0, mode.endSeconds - CHAPTER_END_MARGIN_SECONDS)

    companion object {
        const val MIN_MINUTES = 5
        const val MAX_MINUTES = 120
        const val STEP_MINUTES = 5
        private const val CHAPTER_END_MARGIN_SECONDS = 0.05
    }
}
