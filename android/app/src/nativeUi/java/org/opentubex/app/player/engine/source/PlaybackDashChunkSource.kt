package org.opentubex.app.player.engine.source

import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.util.Util
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.exoplayer.LoadingInfo
import androidx.media3.exoplayer.analytics.PlayerId
import androidx.media3.exoplayer.dash.BaseUrlExclusionList
import androidx.media3.exoplayer.dash.DashChunkSource
import androidx.media3.exoplayer.dash.DefaultDashChunkSource
import androidx.media3.exoplayer.dash.PlayerEmsgHandler
import androidx.media3.exoplayer.dash.manifest.DashManifest
import androidx.media3.exoplayer.source.chunk.BundledChunkExtractor
import androidx.media3.exoplayer.source.chunk.Chunk
import androidx.media3.exoplayer.source.chunk.ChunkExtractor
import androidx.media3.exoplayer.source.chunk.ChunkHolder
import androidx.media3.exoplayer.source.chunk.MediaChunk
import androidx.media3.exoplayer.trackselection.ExoTrackSelection
import androidx.media3.exoplayer.upstream.CmcdConfiguration
import androidx.media3.exoplayer.upstream.CmcdData
import androidx.media3.exoplayer.upstream.LoaderErrorThrower

/**
 * Like Media3's own source of DASH segments, which goes on with the next number
 * when the format changes. YouTube's formats usually have the same segments,
 * but some videos have formats that differ, for which the time decides.
 */
@OptIn(UnstableApi::class)
internal class PlaybackDashChunkSource(
    extractors: ChunkExtractor.Factory, errorThrower: LoaderErrorThrower, manifest: DashManifest, exclusions: BaseUrlExclusionList,
    periodIndex: Int, adaptationSetIndices: IntArray, private var selection: ExoTrackSelection, trackType: Int, private val data: DataSource,
    private val elapsedRealtimeOffsetMs: Long, hasEventTrack: Boolean, captionFormats: List<Format>,
    eventHandler: PlayerEmsgHandler.PlayerTrackEmsgHandler?, playerId: PlayerId, private val prefetch: SegmentPrefetch?,
) : DefaultDashChunkSource(
    extractors, errorThrower, manifest, exclusions, periodIndex, adaptationSetIndices, selection, trackType, data,
    elapsedRealtimeOffsetMs, /* maxSegmentsPerLoad = */ 1, hasEventTrack, captionFormats, eventHandler, playerId, null,
) {
    override fun updateTrackSelection(trackSelection: ExoTrackSelection) {
        super.updateTrackSelection(trackSelection)
        selection = trackSelection
    }

    override fun getNextChunk(loadingInfo: LoadingInfo, loadPositionUs: Long, queue: List<MediaChunk>, out: ChunkHolder) =
        super.getNextChunk(loadingInfo, loadPositionUs, if (queue.isEmpty()) queue else queue.dropLast(1) + Previous(queue.last()), out)

    /**
     * Stands for the last chunk of the queue. Media3 asks it for the next number again after it has selected
     * the format, and decides with that whether the stream ends.
     */
    private inner class Previous(private val chunk: MediaChunk) : MediaChunk(
        data, chunk.dataSpec, chunk.trackFormat, chunk.trackSelectionReason, chunk.trackSelectionData, chunk.startTimeUs, chunk.endTimeUs,
        chunk.chunkIndex, chunk.steeredPathwayId,
    ) {
        override fun getNextChunkIndex(): Long = numberAfter(chunk)
        override fun isLoadCompleted() = chunk.isLoadCompleted
        override fun load() = Unit
        override fun cancelLoad() = Unit
    }

    private fun numberAfter(chunk: MediaChunk): Long {
        val next = chunk.nextChunkIndex
        val stream = representationHolders[selection.selectedIndex]
        if (chunk.trackFormat === selection.selectedFormat || stream.segmentIndex == null || stream.segmentCount == 0L) return next
        val fromUs = chunk.endTimeUs + ALIGNMENT_TOLERANCE_US
        val segment = stream.getSegmentNum(fromUs)
        // Behind the end of the stream it is still the last one.
        return if (stream.getSegmentEndTimeUs(segment) <= fromUs) segment + 1 else segment
    }

    override fun newMediaChunk(
        representationHolder: RepresentationHolder, dataSource: DataSource, trackType: Int, trackFormat: Format, trackSelectionReason: Int,
        trackSelectionData: Any?, firstSegmentNum: Long, maxSegmentCount: Int, seekTimeUs: Long, nowPeriodTimeUs: Long,
        cmcdDataFactory: CmcdData.Factory?,
    ): Chunk {
        prefetch?.let { follow(it, representationHolder, firstSegmentNum, trackType) }
        return super.newMediaChunk(
            representationHolder, dataSource, trackType, trackFormat, trackSelectionReason, trackSelectionData, firstSegmentNum,
            maxSegmentCount, seekTimeUs, nowPeriodTimeUs, cmcdDataFactory,
        )
    }

    private fun follow(prefetch: SegmentPrefetch, stream: RepresentationHolder, from: Long, trackType: Int) {
        val last = minOf(from + prefetch.limit, stream.getLastAvailableSegmentNum(Util.msToUs(Util.getNowUnixTimeMs(elapsedRealtimeOffsetMs))))
        prefetch.follow("$trackType:${stream.representation.format.id}", (from..last).map {
            val url = stream.getSegmentUrl(it)
            SegmentPrefetch.Segment(url.resolveUri(stream.selectedBaseUrl.url), url.start, url.length)
        })
    }

    class Factory(private val data: DataSource.Factory, private val prefetch: SegmentPrefetch? = null) : DashChunkSource.Factory {
        override fun createDashChunkSource(
            manifestLoaderErrorThrower: LoaderErrorThrower, manifest: DashManifest, baseUrlExclusionList: BaseUrlExclusionList,
            periodIndex: Int, adaptationSetIndices: IntArray, trackSelection: ExoTrackSelection, trackType: Int,
            elapsedRealtimeOffsetMs: Long, enableEventMessageTrack: Boolean, closedCaptionFormats: List<Format>,
            playerEmsgHandler: PlayerEmsgHandler.PlayerTrackEmsgHandler?, transferListener: TransferListener?, playerId: PlayerId,
            cmcdConfiguration: CmcdConfiguration?,
        ): DashChunkSource {
            val source = (prefetch ?: data).createDataSource()
            if (transferListener != null) source.addTransferListener(transferListener)
            return PlaybackDashChunkSource(
                BundledChunkExtractor.Factory(), manifestLoaderErrorThrower, manifest, baseUrlExclusionList, periodIndex, adaptationSetIndices,
                trackSelection, trackType, source, elapsedRealtimeOffsetMs, enableEventMessageTrack, closedCaptionFormats, playerEmsgHandler, playerId, prefetch,
            )
        }
    }

    private companion object {
        /** Audio and video of the same segment can end this far apart. */
        const val ALIGNMENT_TOLERANCE_US = 100_000L
    }
}
