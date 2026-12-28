package org.opentubex.app.player.engine.source

import java.net.URLDecoder
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive
import org.opentubex.app.core.CoreTransport
import org.opentubex.app.player.engine.sabr.SabrClientInfo
import org.opentubex.app.player.engine.sabr.SabrFormatId

/**
 * The streams of one video, as the core resolves them: the fields of
 * src/renderer/helpers/player/playbackSource.js, and what the page passes to
 * its player besides them.
 */
@Serializable
data class PlaybackSource(
    /** An address, or a `data:` URI with the manifest itself. */
    val manifestSrc: String? = null,
    /** One of the `MANIFEST_` types, or `audio/` and more for an audio file. */
    val manifestMimeType: String? = null,
    val sabrData: SabrData? = null,
    /** Files with audio and video, and videos whose audio is in [separateAudioUrl]. */
    val legacyFormats: List<LegacyFormat> = emptyList(),
    /** `EQUIRECTANGULAR`, `VR180` or `MESH`. */
    val vrProjection: String? = null,
    val isLive: Boolean = false,
    /** YouTube refuses streams until the ad it would have shown is over. Unix milliseconds. */
    val adEndTimeUnixMs: Long? = null,
    /** How much louder the video is than YouTube's target, in decibels. */
    val loudnessDb: Double? = null,
    /** The loudness of single tracks, by the ID of their format or track. */
    val audioFormatLoudnessDb: Map<String, Double> = emptyMap(),
    /** The sound of the [legacyFormats] that say so, which have none of their own. */
    val separateAudioUrl: String? = null,
    /** Media that is meant to start over until the viewer leaves, such as that of Coub. */
    val loopsEndlessly: Boolean = false,
    val audioOnly: Boolean = false,
    /** Twitch recordings for subscribers, whose muted segments everyone can load. */
    val twitchSubOnlyVod: Boolean = false,
    /** The channel of a live stream, whose ads another playlist can avoid. */
    val twitchLiveLogin: String? = null,
    /** The recording of the broadcast that is still going on. */
    val twitchLiveRecording: TwitchRecording? = null,
    val title: String? = null,
    /** How long the page says the video is, for manifests that do not say it. */
    val durationSeconds: Double? = null,
) {
    val isSabr get() = manifestMimeType == MANIFEST_SABR
    val isAudioFile get() = manifestMimeType?.startsWith("audio/") == true

    companion object {
        const val MANIFEST_DASH = "application/dash+xml"
        const val MANIFEST_HLS = "application/x-mpegurl"
        const val MANIFEST_SABR = "application/sabr+json"
    }
}

/** [startedAt] is in Unix milliseconds. */
@Serializable
data class TwitchRecording(val manifestSrc: String, val startedAt: Long)

@Serializable
data class LegacyFormat(
    val url: String,
    /** A number of YouTube, or a name of yt-dlp. */
    val itag: JsonPrimitive? = null,
    val qualityLabel: String? = null,
    val fps: Double? = null,
    val bitrate: Double? = null,
    val mimeType: String? = null,
    val width: Int? = null,
    val height: Int? = null,
    val requiresSeparateAudio: Boolean = false,
    /** Unix seconds before which the server refuses the format. */
    val availableAt: Double? = null,
    val localFile: Boolean = false,
    val localFileLabel: String? = null,
)

/** The part of a SABR session that the core gives away. It keeps the ability to mint tokens. */
@Serializable
data class SabrData(
    val url: String,
    val poToken: String = "",
    val ustreamerConfig: String = "",
    val clientInfo: SabrClientInfo = SabrClientInfo(),
)

/** What a SABR manifest lists, see createLocalSabrManifest in Watch.js. */
@Serializable
data class SabrManifest(
    /** In seconds. */
    val duration: Double = 0.0,
    val live: Live? = null,
    val formats: List<Format> = emptyList(),
    val liveCaptions: List<LiveCaption> = emptyList(),
) {
    @Serializable
    data class Live(val targetDurationSec: Double)

    @Serializable
    data class LiveCaption(
        val itag: Int,
        val lastModified: String = "0",
        val xtags: String? = null,
        val label: String? = null,
        val language: String? = null,
    ) {
        val id get() = SabrFormatId(itag, lastModified, xtags?.ifEmpty { null })
    }

    @Serializable
    data class Format(
        val itag: Int,
        val lastModified: String = "0",
        val mimeType: String,
        val xtags: String? = null,
        val bitrate: Int = 0,
        val width: Int? = null,
        val height: Int? = null,
        val frameRate: Double? = null,
        val language: String? = null,
        val audioSampleRate: Int? = null,
        val audioChannels: Int? = null,
        val isDrc: Boolean = false,
        val isVoiceBoost: Boolean = false,
        val isOriginal: Boolean = false,
        val isDubbed: Boolean = false,
        val isAutoDubbed: Boolean = false,
        val isDescriptive: Boolean = false,
        val isSecondary: Boolean = false,
        val label: String? = null,
        val colorTransferCharacteristics: String? = null,
        val colorPrimaries: String? = null,
    ) {
        val id get() = SabrFormatId(itag, lastModified, xtags?.ifEmpty { null })
        val isAudio get() = mimeType.startsWith("audio/")
        val containerMimeType get() = mimeType.substringBefore(';').trim()
        val codecs get() = Regex("codecs=\"?([^\"]+)\"?").find(mimeType)?.groupValues?.get(1)
    }

    companion object {
        fun parse(dataUri: String): SabrManifest = CoreTransport.json.decodeFromString(DataUri.text(dataUri))
    }
}

internal object DataUri {
    fun isDataUri(uri: String) = uri.startsWith("data:")

    /** The text of a `data:` URI, percent-encoded as encodeURIComponent does it, or in base64. */
    fun text(uri: String): String {
        val header = uri.substringBefore(',')
        val body = uri.substring(header.length + 1)
        return if (header.endsWith(";base64")) String(base64(body)) else percentDecoded(body, "UTF-8")
    }

    /** What a `data:` URI holds, which can also be something else than text, such as the key of a playlist. */
    fun bytes(uri: String): ByteArray {
        val header = uri.substringBefore(',')
        val body = uri.substring(header.length + 1)
        if (header.endsWith(";base64")) return base64(body)
        // Latin-1 has one character for each byte, so escaped bytes and those of plain characters both stay as they are.
        val characters = String(body.toByteArray(), Charsets.ISO_8859_1)
        return percentDecoded(characters, "ISO-8859-1").toByteArray(Charsets.ISO_8859_1)
    }

    private fun base64(body: String): ByteArray = java.util.Base64.getDecoder().decode(body)

    /** A plus sign stands for itself in here, unlike in a form. */
    private fun percentDecoded(body: String, charset: String): String = URLDecoder.decode(body.replace("+", "%2B"), charset)
}
