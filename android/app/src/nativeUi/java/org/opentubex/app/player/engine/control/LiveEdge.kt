package org.opentubex.app.player.engine.control

import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.hls.HlsManifest

/**
 * Whether a live stream plays at its latest moment, and how far behind it is.
 *
 * Playlists list whole segments, so their edge moves in steps while playback
 * moves smoothly. The distance is therefore measured to an edge that advances
 * with the clock, between the one of the playlist and one segment past it.
 */
internal class LiveEdge {
    private var smoothedEdge = 0.0
    private var smoothedAtMs = 0L
    var isAtEdge = false
        private set

    fun reset() {
        smoothedAtMs = 0
        isAtEdge = false
    }

    /** The seconds behind the edge, or 0 while playback counts as live. */
    @OptIn(UnstableApi::class)
    fun update(player: Player): Double {
        val timeline = player.currentTimeline
        if (timeline.isEmpty) return 0.0
        val window = timeline.getWindow(player.currentMediaItemIndex, Timeline.Window())
        if (!window.isLive || window.defaultPositionUs == C.TIME_UNSET) return 0.0
        val start = window.positionInFirstPeriodUs / 1e6
        val step = (window.manifest as? HlsManifest)?.mediaPlaylist?.targetDurationUs?.div(1e6) ?: 1.0
        return measure(start + window.defaultPositionUs / 1e6, start + player.currentPosition / 1000.0, step, SystemClock.elapsedRealtime())
    }

    /** All times are seconds of the media timeline. */
    fun measure(edge: Double, position: Double, segmentDuration: Double, nowMs: Long): Double {
        val elapsed = (nowMs - smoothedAtMs) / 1000.0
        val projected = if (smoothedAtMs != 0L && elapsed < segmentDuration) smoothedEdge + elapsed else edge
        smoothedEdge = projected.coerceIn(edge, edge + segmentDuration)
        smoothedAtMs = nowMs
        val behind = smoothedEdge - position
        // Once live, it takes a little more to fall behind, so that the display does not flicker.
        isAtEdge = behind < if (isAtEdge) 2 else 1
        return if (isAtEdge) 0.0 else behind
    }
}
