package org.opentubex.app.player.engine.tracks

import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** One video encoding of the current source, with what the device can do with it. */
data class VideoStream(
    /** Its position among the video streams of the source. */
    val index: Int,
    /** Identifies the format within the source, such as by its itag. */
    val id: String,
    val width: Int,
    val height: Int,
    val frameRate: Float,
    val codecs: String?,
    val bitrate: Int,
    val hdr: HdrType = HdrType.SDR,
    /** Whether a hardware decoder plays it. */
    val hardware: Boolean = false,
    /** Whether the device keeps up with its size and frame rate. */
    val smooth: Boolean = false,
    /** Whether it failed before, such as in a decoder or with its server. */
    val isDisabled: Boolean = false,
    val isStereoscopic: Boolean = false,
) {
    val codecFamily: String get() = codecFamily(codecs)

    /** The conventional name of the resolution, null when the size is unknown. */
    val quality: Int? get() = videoQuality(width, height)
}

enum class HdrType { SDR, HDR, DOLBY_VISION }

/**
 * The resolution as its usual number, such as 1080. Ultrawide streams count as
 * the height of their 16:9 equivalent, and portrait ones by their width.
 */
fun videoQuality(width: Int, height: Int): Int? {
    if (width <= 0 || height <= 0) return null
    val short = min(width, height)
    val long = max(width, height)
    return if (long.toDouble() / short > 16.0 / 9) (long * 9 / 16.0).roundToInt() else short
}

/** For example `av01` for `av01.0.12M.08`. */
fun codecFamily(codecs: String?): String = when (val prefix = codecs.orEmpty().substringBefore('.').substringBefore(',').lowercase()) {
    "avc3" -> "avc1"
    "hev1" -> "hvc1"
    "vp9" -> "vp09"
    else -> prefix
}

/** The rules by which the player picks among video streams, see src/renderer/helpers/player. */
internal object VideoSelectionRules {
    /** Lower is better. */
    private val CODEC_EFFICIENCY = mapOf("avc1" to 1.0, "vp8" to 1.0, "vp09" to 0.9, "hvc1" to 0.85, "av01" to 0.7)
    /** The codecs to fall back to once every chosen stream is disabled, cheapest to decode first. */
    private val FALLBACK_CODECS = listOf("avc1", "vp09", "vp9")
    /** The qualities that the fallback for auto picks from, highest first. */
    private val AUTO_FALLBACKS = listOf(1080, 720, 480, 360, 240, 144)

    fun codecPrefixes(preference: String): List<String> = when (preference) {
        "av1" -> listOf("av01")
        "vp9" -> listOf("vp09", "vp9")
        "h264" -> listOf("avc1")
        else -> emptyList()
    }

    /** The fallback only applies to a preferred codec, and a codec cannot replace itself. */
    fun fallbackCodecPrefixes(preference: String, fallback: String): List<String> =
        if (preference == "auto" || preference == fallback) emptyList() else codecPrefixes(fallback)

    /** The streams in the first of the codecs that is available. */
    private fun filterByFirstCodec(streams: List<VideoStream>, codecs: List<String>): List<VideoStream> {
        for (codec in codecs) {
            val matching = streams.filter { it.codecs.orEmpty().startsWith(codec) }
            if (matching.isNotEmpty()) return matching
        }
        return emptyList()
    }

    /**
     * The streams in the preferred codec. Without any, the fallback codec replaces
     * the others, but only at the resolutions it has. Some videos have a codec at a
     * single resolution, which would otherwise take away the rest of them.
     */
    private fun codecCandidates(streams: List<VideoStream>, preferred: List<String>, fallback: List<String>): List<VideoStream> {
        filterByFirstCodec(streams, preferred).ifEmpty { null }?.let { return it }
        val replacing = filterByFirstCodec(streams, fallback).toSet()
        val replaced = replacing.mapTo(HashSet()) { it.quality ?: 0 }
        return streams.filter { it in replacing || (it.quality ?: 0) !in replaced }
    }

    /** Hardware decoding counts double, so that software AV1 does not tie with hardware VP9. */
    private fun decodingScore(stream: VideoStream) = (if (stream.hardware) 2 else 0) + (if (stream.smooth) 1 else 0)

