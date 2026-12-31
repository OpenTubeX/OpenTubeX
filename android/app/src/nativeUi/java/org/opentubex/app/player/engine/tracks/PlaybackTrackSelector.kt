package org.opentubex.app.player.engine.tracks

import android.util.Pair
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MimeTypes
import androidx.media3.common.Timeline
import androidx.media3.common.TrackGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.RendererCapabilities
import androidx.media3.exoplayer.RendererConfiguration
import androidx.media3.exoplayer.source.MediaSource.MediaPeriodId
import androidx.media3.exoplayer.trackselection.ExoTrackSelection
import androidx.media3.exoplayer.trackselection.FixedTrackSelection
import androidx.media3.exoplayer.trackselection.MappingTrackSelector
import kotlinx.coroutines.flow.MutableStateFlow
import org.opentubex.app.player.engine.sabr.SabrManifestSource

/**
 * What to play of one source. It travels with the media item, so a source that
 * loads ahead already follows the choices made for it.
 */
class TrackPolicy {
    val video = VideoPolicy()
    @Volatile var audio = AudioChoice()
    /** Null shows no captions that are part of the stream. */
    @Volatile var textId: String? = null
    /** For audio only playback, and audio in the background. */
    @Volatile var isVideoDisabled = false
    @Volatile var disabledAudioFormats: Set<String> = emptySet()

    /** The streams of the source that the device can play, known once it has loaded. */
    @Volatile var streams = Streams()
        internal set

    /** The SABR session of the source, for its live captions. */
    internal val sabrSource = MutableStateFlow<SabrManifestSource?>(null)

    data class Streams(val video: List<VideoStream> = emptyList(), val audio: List<AudioStream> = emptyList(), val text: List<TextStream> = emptyList())
}

/** Captions that are part of the stream, such as those of HLS playlists. */
data class TextStream(val id: String, val label: String?, val language: String?, val isMatroska: Boolean)

/** Selects tracks by the rules of the shared code instead of Media3's own. */
@OptIn(UnstableApi::class)
internal class PlaybackTrackSelector : MappingTrackSelector() {
    /** Selects again after a change of the policy that takes effect at once. */
    fun reselect() = invalidate(null)

    override fun selectTracks(
        mappedTrackInfo: MappedTrackInfo,
        rendererFormatSupports: Array<Array<IntArray>>,
        rendererMixedMimeTypeAdaptationSupport: IntArray,
        mediaPeriodId: MediaPeriodId,
        timeline: Timeline,
    ): Pair<Array<RendererConfiguration?>, Array<ExoTrackSelection?>> {
        val policy = policyOf(mediaPeriodId, timeline)
        val selections = arrayOfNulls<ExoTrackSelection>(mappedTrackInfo.rendererCount)
        var streams = TrackPolicy.Streams()
        for (renderer in selections.indices) {
            val groups = (0 until mappedTrackInfo.getTrackGroups(renderer).length).map { mappedTrackInfo.getTrackGroups(renderer)[it] }
            if (groups.isEmpty()) continue
            val supports = rendererFormatSupports[renderer]
            selections[renderer] = when (mappedTrackInfo.getRendererType(renderer)) {
                C.TRACK_TYPE_VIDEO -> {
                    val (group, video) = groups.zip(supports.asIterable(), VideoFormats::streams).let { all ->
                        val largest = all.indices.maxBy { index -> all[index].size }
                        groups[largest] to all[largest]
                    }
                    streams = streams.copy(video = video)
                    if (video.isEmpty() || policy.isVideoDisabled) null
                    else VideoSelection(group, video, policy.video, bandwidthMeter)
                }
                C.TRACK_TYPE_AUDIO -> selectAudio(groups, supports, policy) { streams = streams.copy(audio = it) }
                C.TRACK_TYPE_TEXT -> selectText(groups, policy) { streams = streams.copy(text = it) }
                else -> null
            }
        }
        policy.streams = streams
        val configurations = Array(selections.size) { renderer ->
            RendererConfiguration.DEFAULT.takeIf { selections[renderer] != null || mappedTrackInfo.getRendererType(renderer) == C.TRACK_TYPE_NONE }
        }
        return Pair(configurations, selections)
    }

    private fun policyOf(mediaPeriodId: MediaPeriodId, timeline: Timeline): TrackPolicy {
        if (timeline.isEmpty) return TrackPolicy()
        val periodIndex = timeline.getIndexOfPeriod(mediaPeriodId.periodUid)
        if (periodIndex == C.INDEX_UNSET) return TrackPolicy()
        val window = timeline.getWindow(timeline.getPeriod(periodIndex, Timeline.Period()).windowIndex, Timeline.Window())
        return window.mediaItem.localConfiguration?.tag as? TrackPolicy ?: TrackPolicy()
    }

    private inline fun selectAudio(
        groups: List<TrackGroup>, supports: Array<IntArray>, policy: TrackPolicy, report: (List<AudioStream>) -> Unit,
    ): ExoTrackSelection? {
        val places = ArrayList<kotlin.Pair<TrackGroup, Int>>()
        val streams = ArrayList<AudioStream>()
        for ((groupIndex, group) in groups.withIndex()) {
            for (index in 0 until group.length) {
                if (RendererCapabilities.getFormatSupport(supports[groupIndex][index]) != C.FORMAT_HANDLED) continue
                val stream = VideoFormats.audioStream(group.getFormat(index), streams.size)
                streams += if (stream.id in policy.disabledAudioFormats) stream.copy(isDisabled = true) else stream
                places += group to index
            }
        }
        report(streams)
        val chosen = AudioSelectionRules.choose(streams, policy.audio) ?: return null
        val (group, index) = places[chosen.index]
        return FixedTrackSelection(group, index)
    }

    private inline fun selectText(groups: List<TrackGroup>, policy: TrackPolicy, report: (List<TextStream>) -> Unit): ExoTrackSelection? {
        var selection: ExoTrackSelection? = null
        val streams = groups.flatMapIndexed { groupIndex, group ->
            // The interface draws the captions, which it can't with those that are pictures
            (0 until group.length).filter { index -> group.getFormat(index).let { it.sampleMimeType !in PICTURE_CAPTIONS && it.codecs !in PICTURE_CAPTIONS } }.map { index ->
                val format = group.getFormat(index)
                TextStream(format.id ?: "$groupIndex-$index", format.label, format.language, format.containerMimeType in MATROSKA).also {
                    if (it.id == policy.textId) selection = FixedTrackSelection(group, index)
                }
            }
        }
        report(streams)
        return selection
    }
}

private val PICTURE_CAPTIONS = setOf(MimeTypes.APPLICATION_PGS, MimeTypes.APPLICATION_VOBSUB, MimeTypes.APPLICATION_DVBSUBS)
private val MATROSKA = setOf(MimeTypes.VIDEO_MATROSKA, MimeTypes.VIDEO_WEBM)
