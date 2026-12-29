package org.opentubex.app.player.engine.tracks

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.TrackGroup
import androidx.media3.common.util.Clock
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.source.chunk.Chunk
import androidx.media3.exoplayer.source.chunk.MediaChunk
import androidx.media3.exoplayer.source.chunk.MediaChunkIterator
import androidx.media3.exoplayer.trackselection.AdaptiveTrackSelection
import androidx.media3.exoplayer.trackselection.BaseTrackSelection
import androidx.media3.exoplayer.trackselection.TrackSelection
import androidx.media3.exoplayer.upstream.BandwidthMeter

/**
 * The video of one source. It holds every stream the device can play, so that
 * a change of [VideoPolicy] only changes which one the next segment comes from.
 */
@OptIn(UnstableApi::class)
internal class VideoSelection(
    group: TrackGroup,
    private val streams: List<VideoStream>,
    private val policy: VideoPolicy,
    private val bandwidthMeter: BandwidthMeter,
) : BaseTrackSelection(group, IntArray(streams.size) { streams[it].index }, TrackSelection.TYPE_UNSET) {
    private val pick = policy.state.pick
    private var applied: VideoPolicy.State? = null
    private var replacedBuffers = policy.state.replaceBuffer
    private var fixedIndex = 0
    /** Chooses among the streams of automatic quality. Null while a quality is fixed. */
    private var adaptive: Adaptive? = null
    private var playbackSpeed = 1f
    private var isEnabled = false
    private var isReplacingBuffer = false

    init { applyPolicy() }

    private fun applyPolicy() {
        val state = policy.state
        if (state === applied) return
        val previous = applied
        applied = state
        val decision = VideoPolicy.decide(streams, state)
        if (state.replaceBuffer != replacedBuffers) {
            replacedBuffers = state.replaceBuffer
            isReplacingBuffer = true
        }
        if (decision.fixed != null) {
            fixedIndex = indexOf(decision.fixed)
            useAdaptive(null)
            return
        }
        val tracks = decision.auto.toIntArray().also(IntArray::sort)
        val current = adaptive
        if (previous != null && current != null && current.allowed.contentEquals(tracks)) return
        useAdaptive(Adaptive(trackGroup, tracks, bandwidthMeter))
    }

    private fun useAdaptive(next: Adaptive?) {
        if (isEnabled) adaptive?.disable()
        adaptive = next
        next?.onPlaybackSpeed(playbackSpeed)
        if (isEnabled) next?.enable()
    }

    override fun enable() {
        isEnabled = true
        adaptive?.enable()
    }

    override fun disable() {
        isEnabled = false
        adaptive?.disable()
    }

    override fun onPlaybackSpeed(playbackSpeed: Float) {
        this.playbackSpeed = playbackSpeed
        adaptive?.onPlaybackSpeed(playbackSpeed)
    }

    override fun getSelectedIndex(): Int = adaptive?.let { indexOf(it.selectedIndexInTrackGroup) } ?: fixedIndex
    override fun getSelectionReason(): Int = adaptive?.selectionReason ?: C.SELECTION_REASON_MANUAL
    override fun getSelectionData(): Any? = null
    override fun getLatestBitrateEstimate(): Long = adaptive?.latestBitrateEstimate ?: C.RATE_UNSET_INT.toLong()

    override fun updateSelectedTrack(
        playbackPositionUs: Long,
        bufferedDurationUs: Long,
        availableDurationUs: Long,
        queue: List<MediaChunk>,
        mediaChunkIterators: Array<MediaChunkIterator>,
    ) {
        applyPolicy()
        val adaptive = adaptive ?: return
        val iterators = Array(adaptive.length()) { mediaChunkIterators[indexOf(adaptive.getIndexInTrackGroup(it))] }
        adaptive.updateSelectedTrack(playbackPositionUs, bufferedDurationUs, availableDurationUs, queue, iterators)
    }

    override fun excludeTrack(index: Int, exclusionDurationMs: Long): Boolean {
        val adaptive = adaptive ?: return false
        val inner = adaptive.indexOf(getIndexInTrackGroup(index))
        return inner != C.INDEX_UNSET && adaptive.excludeTrack(inner, exclusionDurationMs)
    }

    override fun isTrackExcluded(index: Int, nowMs: Long): Boolean {
        val adaptive = adaptive ?: return false
        val inner = adaptive.indexOf(getIndexInTrackGroup(index))
        return inner != C.INDEX_UNSET && adaptive.isTrackExcluded(inner, nowMs)
    }

    /** Drops buffered segments in the previous quality, but keeps a few seconds so that playback does not stall. */
    override fun evaluateQueueSize(playbackPositionUs: Long, queue: List<MediaChunk>): Int {
        applyPolicy()
        if (isReplacingBuffer) {
            isReplacingBuffer = false
            val target = selectedFormat
            val kept = queue.indexOfFirst { it.startTimeUs > playbackPositionUs + REPLACE_MARGIN_US && it.trackFormat !== target }
            if (kept >= 0) return kept
        }
        return adaptive?.evaluateQueueSize(playbackPositionUs, queue) ?: queue.size
    }

    override fun shouldCancelChunkLoad(playbackPositionUs: Long, loadingChunk: Chunk, queue: List<MediaChunk>): Boolean {
        applyPolicy()
        return isReplacingBuffer && loadingChunk.trackFormat !== selectedFormat &&
            loadingChunk.startTimeUs != C.TIME_UNSET && loadingChunk.startTimeUs > playbackPositionUs + REPLACE_MARGIN_US
    }

    /** A pick of the viewer makes a different selection, for which the player loads the video again. */
    override fun equals(other: Any?): Boolean = super.equals(other) && (other as VideoSelection).let { it.pick == pick && it.policy === policy }
    override fun hashCode(): Int = 31 * super.hashCode() + pick

    /** [allowed] are the tracks in ascending order. */
    private class Adaptive(group: TrackGroup, val allowed: IntArray, bandwidthMeter: BandwidthMeter) : AdaptiveTrackSelection(
        group, allowed, TrackSelection.TYPE_UNSET, bandwidthMeter,
        DEFAULT_MIN_DURATION_FOR_QUALITY_INCREASE_MS.toLong(),
        DEFAULT_MAX_DURATION_FOR_QUALITY_DECREASE_MS.toLong(),
        DEFAULT_MIN_DURATION_TO_RETAIN_AFTER_DISCARD_MS.toLong(),
        DEFAULT_MAX_WIDTH_TO_DISCARD, DEFAULT_MAX_HEIGHT_TO_DISCARD,
        BANDWIDTH_FRACTION, DEFAULT_BUFFERED_FRACTION_TO_LIVE_EDGE_FOR_QUALITY_INCREASE,
        emptyList(), Clock.DEFAULT,
    )

    private companion object {
        /** How long the previous quality goes on after the network or the visibility changed. */
        const val REPLACE_MARGIN_US = 5_000_000L
        /** How much of the measured bandwidth a quality may need, as Shaka's upgrade target. */
        const val BANDWIDTH_FRACTION = 0.85f
    }
}
