package org.opentubex.app.player.engine.sabr

import android.os.SystemClock
import android.util.Log
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

/**
 * The live captions of a SABR stream. They come in segments like the media,
 * but playback never waits for them, so they load on their own.
 */
internal class SabrCaptionFeed(
    private val session: SabrSession,
    private val format: SabrFormatId,
    private val targetDurationMs: Long,
    private val window: () -> SabrLiveWindow?,
    private val playback: () -> SabrPlayback?,
) {
    fun cues(positionMs: () -> Long): Flow<List<CaptionCue>> = flow {
        var cues = emptyList<CaptionCue>()
        // The earliest position whose cues are still here.
        var startMs = 0L
        var last: SabrSegment? = null
        while (true) {
            val window = window()
            val playback = playback()
            if (window == null || playback == null) {
                delay(POLL_MS)
                continue
            }
            val position = positionMs()
            val previous = last
            // A seek out of what is loaded starts again at the new position.
            val continues = previous != null && position >= startMs && position <= previous.startMs + 2 * targetDurationMs
            if (continues && (previous.startMs > position + AHEAD_MS || previous.sequenceNumber >= window.lastSequenceNumber(SystemClock.elapsedRealtime()))) {
                delay(POLL_MS)
                continue
            }
            val request = if (continues) {
                SabrRequest(
                    SabrStreamKind.TEXT, format, sequenceNumber = previous.sequenceNumber + 1,
                    playerTimeMs = previous.startMs + targetDurationMs * 3 / 2, targetDurationMs = targetDurationMs,
                )
            } else {
                SabrRequest(SabrStreamKind.TEXT, format, playerTimeMs = position, targetDurationMs = targetDurationMs)
            }
            val data = ByteArrayOutputStream()
            val segment = try {
                // SABR only sends captions together with audio and video, so report both as buffered.
                val context = playback.context(SabrStreamKind.TEXT, format, playback.everythingBuffered())
                session.load(request, context, SabrChunkSource.REQUEST_TIMEOUT_MS, Buffer(data))
            } catch (error: SabrException) {
                if (error is SabrAbortedException || !error.isRecoverable) return@flow
                delay(RETRY_MS)
                continue
            }
            // The lookup of a segment was skipped, so there is none yet that the next one could follow.
            if (segment.sequenceNumber == SabrSegment.UNKNOWN) {
                delay(RETRY_MS)
                continue
            }
            val added = try {
                SabrLiveCaptions.parse(data.toByteArray(), segment.startMs)
            } catch (error: IllegalArgumentException) {
                Log.w("OpenTubeXSabr", "Skipping a caption segment that cannot be read", error)
                emptyList()
            }
            if (continues) startMs = max(startMs, position - KEPT_MS)
            else {
                startMs = segment.startMs - targetDurationMs
                cues = emptyList()
            }
            last = segment
            cues = cues.filter { it.endMs > position - KEPT_MS } + added
            emit(cues)
        }
    }

    private class Buffer(private val target: ByteArrayOutputStream) : SabrSink {
        override fun onStart(segment: SabrSegment) = target.reset()
        override fun onData(data: ByteArray, offset: Int, length: Int) = target.write(data, offset, length)
    }

    private companion object {
        const val AHEAD_MS = 10_000L
        const val KEPT_MS = 60_000L
        const val POLL_MS = 500L
        const val RETRY_MS = 2_000L
    }
}
