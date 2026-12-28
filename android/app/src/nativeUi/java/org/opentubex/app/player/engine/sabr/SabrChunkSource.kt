package org.opentubex.app.player.engine.sabr

import android.net.Uri
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.util.Util
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener
import androidx.media3.exoplayer.LoadingInfo
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.exoplayer.analytics.PlayerId
import androidx.media3.exoplayer.source.BehindLiveWindowException
import androidx.media3.exoplayer.source.chunk.BundledChunkExtractor
import androidx.media3.exoplayer.source.chunk.Chunk
import androidx.media3.exoplayer.source.chunk.ChunkExtractor
import androidx.media3.exoplayer.source.chunk.ChunkHolder
import androidx.media3.exoplayer.source.chunk.ChunkSource
import androidx.media3.exoplayer.source.chunk.ContainerMediaChunk
import androidx.media3.exoplayer.source.chunk.InitializationChunk
import androidx.media3.exoplayer.source.chunk.MediaChunk
import androidx.media3.exoplayer.source.chunk.MediaChunkIterator
import androidx.media3.exoplayer.trackselection.ExoTrackSelection
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.extractor.ChunkIndex
import java.io.IOException

/** A format of a SABR manifest, as Media3 describes it. */
internal class SabrTrack(
    val id: SabrFormatId,
    val format: Format,
    val isDrc: Boolean = false,
    val isVoiceBoost: Boolean = false,
)

/**
 * What requests tell the server about the whole playback, which the streams of
 * the audio and the video share. Written on the playback thread.
 */
internal class SabrPlayback(
    private val bandwidthEstimate: () -> Long,
    /** The size of the player in pixels. */
    private val viewport: () -> Pair<Int, Int>,
    /** The server fails without a video format, so audio only requests name the worst one. */
    private val worstVideo: SabrFormatId,
    private val likelyAudio: SabrFormatId,
) {
    class Stream {
        @Volatile var track: SabrTrack? = null
        /** Whether complete segments of it are loaded. */
        @Volatile var hasBuffer = false
        @Volatile var bufferedUntilUs = 0L
        /** The source that loads it, as a replaced one can end after its successor started. */
        var owner: Any? = null
    }

    val audio = Stream()
    val video = Stream()
    @Volatile var positionUs = 0L
    @Volatile var speed = 1f

    fun bufferedAheadSeconds(): Double {
        // The value of a stream that has loaded completely is the smallest one there is.
        val until = listOf(audio, video).filter { it.track != null }
            .minOfOrNull { if (it.bufferedUntilUs == C.TIME_END_OF_SOURCE) Double.POSITIVE_INFINITY else it.bufferedUntilUs.toDouble() } ?: return 0.0
        return ((until - positionUs) / 1e6).coerceAtLeast(0.0)
    }

    fun context(kind: SabrStreamKind, format: SabrFormatId, ranges: List<SabrBufferedRange>): SabrRequestContext {
        val (width, height) = viewport()
        val audioTrack = audio.track
        val isAudio = kind == SabrStreamKind.AUDIO
        val isVideo = kind == SabrStreamKind.VIDEO
        return SabrRequestContext(
            audioFormat = if (isAudio) format else audioTrack?.id ?: likelyAudio,
            videoFormat = if (isVideo) format else video.track?.id ?: worstVideo,
            captionFormat = format.takeIf { kind == SabrStreamKind.TEXT },
            bufferedRanges = ranges,
            drcEnabled = audioTrack?.isDrc == true,
            voiceBoostEnabled = audioTrack?.isVoiceBoost == true,
            bandwidthEstimate = bandwidthEstimate(),
            playbackRate = speed,
            viewportWidth = width,
            viewportHeight = height,
            bufferedAheadSeconds = ::bufferedAheadSeconds,
            currentPlaybackRate = { speed },
        )
    }

    /** Keeps the server from sending audio and video. */
    fun everythingBuffered(): List<SabrBufferedRange> =
        listOf(SabrBufferedRange.everything(audio.track?.id ?: likelyAudio), SabrBufferedRange.everything(video.track?.id ?: worstVideo))

    /** What to report as buffered for a segment of the audio or the video, whose loaded segments cover [own]. */
    fun ranges(isAudio: Boolean, own: SabrBufferedRange?): List<SabrBufferedRange> {
        if (!audio.hasBuffer && !video.hasBuffer) return emptyList()
        val audioFormat = audio.track?.id
        val videoFormat = video.track?.id
        return if (isAudio) listOfNotNull(own, videoFormat?.takeIf { video.hasBuffer }?.let(SabrBufferedRange::everything))
        else listOfNotNull(audioFormat?.let(SabrBufferedRange::everything), own)
    }
}

