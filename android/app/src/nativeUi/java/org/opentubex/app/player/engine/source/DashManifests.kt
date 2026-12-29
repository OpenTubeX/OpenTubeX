package org.opentubex.app.player.engine.source

import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.ColorInfo
import androidx.media3.common.Format
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.dash.manifest.AdaptationSet
import androidx.media3.exoplayer.dash.manifest.DashManifest
import androidx.media3.exoplayer.dash.manifest.DashManifestParser
import androidx.media3.exoplayer.dash.manifest.Descriptor
import androidx.media3.exoplayer.dash.manifest.EventStream
import androidx.media3.exoplayer.dash.manifest.Location
import androidx.media3.exoplayer.dash.manifest.Period
import androidx.media3.exoplayer.dash.manifest.ProgramInformation
import androidx.media3.exoplayer.dash.manifest.ServiceDescriptionElement
import androidx.media3.exoplayer.dash.manifest.UtcTimingElement
import java.io.InputStream
import java.math.BigDecimal
import java.time.Instant
import org.opentubex.app.player.engine.tracks.VideoFormats

/**
 * Reads the DASH manifests that youtubei.js, yt-dlp and Invidious formats turn
 * into. YouTube lists each codec as a set of its own, though all of them have
 * the same segments, so they become one set that quality changes can switch in.
 */
@OptIn(UnstableApi::class)
internal class PlaybackDashParser(
    /** How long the video is, for manifests that do not say it. */
    private val durationSeconds: Double? = null,
) : DashManifestParser() {
    fun parse(manifest: String): DashManifest = super.parse(Uri.EMPTY, DashDurations.complete(manifest, durationSeconds).byteInputStream())

    override fun parse(uri: Uri, inputStream: InputStream): DashManifest =
        super.parse(uri, DashDurations.complete(inputStream.readBytes().decodeToString(), durationSeconds).byteInputStream())

    override fun buildFormat(
        id: String?, containerMimeType: String?, width: Int, height: Int, frameRate: Float, audioChannels: Int,
        audioSamplingRate: Int, bitrate: Int, language: String?, roleDescriptors: List<Descriptor>,
        accessibilityDescriptors: List<Descriptor>, codecs: String?, supplementalCodecs: String?, supplementalProfiles: String?,
        essentialProperties: List<Descriptor>, supplementalProperties: List<Descriptor>,
    ): Format {
        val format = super.buildFormat(
            id, containerMimeType, width, height, frameRate, audioChannels, audioSamplingRate, bitrate, language, roleDescriptors,
            accessibilityDescriptors, VideoFormats.completeCodecs(codecs), supplementalCodecs, supplementalProfiles, essentialProperties, supplementalProperties,
        )
        if (width <= 0 || format.colorInfo != null) return format
        val color = colorInfo(essentialProperties + supplementalProperties) ?: return format
        return format.buildUpon().setColorInfo(color).build()
    }

    /** The code points of ISO/IEC 23091-2, by which manifests tell HDR streams apart. */
    private fun colorInfo(properties: List<Descriptor>): ColorInfo? {
        fun code(name: String) = properties.firstOrNull { it.schemeIdUri == "urn:mpeg:mpegB:cicp:$name" }?.value?.toIntOrNull()
        val transfer = code("TransferCharacteristics") ?: return null
        return ColorInfo.Builder()
            .setColorTransfer(ColorInfo.isoTransferCharacteristicsToColorTransfer(transfer))
            .setColorSpace(code("ColourPrimaries")?.let(ColorInfo::isoColorPrimariesToColorSpace) ?: Format.NO_VALUE)
            .setColorRange(C.COLOR_RANGE_LIMITED)
            .build()
    }

    override fun buildPeriod(
        id: String?, startMs: Long, adaptationSets: List<AdaptationSet>, eventStreams: List<EventStream>, assetIdentifier: Descriptor?,
    ): Period {
        val video = adaptationSets.filter { it.type == C.TRACK_TYPE_VIDEO && it.representations.isNotEmpty() }
        if (video.size < 2) return super.buildPeriod(id, startMs, adaptationSets, eventStreams, assetIdentifier)
        val merged = AdaptationSet(
            video[0].id, C.TRACK_TYPE_VIDEO, video.flatMap(AdaptationSet::representations),
            emptyList(), emptyList(), emptyList(),
        )
        return super.buildPeriod(id, startMs, listOf(merged) + (adaptationSets - video.toSet()), eventStreams, assetIdentifier)
    }

    override fun buildMediaPresentationDescription(
        availabilityStartTime: Long, durationMs: Long, minBufferTimeMs: Long, dynamic: Boolean, minUpdateTimeMs: Long,
        timeShiftBufferDepthMs: Long, suggestedPresentationDelayMs: Long, publishTimeMs: Long, programInformation: ProgramInformation?,
        utcTiming: UtcTimingElement?, serviceDescription: ServiceDescriptionElement?, periods: List<Period>, locations: List<Location>,
    ): DashManifest = super.buildMediaPresentationDescription(
        availabilityStartTime, durationMs, minBufferTimeMs, dynamic, minUpdateTimeMs, timeShiftBufferDepthMs,
        // Without some delay, playback would wait for every update of the manifest.
        // The live manifests of yt-dlp are never updated and state their own delay.
        if (dynamic && minUpdateTimeMs != C.TIME_UNSET) minUpdateTimeMs * 2 else suggestedPresentationDelayMs,
        publishTimeMs, programInformation,
        // Without any, Media3 would ask a time server, past the app's proxy settings.
        utcTiming ?: if (dynamic) UtcTimingElement("urn:mpeg:dash:utc:direct:2014", Instant.now().toString()) else null,
        serviceDescription, periods, locations,
    )
}

/**
 * Media3 refuses a manifest without a readable duration, such as the `PTNaNS`
 * that youtubei.js writes for formats without one. Shaka Player plays them.
 */
internal object DashDurations {
    /** What Shaka Player gives a video without a duration. */
    private const val UNKNOWN_SECONDS = 4_294_967_296.0
    private val ATTRIBUTE = Regex("""\s(?:mediaPresentationDuration|minBufferTime|maxSegmentDuration|minimumUpdatePeriod|timeShiftBufferDepth|suggestedPresentationDelay|start|duration)\s*=\s*"(-?P[^"]*)"""")
    private val DURATION = Regex("""-?P(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(\d+H)?(\d+M)?(\d+(\.\d+)?S)?)?""")
    private val ROOT = Regex("""<(?:\w+:)?MPD\b[^>]*>""")
    private val PERIOD_DURATION = Regex("""<(?:\w+:)?Period\b[^>]*\sduration\s*=""")

    fun complete(manifest: String, seconds: Double?): String {
        val readable = manifest.replace(ATTRIBUTE) { if (DURATION.matches(it.groupValues[1])) it.value else "" }
        val root = ROOT.find(readable) ?: return readable
        val hasDuration = "mediaPresentationDuration" in root.value || PERIOD_DURATION.containsMatchIn(readable)
        if (hasDuration || Regex("""\stype\s*=\s*["']dynamic""").containsMatchIn(root.value)) return readable
        val length = seconds?.takeIf { it > 0 } ?: UNKNOWN_SECONDS
        val end = root.range.last - if (root.value.endsWith("/>")) 1 else 0
        return StringBuilder(readable).insert(end, """ mediaPresentationDuration="PT${BigDecimal.valueOf(length).stripTrailingZeros().toPlainString()}S"""").toString()
    }
}
