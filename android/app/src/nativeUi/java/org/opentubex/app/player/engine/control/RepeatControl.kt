package org.opentubex.app.player.engine.control

import androidx.media3.common.Player

/** Repeats the whole video or its A-B range. */
internal class RepeatControl(
    private val player: Player,
    /** Calls back whenever playback reaches a position by itself. Returns what ends that. */
    private val atPosition: (seconds: Double, action: () -> Unit) -> () -> Unit,
    private val onRepeat: () -> Unit,
) {
    var isLooping = false
        private set
    var range = AbRange()
        private set
    private var removeMark: (() -> Unit)? = null

    /** The media starts over by itself until the viewer leaves it, which is no choice of theirs. */
    var isEndless = false

    /** The length of the video in seconds, null while it is unknown and for live streams, which do not repeat. */
    private var duration: Double? = null

    /** Another video plays, which does not repeat before the viewer wants it to. */
    fun reset() {
        isLooping = false
        range = AbRange()
        update(null)
    }

    fun update(duration: Double?) {
        this.duration = duration
        player.repeatMode = if (isLooping || isEndless) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
        removeMark?.invoke()
        removeMark = null
        if (duration == null || !range.isEnabled || !range.isComplete(duration)) return
        val start = range.start ?: return
        val end = range.end ?: return
        // The end of the media ends playback before a mark there could be reached. A range that is too short for the margin needs its own end.
        val latest = duration - END_MARGIN_SECONDS
        removeMark = atPosition(if (latest - start < AbRange.MIN_LENGTH) end else minOf(end, latest)) { repeatFrom(start) }
    }

    fun setLooping(loops: Boolean) {
        isLooping = loops
        update(duration)
    }

    /** An incomplete or invalid range is kept, but does not repeat. */
    fun setRange(next: AbRange) {
        range = next
        // The menu offers either of them, so a loop from before would have nothing to end it.
        if (duration?.let(next::isComplete) == true) isLooping = false
        update(duration)
    }

    /** Turns on the range when it is complete, else the loop. Turning off ends both. */
    fun toggle() {
        val duration = duration ?: return
        when {
            isLooping || range.isEnabled -> {
                range = range.copy(isEnabled = false)
                isLooping = false
            }
            range.isComplete(duration) -> range = range.copy(isEnabled = true)
            else -> isLooping = true
        }
        update(duration)
    }

    /** A range up to the end of the video ends together with it. Returns whether it starts again. */
    fun repeatsAtEnd(): Boolean {
        val duration = duration ?: return false
        if (!range.isEnabled || !range.isComplete(duration)) return false
        repeatFrom(range.start ?: return false)
        return true
    }

    private fun repeatFrom(start: Double) {
        player.seekTo((start * 1000).toLong())
        onRepeat()
    }

    private companion object {
        const val END_MARGIN_SECONDS = 0.1
    }
}