/** Chooses the segments of the audio or the video of a SABR stream. */
@OptIn(UnstableApi::class)
internal class SabrChunkSource(
    private val session: SabrSession,
    private val playback: SabrPlayback,
    private val stream: SabrPlayback.Stream,
    private val trackType: Int,
    private val tracks: List<SabrTrack>,
    private var selection: ExoTrackSelection,
    private val durationUs: Long,
    /** Null for videos. */
    private val live: Live?,
    private val transferListener: TransferListener?,
    private val playerId: PlayerId,
) : ChunkSource {
    class Live(val window: SabrLiveWindow, val targetDurationMs: Long)

    private class Representation(val track: SabrTrack, val extractor: ChunkExtractor) {
        var index: ChunkIndex? = null
    }

    /** A live segment, whose number and time are only known once it arrives. */
    class LiveChunk(
        private val source: SabrDataSource, dataSpec: DataSpec, format: Format, reason: Int, startTimeUs: Long, endTimeUs: Long,
        clippedStartTimeUs: Long, number: Long, extractor: ChunkExtractor,
    ) : ContainerMediaChunk(
        source, dataSpec, format, reason, null, startTimeUs, endTimeUs, clippedStartTimeUs, C.TIME_UNSET, number, 1, 0, extractor,
    ) {
        val segment: SabrSegment? get() = source.segment
    }

    private val isAudio = trackType == C.TRACK_TYPE_AUDIO
    private val kind = if (isAudio) SabrStreamKind.AUDIO else SabrStreamKind.VIDEO
    private val representations = HashMap<Format, Representation>()
    private var fatalError: IOException? = null

    init {
        stream.owner = this
        stream.track = selectedTrack()
        stream.hasBuffer = false
    }

    fun updateSelection(next: ExoTrackSelection) {
        selection = next
        stream.track = selectedTrack()
    }

    private fun selectedTrack(): SabrTrack = selection.selectedFormat.let { format -> tracks.first { it.format === format } }

    private fun newExtractor(format: Format): ChunkExtractor =
        checkNotNull(BundledChunkExtractor.Factory().createProgressiveMediaExtractor(trackType, format, false, emptyList(), null, playerId))

    override fun getAdjustedSeekPositionUs(positionUs: Long, seekParameters: SeekParameters): Long {
        val index = representations.values.firstNotNullOfOrNull(Representation::index) ?: return positionUs
        val segment = index.getChunkIndex(positionUs)
        val firstUs = index.timesUs[segment]
        val secondUs = if (firstUs < positionUs && segment < index.length - 1) index.timesUs[segment + 1] else firstUs
        return seekParameters.resolveSeekPositionUs(positionUs, firstUs, secondUs)
    }

    override fun maybeThrowError() {
        fatalError?.let { throw it }
    }

    override fun getPreferredQueueSize(playbackPositionUs: Long, queue: List<MediaChunk>): Int =
        if (fatalError != null) queue.size else selection.evaluateQueueSize(playbackPositionUs, queue)

    override fun shouldCancelLoad(playbackPositionUs: Long, loadingChunk: Chunk, queue: List<MediaChunk>): Boolean =
        fatalError == null && selection.shouldCancelChunkLoad(playbackPositionUs, loadingChunk, queue)

    override fun getNextChunk(loadingInfo: LoadingInfo, loadPositionUs: Long, queue: List<MediaChunk>, out: ChunkHolder) {
        if (fatalError != null) return
        playback.positionUs = loadingInfo.playbackPositionUs
        playback.speed = loadingInfo.playbackSpeed
        stream.hasBuffer = queue.any(MediaChunk::isLoadCompleted)
        selection.updateSelectedTrack(
            loadingInfo.playbackPositionUs, loadPositionUs - loadingInfo.playbackPositionUs, C.TIME_UNSET, queue,
            Array(selection.length()) { MediaChunkIterator.EMPTY },
        )
        val track = selectedTrack()
        stream.track = track
        if (live != null) nextLiveChunk(live, track, loadPositionUs, queue, out) else nextChunk(track, loadPositionUs, queue, out)
    }

    private fun nextChunk(track: SabrTrack, loadPositionUs: Long, queue: List<MediaChunk>, out: ChunkHolder) {
        val representation = representations.getOrPut(track.format) { Representation(track, newExtractor(track.format)) }
        val index = representation.index
        if (index == null || representation.extractor.sampleFormats == null) {
            val request = SabrRequest(kind, track.id, isInit = true, resolution = resolution(track))
            out.chunk = InitializationChunk(
                dataSource(request, emptyList()), dataSpec(request), track.format, selection.selectionReason, null, representation.extractor,
            )
            return
        }
        val previous = queue.lastOrNull()
        val number = when {
            previous == null -> index.getChunkIndex(loadPositionUs)
            previous.trackFormat === track.format -> previous.nextChunkIndex.toInt()
            // Formats usually have the same segments, but not all videos do.
            else -> index.getChunkIndex(previous.endTimeUs + SEGMENT_TOLERANCE_US).let {
                if (index.timesUs[it] + index.durationsUs[it] <= previous.endTimeUs + SEGMENT_TOLERANCE_US) it + 1 else it
            }
        }
        if (number >= index.length || index.timesUs[number] >= durationUs) {
            out.endOfStream = true
            return
        }
        val startUs = index.timesUs[number]
        val endUs = startUs + index.durationsUs[number]
        val request = SabrRequest(kind, track.id, sequenceNumber = number + 1, playerTimeMs = roundToMs(startUs), resolution = resolution(track))
        out.chunk = ContainerMediaChunk(
            dataSource(request, playback.ranges(isAudio, bufferedRange(track, index, queue))), dataSpec(request), track.format,
            selection.selectionReason, null, startUs, endUs,
            if (previous == null) loadPositionUs else C.TIME_UNSET,
            if (endUs > durationUs) durationUs else C.TIME_UNSET,
            number.toLong(), 1, 0, representation.extractor,
        )
    }

    /** The loaded segments, whose positions count from zero up to the one that would follow. */
    private fun bufferedRange(track: SabrTrack, index: ChunkIndex, queue: List<MediaChunk>): SabrBufferedRange? {
        val loaded = queue.filter(MediaChunk::isLoadCompleted)
        if (loaded.isEmpty()) return null
        val startMs = roundToMs(loaded.first().startTimeUs)
        val end = loaded.last()
        return SabrBufferedRange(
            track.id, startMs, roundToMs(end.endTimeUs) - startMs,
            loaded.first().chunkIndex.toInt(), end.nextChunkIndex.toInt().coerceAtMost(index.length - 1),
        )
    }

    private fun nextLiveChunk(live: Live, track: SabrTrack, loadPositionUs: Long, queue: List<MediaChunk>, out: ChunkHolder) {
        val now = SystemClock.elapsedRealtime()
        val targetMs = live.targetDurationMs
        val previous = (queue.lastOrNull() as LiveChunk?)?.segment
        val request: SabrRequest
        val startMs: Long
        if (previous == null) {
            // Playback starts with the segment that contains the position, wherever it begins.
            val timeMs = Util.usToMs(loadPositionUs).coerceAtMost(live.window.endMs(now).toLong() - targetMs / 2)
            startMs = timeMs - targetMs / 2
            request = SabrRequest(kind, track.id, playerTimeMs = timeMs, resolution = resolution(track), targetDurationMs = targetMs)
        } else {
            startMs = previous.startMs + targetMs
            val number = previous.sequenceNumber + 1
            if (startMs + targetMs < live.window.startMs(now)) {
                fatalError = BehindLiveWindowException()
                return
            }
            if (number > live.window.lastSequenceNumber(now)) return
            // Segments can be shorter than their target, so ask for the middle of this one.
            request = SabrRequest(
                kind, track.id, sequenceNumber = number, playerTimeMs = startMs + targetMs / 2, resolution = resolution(track), targetDurationMs = targetMs,
            )
        }
        val number = request.sequenceNumber ?: live.window.head.sequenceNumber
        out.chunk = LiveChunk(
            dataSource(request, playback.ranges(isAudio, bufferedLiveRange(track, queue, targetMs))), dataSpec(request), track.format,
            selection.selectionReason, Util.msToUs(startMs), Util.msToUs(startMs + targetMs),
            if (previous == null) loadPositionUs else C.TIME_UNSET, number.toLong(),
            // Live segments bring their own initialization data.
            newExtractor(track.format),
        )
    }

    private fun bufferedLiveRange(track: SabrTrack, queue: List<MediaChunk>, targetMs: Long): SabrBufferedRange? {
        val loaded = queue.filter(MediaChunk::isLoadCompleted).mapNotNull { (it as LiveChunk).segment }
        if (loaded.isEmpty()) return null
        val first = loaded.first()
        val last = loaded.last()
        return SabrBufferedRange(track.id, first.startMs, last.startMs + targetMs - first.startMs, first.sequenceNumber, last.sequenceNumber)
    }

    private fun resolution(track: SabrTrack): Int? = if (isAudio) null else track.format.height.takeIf { it > 0 } ?: 360

    private fun dataSource(request: SabrRequest, ranges: List<SabrBufferedRange>): SabrDataSource =
        SabrDataSource(session, request, playback.context(kind, request.format, ranges), REQUEST_TIMEOUT_MS)
            .also { source: DataSource -> transferListener?.let(source::addTransferListener) }

    /** SABR has one address for everything, so this only tells requests apart in logs and events. */
    private fun dataSpec(request: SabrRequest) = DataSpec(
        Uri.parse("sabr:$kind?format=${Uri.encode(request.format.toString())}&" + if (request.isInit) "init" else "segment=${request.sequenceNumber}")
    )

    override fun onChunkLoadCompleted(chunk: Chunk) {
        if (chunk is InitializationChunk) {
            val representation = representations[chunk.trackFormat] ?: return
            representation.index = representation.extractor.chunkIndex
            if (representation.index == null) fatalError = IOException("The format ${representation.track.id} has no segment index")
        }
    }

    /** SABR sessions have one server and a fixed quality, so there is nothing else to load instead. */
    override fun onChunkLoadError(
        chunk: Chunk, cancelable: Boolean, loadErrorInfo: LoadErrorHandlingPolicy.LoadErrorInfo, loadErrorHandlingPolicy: LoadErrorHandlingPolicy,
    ) = false

    override fun release() {
        for (representation in representations.values) representation.extractor.release()
        if (stream.owner !== this) return
        stream.owner = null
        stream.track = null
        stream.hasBuffer = false
    }

    companion object {
        /** Covers all attempts to get a segment, which can include waiting for the server's pacing. */
        const val REQUEST_TIMEOUT_MS = 60_000L
        private const val SEGMENT_TOLERANCE_US = 100_000L

        /** The server answers with the segment that contains a time, so rounding down could ask for the one before. */
        private fun roundToMs(timeUs: Long) = (timeUs + 500) / 1000
    }
}
