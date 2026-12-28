package org.opentubex.app.player.engine.source

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.NoSampleRenderer
import androidx.media3.exoplayer.source.MediaSource
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The lengths of a video and the file that its sound is in. A video that is
 * shorter than its sound repeats until that ends, as in ExternalMedia.vue.
 */
internal data class Soundtrack(val videoUs: Long, val audioUs: Long) {
    /** The parts of the sound that each repetition of the video plays under, or null when it does not repeat. */
    fun parts(): List<LongRange>? {
        if (videoUs < SHORTEST_PART_US || audioUs <= videoUs + TOLERANCE_US) return null
        val parts = (0 until audioUs step videoUs).asSequence().map { start -> start..minOf(start + videoUs, audioUs) }.filter { it.last - it.first >= SHORTEST_PART_US }
            .take(MAX_PARTS + 1).toList()
        return parts.takeIf { it.size in 2..MAX_PARTS }
    }

    @OptIn(UnstableApi::class)
    companion object {
        private const val TOLERANCE_US = 500_000L
        private const val SHORTEST_PART_US = 50_000L
        /** Each part loads on its own, which has to stay in proportion. */
        private const val MAX_PARTS = 300
        private const val TIMEOUT_MS = 10_000L

        /** Loads the beginning of both files, which tells how long they are. Null when one does not say. */
        suspend fun measure(context: Context, video: MediaSource, audio: MediaSource): Soundtrack? = coroutineScope {
            val lengths = listOf(video, audio).map { source -> async(Dispatchers.Main) { lengthUs(context, source) } }.map { it.await() }
            Soundtrack(lengths[0] ?: return@coroutineScope null, lengths[1] ?: return@coroutineScope null)
        }

        private suspend fun lengthUs(context: Context, source: MediaSource): Long? = withContext(Dispatchers.Main) {
            // It only reads how long the file is, so nothing has to decode it.
            val nothing = object : NoSampleRenderer() {
                override fun getName() = "Nothing"
                override fun render(positionUs: Long, elapsedRealtimeUs: Long) = Unit
            }
            val player = ExoPlayer.Builder(context, { _, _, _, _, _ -> arrayOf(nothing) }).build()
            try {
                withTimeoutOrNull(TIMEOUT_MS) {
                    suspendCancellableCoroutine { waiting ->
                        player.addListener(object : Player.Listener {
                            override fun onTimelineChanged(timeline: Timeline, reason: Int) {
                                val length = if (timeline.isEmpty) C.TIME_UNSET else timeline.getWindow(0, Timeline.Window()).durationUs
                                if (length != C.TIME_UNSET && waiting.isActive) waiting.resume(length)
                            }

                            override fun onPlayerError(error: PlaybackException) {
                                if (waiting.isActive) waiting.resume(null)
                            }
                        })
                        player.setMediaSource(source)
                        player.prepare()
                    }
                }
            } finally {
                player.release()
            }
        }
    }
}
