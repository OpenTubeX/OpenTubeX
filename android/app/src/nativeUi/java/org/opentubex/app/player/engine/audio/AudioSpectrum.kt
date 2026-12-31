package org.opentubex.app.player.engine.audio

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import java.nio.ByteBuffer
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * The frequencies of the sound that plays, for the music visualizer. It reads
 * the sound on its way to the device, so it needs no microphone permission.
 */
@OptIn(UnstableApi::class)
class AudioSpectrum internal constructor() : TeeAudioProcessor.AudioBufferSink {
    /** The sound is only looked at while something shows it. */
    @Volatile var isActive = false

    private val samples = FloatArray(SIZE)
    private var position = 0
    private var channels = 0
    private val smoothed = FloatArray(SIZE / 2)
    private val real = FloatArray(SIZE)
    private val imaginary = FloatArray(SIZE)

    override fun flush(sampleRateHz: Int, channelCount: Int, encoding: Int) {
        channels = if (encoding == C.ENCODING_PCM_16BIT) channelCount else 0
        synchronized(samples) { samples.fill(0f) }
    }

    override fun handleBuffer(buffer: ByteBuffer) {
        if (!isActive || channels == 0) return
        val frames = buffer.remaining() / (2 * channels)
        val start = buffer.position()
        synchronized(samples) {
            for (frame in maxOf(0, frames - SIZE) until frames) {
                var sum = 0
                for (channel in 0 until channels) sum += buffer.getShort(start + (frame * channels + channel) * 2)
                samples[position] = sum / (32768f * channels)
                position = (position + 1) % SIZE
            }
        }
    }

    /**
     * Writes the level of each bar, from 0 to 1, with the lowest frequencies
     * first. The highest quarter is left out, where music has little to show.
     * Call it for every frame that is drawn, as it also smooths the levels.
     */
    fun read(bars: FloatArray) {
        synchronized(samples) {
            for (index in 0 until SIZE) {
                real[index] = samples[(position + index) % SIZE] * WINDOW[index]
                imaginary[index] = 0f
            }
        }
        transform(real, imaginary)
        for (bin in smoothed.indices) {
            val magnitude = sqrt(real[bin] * real[bin] + imaginary[bin] * imaginary[bin]) / SIZE
            smoothed[bin] = smoothed[bin] * SMOOTHING + magnitude * (1 - SMOOTHING)
        }
        val used = smoothed.size * USED_FREQUENCIES
        for (bar in bars.indices) {
            val bin = (bar * used / bars.size).toInt()
            val decibels = 20 * log10(maxOf(smoothed[bin], 1e-9f))
            bars[bar] = ((decibels - MIN_DECIBELS) / (MAX_DECIBELS - MIN_DECIBELS)).coerceIn(0f, 1f)
        }
    }

    internal companion object {
        // The values of the WebView interface, whose analyzer works the same way.
        const val SIZE = 256
        private const val SMOOTHING = 0.82f
        private const val MIN_DECIBELS = -100f
        private const val MAX_DECIBELS = -30f
        private const val USED_FREQUENCIES = 0.72f

        private val WINDOW = FloatArray(SIZE) { (0.42 - 0.5 * cos(2 * PI * it / SIZE) + 0.08 * cos(4 * PI * it / SIZE)).toFloat() }

        /** A Fourier transform in place. The size has to be a power of two. */
        fun transform(real: FloatArray, imaginary: FloatArray) {
            val size = real.size
            var reversed = 0
            for (index in 1 until size) {
                var bit = size shr 1
                while (reversed and bit != 0) {
                    reversed = reversed xor bit
                    bit = bit shr 1
                }
                reversed = reversed or bit
                if (index < reversed) {
                    real[index] = real[reversed].also { real[reversed] = real[index] }
                    imaginary[index] = imaginary[reversed].also { imaginary[reversed] = imaginary[index] }
                }
            }
            var length = 2
            while (length <= size) {
                val angle = -2 * PI / length
                for (start in 0 until size step length) {
                    for (offset in 0 until length / 2) {
                        val cosine = cos(angle * offset).toFloat()
                        val sine = sin(angle * offset).toFloat()
                        val low = start + offset
                        val high = low + length / 2
                        val oddReal = real[high] * cosine - imaginary[high] * sine
                        val oddImaginary = real[high] * sine + imaginary[high] * cosine
                        real[high] = real[low] - oddReal
                        imaginary[high] = imaginary[low] - oddImaginary
                        real[low] += oddReal
                        imaginary[low] += oddImaginary
                    }
                }
                length *= 2
            }
        }
    }
}
