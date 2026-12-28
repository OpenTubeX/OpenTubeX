package org.opentubex.app.player.engine.sabr

import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/**
 * Which part of a live SABR stream can be played. Its segments are numbered,
 * and their times are estimated from the head that the server reports and the
 * target duration. Segments can be shorter or longer, so older footage can
 * start seconds away from its estimate. Loading therefore starts with the
 * segment that contains the wanted time and goes on from the one delivered.
 *
 * All times are milliseconds of the media timeline.
 */
internal class SabrLiveWindow(initial: SabrLiveHead, private val targetDurationMs: Double) {
    @Volatile var head = initial
        private set
    private var headRefreshedAtMs = Long.MIN_VALUE

    /**
     * Playback starts a few segments behind the head, at or before the maximum
     * seekable time. SABR delivers no segment that starts after it, which can be
     * as close as two segments behind the head. Playing from there leaves no time
     * to fetch the next segment before playback reaches it, so stay at least a
     * segment further behind.
     */
    val delayMs: Double = max(endOf(initial.sequenceNumber) - initial.maxSeekableTimeMs, 4 * targetDurationMs)

    private fun endOf(sequenceNumber: Int): Double = head.timeMs + (sequenceNumber - head.sequenceNumber + 1) * targetDurationMs

    /** Audio and video requests can report heads out of order. Returns whether this one is new. */
    fun onHead(next: SabrLiveHead): Boolean {
        if (next.sequenceNumber < head.sequenceNumber) return false
        head = next
        return true
    }

    private fun segmentsSinceHead(nowMs: Long): Long = max(0, floor((nowMs - head.receivedAtMs) / targetDurationMs).toLong())

    /**
     * The newest segment to expect. Segments past the head become available every
     * target duration. Expect them for a while, as a stream that stops producing
     * them reports no new head.
     */
    fun lastSequenceNumber(nowMs: Long): Int = head.sequenceNumber + min(segmentsSinceHead(nowMs), MAX_PREDICTED_SEGMENTS).toInt()

    /**
     * Whether to ask for the head. Without media requests, such as while paused,
     * nothing reports it, so do that once the predictions run out.
     */
    fun takeHeadRefresh(nowMs: Long): Boolean {
        if (segmentsSinceHead(nowMs) <= MAX_PREDICTED_SEGMENTS) return false
        if (headRefreshedAtMs != Long.MIN_VALUE && nowMs - headRefreshedAtMs < targetDurationMs) return false
        headRefreshedAtMs = nowMs
        return true
    }

    fun endMs(nowMs: Long): Double = endOf(lastSequenceNumber(nowMs))

    /** The oldest time that can be played. */
    fun startMs(nowMs: Long): Double = min(head.minSeekableTimeMs.toDouble(), endMs(nowMs) - targetDurationMs)

    /** The latest time to play, where live playback starts. */
    fun liveEdgeMs(nowMs: Long): Double = max(startMs(nowMs), endMs(nowMs) - delayMs)

    private companion object {
        const val MAX_PREDICTED_SEGMENTS = 3L
    }
}
