package org.opentubex.app.player.engine.audio

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.AudioProcessor.UnhandledAudioFormatException
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import kotlin.math.abs
import kotlin.math.tanh

/**
 * Raises the volume above that of the video, and mixes all channels into one.
 * Everything that turns the sound down is the volume of the player instead.
 */
@OptIn(UnstableApi::class)
internal class OutputProcessor : BaseAudioProcessor() {
    /** From 1 to 2. */
    @Volatile var boost = 1f
    @Volatile var isMono = false
    /** Follows [boost] over some milliseconds, as a jump would be heard as a click. */
    private var gain = 1f

    override fun onConfigure(inputAudioFormat: AudioFormat): AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) throw UnhandledAudioFormatException(inputAudioFormat)
        return inputAudioFormat
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val size = inputBuffer.remaining()
        if (size == 0) return
        val output = replaceOutputBuffer(size)
        val target = boost
        if (target == 1f && gain == 1f && !isMono) {
            output.put(inputBuffer)
        } else {
            process(inputBuffer, output, target)
        }
        output.flip()
    }

    private fun process(input: ByteBuffer, output: ByteBuffer, target: Float) {
        val channels = inputAudioFormat.channelCount
        val step = 1f / (GAIN_CHANGE_SECONDS * inputAudioFormat.sampleRate)
        val mixes = isMono && channels > 1
        while (input.remaining() >= channels * 2) {
            gain = if (gain < target) minOf(target, gain + step) else maxOf(target, gain - step)
            if (mixes) {
                var sum = 0
                repeat(channels) { sum += input.short }
                val sample = amplify(sum.toFloat() / channels, gain)
                repeat(channels) { output.putShort(sample) }
            } else {
                repeat(channels) { output.putShort(amplify(input.short.toFloat(), gain)) }
            }
        }
    }

    override fun onReset() {
        gain = boost
    }

    companion object {
        private const val GAIN_CHANGE_SECONDS = 0.05f
        private const val FULL_SCALE = 32767f
        /** Peaks above this part of the full scale are rounded instead of being cut off. */
        private const val KNEE = 0.8f

        internal fun amplify(sample: Float, gain: Float): Short {
            val level = sample / FULL_SCALE * gain
            val size = abs(level)
            val limited = if (gain <= 1f || size <= KNEE) level else (KNEE + (1 - KNEE) * tanh((size - KNEE) / (1 - KNEE))) * if (level < 0) -1 else 1
            return (limited * FULL_SCALE).coerceIn(-32768f, FULL_SCALE).toInt().toShort()
        }
    }
}