    /**
     * The streams that automatic quality chooses from: for each width the ones
     * the device decodes best, then for each resolution the codec of its stream
     * with the lowest bitrate.
     */
    private fun autoStreams(streams: List<VideoStream>, preferred: List<String>): List<VideoStream> {
        val inCodec = filterByFirstCodec(streams, preferred).ifEmpty { streams }
        val bestScores = HashMap<Int, Int>()
        for (stream in inCodec) bestScores.merge(stream.width, decodingScore(stream), ::max)
        val candidates = inCodec.filter { decodingScore(it) == bestScores[it.width] }

        val sorted = candidates.sortedWith { a, b ->
            when {
                a.bitrate > 0 && b.bitrate > 0 && a.bitrate != b.bitrate -> a.bitrate.compareTo(b.bitrate)
                a.width != b.width -> a.width.compareTo(b.width)
                else -> (CODEC_EFFICIENCY[a.codecFamily] ?: 1.0).compareTo(CODEC_EFFICIENCY[b.codecFamily] ?: 1.0)
            }
        }
        val codecs = HashMap<List<Any>, String>()
        for (stream in sorted) codecs.putIfAbsent(resolutionGroup(stream), stream.codecFamily)
        return candidates.filter { codecs[resolutionGroup(it)] == it.codecFamily }
    }

    private fun resolutionGroup(stream: VideoStream): List<Any> =
        listOf(stream.width, stream.height, stream.frameRate.roundToInt(), stream.hdr)

    /**
     * The streams in the fallback codec with a higher resolution than the chosen
     * ones offer. Limited to hardware decoding, as decoding high resolutions in
     * software drops frames and drains the battery.
     */
    private fun higherFallbacks(chosen: List<VideoStream>, streams: List<VideoStream>, fallback: List<String>): List<VideoStream> {
        if (fallback.isEmpty()) return emptyList()
        val highest = chosen.maxOfOrNull { it.quality ?: 0 } ?: 0
        return autoStreams(streams.filter { stream ->
            fallback.any { stream.codecs.orEmpty().startsWith(it) } && stream.hardware && (stream.quality ?: 0) > highest
        }, emptyList())
    }

    /**
     * What automatic quality chooses from. Streams that failed before are left
     * out, but the choice is made with them: automatic quality then drops to
     * another resolution of the same codec, instead of handing the resolution to
     * a codec that is harder to decode. Only when every chosen stream is disabled
     * does it fall back to another codec.
     */
    fun autoStreams(streams: List<VideoStream>, preferred: List<String>, fallback: List<String>): List<VideoStream> {
        val playable = streams.filterNot(VideoStream::isDisabled)
        val chosenWithDisabled = autoStreams(codecCandidates(streams, preferred, fallback), emptyList())
        val chosen = chosenWithDisabled.filterNot(VideoStream::isDisabled)
        return if (chosen.isNotEmpty()) chosen + higherFallbacks(chosenWithDisabled, playable, fallback).filterNot(chosen::contains)
        else autoStreams(playable, preferred + fallback + FALLBACK_CODECS)
    }

    /**
     * The stream for a chosen quality: that quality, else the closest one below
     * it, else the lowest.
     */
    fun streamForQuality(streams: List<VideoStream>, quality: Int): VideoStream? {
        val sized = streams.filter { it.width > 0 && it.height > 0 }.ifEmpty { return streams.firstOrNull() }
        val isPortrait = sized[0].height > sized[0].width
        fun size(stream: VideoStream) = if (isPortrait) stream.width else stream.height
        val matches = sized.filter { it.quality == quality }
            .ifEmpty { sized.filter { (it.quality ?: 0) < quality } }
            .ifEmpty { sized.minOf(::size).let { lowest -> sized.filter { size(it) == lowest } } }
        return matches.maxByOrNull(::size)
    }

    /**
     * The quality that a stored `auto` falls back to while the streams do not
     * support it: the highest one that fits the short side of the screen in
     * pixels. It cannot step down on a slow connection, so it stops at 1080p.
     */
    fun autoFallbackQuality(screenShortSide: Int): Int = AUTO_FALLBACKS.firstOrNull { it <= screenShortSide } ?: AUTO_FALLBACKS.last()

    /** The limit for metered and roaming networks, as a height. Null does not limit. */
    fun networkLimit(metered: Boolean, roaming: Boolean, meteredLimit: String, roamingLimit: String): Int? =
        listOfNotNull(meteredLimit.toIntOrNull().takeIf { metered }, roamingLimit.toIntOrNull().takeIf { roaming }).minOrNull()

    /**
     * The most pixels automatic quality may pick within a limit. Counting the
     * pixels of the limit's 16:9 size matches how qualities are named for
     * portrait and ultrawide videos.
     */
    fun maxPixels(limit: Int?): Long = if (limit == null) Long.MAX_VALUE else (limit * 8 + 8) / 9 * 2L * limit

    /** Leaves out what is larger than the player shows, but keeps the next larger size. */
    fun restrictToViewport(streams: List<VideoStream>, viewportWidth: Int, viewportHeight: Int): List<VideoStream> {
        if (viewportWidth <= 0 || viewportHeight <= 0) return streams
        val fitting = streams.filter { it.width >= viewportWidth && it.height >= viewportHeight }.minByOrNull { it.width.toLong() * it.height }
            ?: return streams
        return streams.filter { it.width <= fitting.width && it.height <= fitting.height }
    }
}
