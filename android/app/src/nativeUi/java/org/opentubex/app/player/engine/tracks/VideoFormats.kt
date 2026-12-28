package org.opentubex.app.player.engine.tracks

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.TrackGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.RendererCapabilities

/** Turns the formats of Media3 into the streams that the selection rules work with. */
@OptIn(UnstableApi::class)
internal object VideoFormats {
    /**
     * YouTube names the HDR profile of VP9 `vp9.2`, which decoders do not tell
     * apart from the SDR one. The complete name lets the device check it.
     */
    fun completeCodecs(codecs: String?): String? = if (codecs == "vp9.2") "vp09.02.10.10" else codecs

    /** The formats of HLS playlists have no ID, so their size and bitrate have to tell them apart. */
    fun idOf(format: Format): String = format.id ?: "${format.width}x${format.height}@${format.bitrate}"

    fun hdrType(format: Format): HdrType = when {
        format.sampleMimeType == MimeTypes.VIDEO_DOLBY_VISION || format.codecs.orEmpty().startsWith("dv") -> HdrType.DOLBY_VISION
        format.colorInfo?.colorTransfer == C.COLOR_TRANSFER_ST2084 || format.colorInfo?.colorTransfer == C.COLOR_TRANSFER_HLG -> HdrType.HDR
        format.codecs.orEmpty().startsWith("vp09.02") -> HdrType.HDR
        else -> HdrType.SDR
    }

    /** The streams of a group that the device can play at all, without those that only hold single pictures for a preview while seeking. */
    fun streams(group: TrackGroup, supports: IntArray): List<VideoStream> = (0 until group.length).mapNotNull { index ->
        val support = supports[index]
        val handled = RendererCapabilities.getFormatSupport(support)
        if (handled != C.FORMAT_HANDLED && handled != C.FORMAT_EXCEEDS_CAPABILITIES) return@mapNotNull null
        val format = group.getFormat(index)
        if (format.roleFlags and C.ROLE_FLAG_TRICK_PLAY != 0) return@mapNotNull null
        VideoStream(
            index = index,
            id = idOf(format),
            width = format.width.coerceAtLeast(0),
            height = format.height.coerceAtLeast(0),
            frameRate = format.frameRate.coerceAtLeast(0f),
            codecs = format.codecs,
            bitrate = format.bitrate.coerceAtLeast(0),
            hdr = hdrType(format),
            hardware = RendererCapabilities.getHardwareAccelerationSupport(support) == RendererCapabilities.HARDWARE_ACCELERATION_SUPPORTED,
            smooth = handled == C.FORMAT_HANDLED,
            isStereoscopic = format.stereoMode != Format.NO_VALUE && format.stereoMode != C.STEREO_MODE_MONO,
        )
    }

    fun audioStream(format: Format, index: Int): AudioStream = AudioStream(
        index = index,
        id = format.id,
        label = format.label,
        language = format.language,
        codecs = format.codecs,
        bitrate = format.bitrate.coerceAtLeast(0),
        channels = format.channelCount.coerceAtLeast(0),
        isOriginal = format.roleFlags and C.ROLE_FLAG_MAIN != 0,
        isDub = format.roleFlags and C.ROLE_FLAG_DUB != 0,
        hasRoles = format.roleFlags != 0,
        isPrimary = format.selectionFlags and C.SELECTION_FLAG_DEFAULT != 0,
        isSpatial = format.sampleMimeType == MimeTypes.AUDIO_E_AC3_JOC || format.channelCount > 2 && format.sampleMimeType == MimeTypes.AUDIO_IAMF,
        isDrc = format.roleFlags and C.ROLE_FLAG_ENHANCED_DIALOG_INTELLIGIBILITY != 0 && !format.label.orEmpty().endsWith(VOICE_BOOST) ||
            format.label.orEmpty().let { it == STABLE_VOLUME || it.endsWith("($STABLE_VOLUME)") },
        isVoiceBoost = format.label.orEmpty().let { it == VOICE_BOOST || it.endsWith("($VOICE_BOOST)") },
    )

    private const val STABLE_VOLUME = "Stable Volume"
    private const val VOICE_BOOST = "Voice Boost"
}
