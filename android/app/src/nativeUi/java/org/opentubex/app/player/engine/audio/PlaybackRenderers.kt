package org.opentubex.app.player.engine.audio

import android.content.Context
import android.os.Handler
import androidx.annotation.OptIn
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.SonicAudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.SilenceSkippingAudioProcessor
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.exoplayer.video.MediaCodecVideoRenderer
import androidx.media3.exoplayer.video.VideoRendererEventListener
import org.opentubex.app.player.engine.PictureRenderer

/** The renderers of Media3 with the sound going through [output] and past [spectrum]. */
@OptIn(UnstableApi::class)
internal class PlaybackRenderers(context: Context, private val output: OutputProcessor, private val spectrum: AudioSpectrum, private val onPictureLost: () -> Unit) : DefaultRenderersFactory(context) {
    init {
        // Decoders that cannot start leave the work to the next one, such as a software decoder.
        setEnableDecoderFallback(true)
    }

    override fun buildVideoRenderers(
        context: Context, extensionRendererMode: Int, mediaCodecSelector: MediaCodecSelector, enableDecoderFallback: Boolean, eventHandler: Handler,
        eventListener: VideoRendererEventListener, allowedVideoJoiningTimeMs: Long, out: ArrayList<Renderer>,
    ) {
        val builder = MediaCodecVideoRenderer.Builder(context)
            .setCodecAdapterFactory(codecAdapterFactory)
            .setMediaCodecSelector(mediaCodecSelector)
            .setAllowedJoiningTimeMs(allowedVideoJoiningTimeMs)
            .setEnableDecoderFallback(enableDecoderFallback)
            .setEventHandler(eventHandler)
            .setEventListener(eventListener)
            .setMaxDroppedFramesToNotify(MAX_DROPPED_VIDEO_FRAME_COUNT_TO_NOTIFY)
        out += PictureRenderer(builder) { eventHandler.post(onPictureLost) }
    }

    override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioOutputPlaybackParams: Boolean): AudioSink {
        val processors = arrayOf<AudioProcessor>(output, TeeAudioProcessor(spectrum))
        val silence = SilenceSkippingAudioProcessor(
            MIN_SILENCE_US, KEPT_SILENCE_US.toFloat() / MIN_SILENCE_US, KEPT_SILENCE_US * 2, /* minVolumeToKeepPercentageWhenMuting = */ 0, SILENCE_LEVEL,
        )
        return DefaultAudioSink.Builder(context)
            .setAudioProcessorChain(DefaultAudioSink.DefaultAudioProcessorChain(processors, silence, SonicAudioProcessor()))
            .setEnableAudioOutputPlaybackParameters(enableAudioOutputPlaybackParams)
            .build()
    }

    private companion object {
        // Like the WebView interface, short pauses between sentences stay.
        const val MIN_SILENCE_US = 700_000L
        const val KEPT_SILENCE_US = 150_000L
        /** 40 dB below the full scale. */
        const val SILENCE_LEVEL: Short = 328
    }
}
