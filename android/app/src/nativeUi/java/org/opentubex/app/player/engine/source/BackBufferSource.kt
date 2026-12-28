package org.opentubex.app.player.engine.source

import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.LoadingInfo
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.exoplayer.source.MediaPeriod
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.SampleStream
import androidx.media3.exoplayer.source.TrackGroupArray
import androidx.media3.exoplayer.source.WrappingMediaSource
import androidx.media3.exoplayer.trackselection.ExoTrackSelection
import androidx.media3.exoplayer.upstream.Allocator

/**
 * Keeps less of what has played than the player asks for, whose own back buffer
 * has a fixed length however much memory the video takes.
 */
@OptIn(UnstableApi::class)
internal class BackBufferSource(source: MediaSource, private val playerBackBufferUs: Long, private val backBufferUs: () -> Long) : WrappingMediaSource(source) {
    override fun createPeriod(id: MediaSource.MediaPeriodId, allocator: Allocator, startPositionUs: Long): MediaPeriod =
        Period(super.createPeriod(id, allocator, startPositionUs))

    override fun releasePeriod(mediaPeriod: MediaPeriod) = super.releasePeriod((mediaPeriod as Period).period)

    private inner class Period(val period: MediaPeriod) : MediaPeriod, MediaPeriod.Callback {
        private var callback: MediaPeriod.Callback? = null

        override fun discardBuffer(positionUs: Long, toKeyframe: Boolean) =
            period.discardBuffer(positionUs + (playerBackBufferUs - backBufferUs()).coerceAtLeast(0), toKeyframe)

        override fun prepare(callback: MediaPeriod.Callback, positionUs: Long) {
            this.callback = callback
            period.prepare(this, positionUs)
        }

        override fun onPrepared(mediaPeriod: MediaPeriod) {
            callback?.onPrepared(this)
        }

        override fun onContinueLoadingRequested(source: MediaPeriod) {
            callback?.onContinueLoadingRequested(this)
        }

        override fun maybeThrowPrepareError() = period.maybeThrowPrepareError()
        override fun getTrackGroups(): TrackGroupArray = period.trackGroups
        override fun getStreamKeys(trackSelections: List<ExoTrackSelection>) = period.getStreamKeys(trackSelections)
        override fun selectTracks(
            selections: Array<ExoTrackSelection?>, mayRetainStreamFlags: BooleanArray, streams: Array<SampleStream?>,
            streamResetFlags: BooleanArray, positionUs: Long,
        ) = period.selectTracks(selections, mayRetainStreamFlags, streams, streamResetFlags, positionUs)
        override fun readDiscontinuity() = period.readDiscontinuity()
        override fun setUsesStreamPrerollFlags() = period.setUsesStreamPrerollFlags()
        override fun seekToUs(positionUs: Long) = period.seekToUs(positionUs)
        override fun getAdjustedSeekPositionUs(positionUs: Long, seekParameters: SeekParameters) = period.getAdjustedSeekPositionUs(positionUs, seekParameters)
        override fun getBufferedPositionUs() = period.bufferedPositionUs
        override fun getNextLoadPositionUs() = period.nextLoadPositionUs
        override fun continueLoading(loadingInfo: LoadingInfo) = period.continueLoading(loadingInfo)
        override fun isLoading() = period.isLoading
        override fun reevaluateBuffer(positionUs: Long) = period.reevaluateBuffer(positionUs)
        override fun setEndPositionUs(endPositionUs: Long) = period.setEndPositionUs(endPositionUs)
    }
}
