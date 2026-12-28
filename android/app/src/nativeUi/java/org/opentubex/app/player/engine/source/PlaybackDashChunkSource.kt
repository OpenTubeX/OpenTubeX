package org.opentubex.app.player.engine.source

import androidx.annotation.OptIn
import androidx.media3.common.C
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
import kotlin.math.abs

/**
 * Like Media3's own source of DASH segments, which goes on with the next number
 * when the format changes. YouTube's formats usually have the same segments,
 * but some videos have formats that differ, for which the time decides.
 */
@OptIn(UnstableApi::class)
internal class PlaybackDashChunkSource(
    extractors: ChunkExtractor.Factory, errorThrower: LoaderErrorThrower, manifest: DashManifest, exclusions: BaseUrlExclusionList,
    periodIndex: Int, adaptationSetIndices: IntArray, selection: ExoTrackSelection, trackType: Int, data: DataSource,
    private val elapsedRealtimeOffsetMs: Long, hasEventTrack: Boolean, captionFormats: List<Format>,
    eventHandler: PlayerEmsgHandler.PlayerTrackEmsgHandler?, playerId: PlayerId, private val prefetch: SegmentPrefetch?,
) : DefaultDashChunkSource(
    extractors, errorThrower, manifest, exclusions, periodIndex, adaptationSetIndices, selection, trackType, data,
    elapsedRealtimeOffsetMs, /* maxSegmentsPerLoad = */ 1, hasEventTrack, captionFormats, eventHandler, playerId, null,
) {
    private var previous: MediaChunk? = null

    override fun getNextChunk(loadingInfo: LoadingInfo, loadPositionUs: Long, queue: List<MediaChunk>, out: ChunkHolder) {
        previous = queue.lastOrNull()
        super.getNextChunk(loadingInfo, loadPositionUs, queue, out)
        previous = null
    }

    override fun newMediaChunk(
        representationHolder: RepresentationHolder, dataSource: DataSource, trackType: Int, trackFormat: Format, trackSelectionReason: Int,
        trackSelectionData: Any?, firstSegmentNum: Long, maxSegmentCount: Int, seekTimeUs: Long, nowPeriodTimeUs: Long,
        cmcdDataFactory: CmcdData.Factory?,
    ): Chunk {
        val before = previous
        val differs = before != null && before.trackFormat !== trackFormat && before.endTimeUs != C.TIME_UNSET &&
            abs(representationHolder.getSegmentStartTimeUs(firstSegmentNum) - before.endTimeUs) > ALIGNMENT_TOLERANCE_US
        val segment = if (differs) representationHolder.getSegmentNum(before!!.endTimeUs + ALIGNMENT_TOLERANCE_US) else firstSegmentNum
        prefetch?.let { follow(it, representationHolder, segment, trackType) }
        return super.newMediaChunk(
            representationHolder, dataSource, trackType, trackFormat, trackSelectionReason, trackSelectionData, segment,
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
