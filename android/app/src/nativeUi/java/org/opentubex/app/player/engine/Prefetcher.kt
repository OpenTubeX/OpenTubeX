package org.opentubex.app.player.engine

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil
import kotlin.math.ceil
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import org.opentubex.app.player.engine.source.MediaHttp
import org.opentubex.app.player.engine.source.MediaPrefixes
import org.opentubex.app.player.engine.source.PlaybackFormat
import org.opentubex.app.player.engine.source.PlaybackSource
import org.opentubex.app.player.engine.tracks.AudioChoice
import org.opentubex.app.player.engine.tracks.AudioSelectionRules
import org.opentubex.app.player.engine.tracks.AudioStream
import org.opentubex.app.player.engine.tracks.HdrType
import org.opentubex.app.player.engine.tracks.TrackPolicy
import org.opentubex.app.player.engine.tracks.VideoFormats
import org.opentubex.app.player.engine.tracks.VideoPolicy
import org.opentubex.app.player.engine.tracks.VideoStream

/** The streams of a video that opens now or plays next, see src/nativeCore/watch/mediaPrefixCache.js. */
@Serializable
class UpcomingMedia(
    val videoId: String,
    /** It follows the video that plays, which goes on loading. */
    val isUpcoming: Boolean = false,
    val startSeconds: Double = 0.0,
    /** Whether [startSeconds] is known, instead of a guess that must not replace a known one. */
    val isExactStart: Boolean = false,
    /** Saves data by leaving out the media itself. */
    val onlyIndex: Boolean = false,
    /** `auto` or a resolution. */
    val quality: String = "1080",
    val onlyAudio: Boolean = false,
    val audioLanguage: String? = null,
    val stableVolume: Boolean = false,
    val formats: List<Stream> = emptyList(),
) {
    @Serializable
    class Stream(
        val url: String,
        val mimeType: String,
        val bitrate: Int = 0,
        val width: Int = 0,
        val height: Int = 0,
        val frameRate: Float = 0f,
        val length: Long? = null,
        val indexStart: Long,
        val indexEnd: Long,
        val language: String? = null,
        val isOriginal: Boolean = true,
        val isDrc: Boolean = false,
    ) {
        val isAudio get() = mimeType.startsWith("audio/")
        val codecs get() = Regex("codecs=\"?([^\"]+)\"?").find(mimeType)?.groupValues?.get(1)
    }
}

/**
 * Loads the beginning of the streams that a video will start with, before its
 * page has asked for them: `init`, index and the first seconds, or the segment
 * at the position that it goes on from.
 */
