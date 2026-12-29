package org.opentubex.app.player.engine.sabr

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.TrackGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.TransferListener
import androidx.media3.exoplayer.LoadingInfo
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.exoplayer.analytics.PlayerId
import androidx.media3.exoplayer.drm.DrmSessionEventListener
import androidx.media3.exoplayer.drm.DrmSessionManager
import androidx.media3.exoplayer.source.DefaultCompositeSequenceableLoaderFactory
import androidx.media3.exoplayer.source.MediaPeriod
import androidx.media3.exoplayer.source.MediaSourceEventListener
import androidx.media3.exoplayer.source.SampleStream
import androidx.media3.exoplayer.source.SequenceableLoader
import androidx.media3.exoplayer.source.TrackGroupArray
import androidx.media3.exoplayer.source.chunk.ChunkSampleStream
import androidx.media3.exoplayer.trackselection.ExoTrackSelection
import androidx.media3.exoplayer.upstream.Allocator
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy

/** The audio and the video of a SABR stream, each loaded by a [SabrChunkSource]. */
@OptIn(UnstableApi::class)
internal class SabrMediaPeriod(
    private val session: SabrSession,
    private val playback: SabrPlayback,
    private val tracks: SabrTracks,
    private val durationUs: Long,
    private val live: SabrChunkSource.Live?,
    private val allocator: Allocator,
    private val transferListener: TransferListener?,
    private val loadErrors: LoadErrorHandlingPolicy,
    private val events: MediaSourceEventListener.EventDispatcher,
    private val drmEvents: DrmSessionEventListener.EventDispatcher,
    private val playerId: PlayerId,
    private val throwSourceError: () -> Unit,
) : MediaPeriod, SequenceableLoader.Callback<ChunkSampleStream<SabrChunkSource>> {
    private val groups = TrackGroupArray(*tracks.groups.toTypedArray())
    private val loaders = DefaultCompositeSequenceableLoaderFactory()
    private var callback: MediaPeriod.Callback? = null
    private var streams = emptyList<ChunkSampleStream<SabrChunkSource>>()
    private var loader: SequenceableLoader = loaders.empty()

    override fun prepare(callback: MediaPeriod.Callback, positionUs: Long) {
        this.callback = callback
        playback.positionUs = positionUs
        callback.onPrepared(this)
    }

    override fun maybeThrowPrepareError() = throwSourceError()
    override fun getTrackGroups(): TrackGroupArray = groups

    override fun selectTracks(
        selections: Array<ExoTrackSelection?>, mayRetainStreamFlags: BooleanArray, streams: Array<SampleStream?>,
        streamResetFlags: BooleanArray, positionUs: Long,
    ): Long {
        playback.positionUs = positionUs
        for (index in selections.indices) {
            @Suppress("UNCHECKED_CAST")
            val stream = streams[index] as ChunkSampleStream<SabrChunkSource>?
            val selection = selections[index]
            if (stream != null && (selection == null || !mayRetainStreamFlags[index])) {
                stream.release()
                streams[index] = null
            } else if (stream != null && selection != null) {
                stream.chunkSource.updateSelection(selection)
            }
        }
        // Both are known before either loads, as each request names both formats.
        for (index in selections.indices) {
            val selection = selections[index] ?: continue
            if (streams[index] != null) continue
            streams[index] = newStream(selection, positionUs)
            streamResetFlags[index] = true
        }
        @Suppress("UNCHECKED_CAST")
        this.streams = streams.filterNotNull() as List<ChunkSampleStream<SabrChunkSource>>
        loader = loaders.create(this.streams, this.streams.map { listOf(it.primaryTrackType) })
        return positionUs
    }

    private fun newStream(selection: ExoTrackSelection, positionUs: Long): ChunkSampleStream<SabrChunkSource> {
        val group = selection.trackGroup
        val isVideo = group.type == C.TRACK_TYPE_VIDEO
        val source = SabrChunkSource(
            session, playback, if (isVideo) playback.video else playback.audio, group.type, tracks.of(group), selection, durationUs, live,
            transferListener, playerId,
        )
        return ChunkSampleStream(
            group.type, null, null, source, this, allocator, positionUs, DrmSessionManager.DRM_UNSUPPORTED, drmEvents, loadErrors, events,
            /* handleInitialDiscontinuity = */ false, C.TIME_UNSET, null,
        )
    }

    private fun updateBuffered() {
        for (stream in streams) {
            (if (stream.primaryTrackType == C.TRACK_TYPE_VIDEO) playback.video else playback.audio).bufferedUntilUs = stream.bufferedPositionUs
        }
    }

    fun requestLoading() {
        callback?.onContinueLoadingRequested(this)
    }

    override fun onContinueLoadingRequested(source: ChunkSampleStream<SabrChunkSource>) = requestLoading()

    override fun discardBuffer(positionUs: Long, toKeyframe: Boolean) = streams.forEach { it.discardBuffer(positionUs, toKeyframe) }

    override fun reevaluateBuffer(positionUs: Long) {
        playback.positionUs = positionUs
        loader.reevaluateBuffer(positionUs)
        updateBuffered()
    }

    override fun continueLoading(loadingInfo: LoadingInfo): Boolean {
        playback.positionUs = loadingInfo.playbackPositionUs
        updateBuffered()
        return loader.continueLoading(loadingInfo)
    }

    override fun isLoading(): Boolean = loader.isLoading
    override fun getNextLoadPositionUs(): Long = loader.nextLoadPositionUs
    override fun getBufferedPositionUs(): Long = loader.bufferedPositionUs
    override fun readDiscontinuity(): Long = C.TIME_UNSET

    override fun seekToUs(positionUs: Long): Long {
        playback.positionUs = positionUs
        for (stream in streams) stream.seekToUs(positionUs)
        updateBuffered()
        return positionUs
    }

    override fun getAdjustedSeekPositionUs(positionUs: Long, seekParameters: SeekParameters): Long =
        streams.firstOrNull { it.primaryTrackType == C.TRACK_TYPE_VIDEO }?.getAdjustedSeekPositionUs(positionUs, seekParameters) ?: positionUs

    override fun setEndPositionUs(endPositionUs: Long): Long {
        for (stream in streams) stream.setEndPositionUs(endPositionUs)
        return endPositionUs
    }

    fun release() {
        for (stream in streams) stream.release()
        streams = emptyList()
        callback = null
    }
}

/** The formats of a manifest in groups for the player: one for the video, and one for each audio format. */
@OptIn(UnstableApi::class)
internal class SabrTracks(video: List<SabrTrack>, audio: List<SabrTrack>) {
    private val byGroup: Map<TrackGroup, List<SabrTrack>> = buildMap {
        if (video.isNotEmpty()) put(TrackGroup("video", *video.map(SabrTrack::format).toTypedArray()), video)
        for (track in audio) put(TrackGroup("audio-${track.id}", track.format), listOf(track))
    }
    val groups: List<TrackGroup> = byGroup.keys.toList()

    fun of(group: TrackGroup): List<SabrTrack> = byGroup.getValue(group)
}
