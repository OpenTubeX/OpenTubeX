package org.opentubex.app.player.engine

import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.util.UnstableApi
import androidx.media3.decoder.DecoderInputBuffer
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.mediacodec.MediaCodecAdapter
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo
import androidx.media3.exoplayer.source.SampleStream
import androidx.media3.exoplayer.video.MediaCodecVideoRenderer
import java.nio.ByteBuffer

/**
 * Decodes the video only while something shows it.
 *
 * Without a surface, Media3 goes on decoding for a hidden one. That is worth it
 * for a moment, as a decoder takes time to start. But all night with the screen
 * off it wastes power, and on some devices the picture of a video that began
 * like that stays black once the app shows it.
 *
 * A decoder only starts at a keyframe. So the old one ends where playback
 * reaches one, from where the next one can show every later position. That never
 * happens to a paused video, whose decoder has nothing to do anyway.
 */
@OptIn(UnstableApi::class)
internal class PictureRenderer(
    builder: Builder,
    /** The video has a new surface, but no frame left to draw on it. Called on the playback thread. */
    private val onPictureLost: () -> Unit,
) : MediaCodecVideoRenderer(builder) {
    /** On the clock of [SystemClock.elapsedRealtime], null while there is a surface. */
    private var hiddenSinceMs: Long? = 0
    private val nextSample = DecoderInputBuffer.newNoDataInstance()

    override fun handleMessage(messageType: Int, message: Any?) {
        if (messageType == Renderer.MSG_SET_VIDEO_OUTPUT) hiddenSinceMs = if (message != null) null else hiddenSinceMs ?: SystemClock.elapsedRealtime()
        super.handleMessage(messageType, message)
        if (messageType == Renderer.MSG_SET_VIDEO_OUTPUT && message != null && isEnded) onPictureLost()
    }

    override fun render(positionUs: Long, elapsedRealtimeUs: Long) {
        val isUnused = codec != null && state == Renderer.STATE_STARTED && hiddenSinceMs?.let { SystemClock.elapsedRealtime() - it > KEPT_MS } == true
        // One sample at a time then, so that no keyframe passes unnoticed.
        setRenderTimeLimitMs(if (isUnused) 0 else C.TIME_UNSET)
        if (isUnused && isAtKeyframe()) {
            // The decoder is some frames ahead, and must not get this one before.
            if (nextSample.timeUs > positionUs) return
            releaseCodec()
        }
        super.render(positionUs, elapsedRealtimeUs)
        // Without a decoder, Media3 only peeks at the end of the stream. The player takes that for more to come, so the video would never end.
        if (codec == null && !hasReadStreamToEnd()) {
            peek()
            if (nextSample.isEndOfStream) readSource(formatHolder, nextSample, 0)
        }
    }

    /** Whether a decoder could start with [nextSample], which the current one gets next. */
    private fun isAtKeyframe(): Boolean = peek() == C.RESULT_BUFFER_READ && nextSample.isKeyFrame

    /** Looks at the [nextSample] without taking it from the stream. */
    private fun peek(): Int {
        nextSample.clear()
        // The property empties the holder each time it is read.
        val format = formatHolder
        val result = readSource(format, nextSample, SampleStream.FLAG_PEEK or SampleStream.FLAG_OMIT_SAMPLE_DATA)
        // The stream says this only once.
        if (result == C.RESULT_FORMAT_READ) onInputFormatChanged(format)
        return result
    }

    override fun processOutputBuffer(
        positionUs: Long, elapsedRealtimeUs: Long, codec: MediaCodecAdapter?, buffer: ByteBuffer?, bufferIndex: Int, bufferFlags: Int, sampleCount: Int,
        bufferPresentationTimeUs: Long, isDecodeOnlyBuffer: Boolean, isLastBuffer: Boolean, format: Format,
    ): Boolean {
        // For a paused video, Media3 would show the keyframe that a new decoder starts with.
        val isBeforePause = state != Renderer.STATE_STARTED && bufferPresentationTimeUs < positionUs
        return super.processOutputBuffer(
            positionUs, elapsedRealtimeUs, codec, buffer, bufferIndex, bufferFlags, sampleCount, bufferPresentationTimeUs, isDecodeOnlyBuffer || isBeforePause, isLastBuffer, format,
        )
    }

    // A decoder that runs is kept, but none starts.
    override fun shouldUsePlaceholderSurface(codecInfo: MediaCodecInfo) = codec != null && super.shouldUsePlaceholderSurface(codecInfo)
    override fun shouldUseDetachedSurface(codecInfo: MediaCodecInfo) = codec != null && super.shouldUseDetachedSurface(codecInfo)

    private companion object {
        /** A short visit to another app goes on without a new decoder. */
        const val KEPT_MS = 10_000L
    }
}