@OptIn(UnstableApi::class)
internal class Prefetcher(
    private val context: Context,
    private val scope: CoroutineScope,
    private val http: MediaHttp,
    /** Applies the settings and the network to the video policy. */
    private val applyQuality: (LoadedVideo) -> Unit,
    private val bandwidth: () -> Long,
) {
    private class Group(val videoId: String, var startSeconds: Double) {
        var job: Job? = null
        private val ranges = ArrayList<MediaPrefixes.Range>()
        private var isCanceled = false

        /** Called by the threads that load. Returns false once nobody wants the video any more. */
        @Synchronized
        fun add(range: MediaPrefixes.Range): Boolean {
            if (!isCanceled) ranges += range
            return !isCanceled
        }

        fun cancel() {
            job?.cancel()
            val open = synchronized(this) {
                isCanceled = true
                ranges.filterNot { it.isComplete }
            }
            for (range in open) {
                // One whose request has not started yet sees this instead.
                range.end()
                range.call?.cancel()
            }
        }
    }

    /** The video that opens, and the one that plays after it. */
    private var opened: Group? = null
    private var upcoming: Group? = null

    /** The viewer opens this video, so another one that they left may stop loading. */
    fun open(videoId: String) {
        if (opened?.videoId == videoId) return
        opened?.cancel()
        opened = upcoming?.takeIf { it.videoId == videoId }?.also { upcoming = null }
    }

    fun clear() {
        opened?.cancel()
        opened = null
        upcoming?.cancel()
        upcoming = null
        http.prefixes.clear()
    }

    fun load(media: UpcomingMedia) {
        val start = media.startSeconds
        if (!media.isUpcoming) {
            open(media.videoId)
            // The page knows the place it goes on from better than the request for the streams does.
            if (opened != null && opened!!.startSeconds > 0 && start == 0.0 && !media.isExactStart) return
        } else if (upcoming?.videoId != media.videoId) {
            upcoming?.cancel()
            upcoming = null
        }
        val group = (if (media.isUpcoming) upcoming else opened) ?: Group(media.videoId, start)
        if (start > 0 || media.isExactStart) group.startSeconds = start
        if (media.isUpcoming) upcoming = group else opened = group
        val video = LoadedVideo(PlaybackRequest("", media.videoId, PlaybackSource(), format = if (media.onlyAudio) PlaybackFormat.AUDIO else PlaybackFormat.DASH, quality = media.quality), TrackPolicy())
        applyQuality(video)
        group.job?.cancel()
        group.job = scope.launch(Dispatchers.Default) {
            val audio = chooseAudio(media)
            val picture = if (media.onlyAudio) null else chooseVideo(media, video.policy.video.state)
            for (stream in listOfNotNull(picture, audio)) launch(Dispatchers.IO) { load(group, stream, start, media.onlyIndex) }
        }
    }

    private fun load(group: Group, stream: UpcomingMedia.Stream, start: Double, onlyIndex: Boolean) {
        val wantsSegment = start > 0 && !onlyIndex && "/mp4" in stream.mimeType
        load(group, stream, 0, if (onlyIndex || wantsSegment) stream.indexEnd else prefixEnd(stream))
        if (!wantsSegment) return
        val length = stream.indexEnd - stream.indexStart + 1
        if (length !in 1..MediaPrefixes.MAX_REMEMBERED_BYTES) return
        val index = ByteArray(length.toInt())
        val prefix = http.prefixes.find(stream.url, stream.indexStart, index.size.toLong()) ?: return
        var filled = 0
        while (filled < index.size) filled += prefix.read(stream.indexStart + filled, index, filled, index.size - filled).takeIf { it > 0 } ?: return
        val segment = MediaPrefixes.segmentAt(index, stream.indexStart, start) ?: return
        if (segment.last - segment.first < MediaPrefixes.MAX_REMEMBERED_BYTES) load(group, stream, segment.first, segment.last)
    }

    private fun load(group: Group, stream: UpcomingMedia.Stream, start: Long, end: Long) {
        val range = http.prefixes.add(stream.url, start, end) ?: return
        if (!group.add(range)) return range.end()
        http.prefixes.load(http.googleVideo, http.userAgent, stream.url, range)
    }

    private fun prefixEnd(stream: UpcomingMedia.Stream): Long {
        val seconds = if (stream.isAudio) AUDIO_SECONDS else VIDEO_SECONDS
        val media = ceil(stream.bitrate * seconds / 8).toLong().coerceIn(if (stream.isAudio) AUDIO_BYTES else VIDEO_BYTES)
        return minOf((stream.length ?: Long.MAX_VALUE) - 1, stream.indexEnd + media)
    }

    private fun chooseAudio(media: UpcomingMedia): UpcomingMedia.Stream? {
        val streams = media.formats.filter(UpcomingMedia.Stream::isAudio)
        val known = streams.mapIndexed { index, it ->
            val label = if (!it.isDrc) it.language else it.language?.let { language -> "$language (${AudioStream.STABLE_VOLUME})" } ?: AudioStream.STABLE_VOLUME
            AudioStream(index, "$index", label, it.language, it.codecs, it.bitrate, isOriginal = it.isOriginal, isDub = !it.isOriginal, hasRoles = true, isDrc = it.isDrc)
        }
        return AudioSelectionRules.choose(known, AudioChoice(channelLanguage = media.audioLanguage, stableVolume = media.stableVolume))?.let { streams[it.index] }
    }

    private fun chooseVideo(media: UpcomingMedia, state: VideoPolicy.State): UpcomingMedia.Stream? {
        val streams = media.formats.filterNot(UpcomingMedia.Stream::isAudio)
        val known = streams.mapIndexedNotNull(::videoStream)
        if (known.isEmpty()) return null
        val decision = VideoPolicy.decide(known, state)
        val index = decision.fixed ?: decision.auto.map { index -> known.first { it.index == index } }.let { allowed ->
            val budget = bandwidth() * BANDWIDTH_FRACTION
            (allowed.filter { it.bitrate <= budget }.maxByOrNull(VideoStream::bitrate) ?: allowed.minByOrNull(VideoStream::bitrate))?.index
        }
        return index?.let(streams::get)
    }

    /** What the device can do with a format, like the player finds out once it has the manifest. */
    private fun videoStream(index: Int, stream: UpcomingMedia.Stream): VideoStream? {
        val codecs = VideoFormats.completeCodecs(stream.codecs)
        val mimeType = MimeTypes.getMediaMimeType(codecs) ?: return null
        val format = Format.Builder().setSampleMimeType(mimeType).setCodecs(codecs).setWidth(stream.width).setHeight(stream.height).setFrameRate(stream.frameRate).build()
        val decoders = try {
            MediaCodecUtil.getDecoderInfos(mimeType, false, false)
        } catch (error: MediaCodecUtil.DecoderQueryException) {
            return null
        }
        val decoder = decoders.firstOrNull { it.isFormatSupported(context, format) } ?: decoders.firstOrNull() ?: return null
        return VideoStream(
            index, "$index", stream.width, stream.height, stream.frameRate, codecs, stream.bitrate,
            if (codecs.orEmpty().startsWith("vp09.02")) HdrType.HDR else HdrType.SDR, decoder.hardwareAccelerated, smooth = decoder.isFormatSupported(context, format),
        )
    }

    private companion object {
        /** Enough for the first segment, which lasts about five seconds, and ten for audio. */
        const val VIDEO_SECONDS = 6.8
        const val AUDIO_SECONDS = 11.0
        val VIDEO_BYTES = 262_144L..1_600_000L
        val AUDIO_BYTES = 196_608L..262_144L
        const val BANDWIDTH_FRACTION = 0.85
    }
}
