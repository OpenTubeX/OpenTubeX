package org.opentubex.app.player.engine.control

import kotlin.math.max
import kotlin.math.min

/** The part of a video that repeats, in seconds. Either end can still be missing. */
data class AbRange(val start: Double? = null, val end: Double? = null, val isEnabled: Boolean = false) {
    enum class Problem { END_NOT_AFTER_START, OUTSIDE_DURATION }

    /** Why the range cannot repeat, null when nothing is wrong with what is set. */
    fun problem(duration: Double): Problem? {
        fun isInvalid(point: Double?) = point != null && (!point.isFinite() || point < 0)
        fun isBehind(point: Double?) = point != null && duration.isFinite() && duration >= 0 && point > duration
        return when {
            isInvalid(start) || isInvalid(end) || isBehind(start) || isBehind(end) -> Problem.OUTSIDE_DURATION
            start != null && end != null && end <= start -> Problem.END_NOT_AFTER_START
            else -> null
        }
    }

    fun isComplete(duration: Double) = start != null && end != null && problem(duration) == null

    /** Moves the start to [value], but not behind the end or out of what can be played. */
    fun withStart(value: Double, seekable: ClosedFloatingPointRange<Double>): AbRange {
        val latest = min(end?.let { it - MIN_LENGTH } ?: seekable.endInclusive, seekable.endInclusive)
        return copy(start = min(max(value, seekable.start), max(seekable.start, latest)))
    }

    fun withEnd(value: Double, seekable: ClosedFloatingPointRange<Double>): AbRange {
        val earliest = start?.let { it + MIN_LENGTH } ?: seekable.start
        return copy(end = max(min(value, seekable.endInclusive), min(seekable.endInclusive, earliest)))
    }

    companion object {
        /** The shortest range that can be set, in seconds. */
        const val MIN_LENGTH = 0.05
    }
}
