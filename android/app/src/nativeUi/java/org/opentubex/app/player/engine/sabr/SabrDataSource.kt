package org.opentubex.app.player.engine.sabr

import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSpec
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.LinkedBlockingQueue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * One segment of a SABR session, passed on while it arrives. When a connection
 * breaks, opening it again asks for the same segment and leaves out what has
 * been read, which is where the [DataSpec] then starts.
 */
@OptIn(UnstableApi::class)
internal class SabrDataSource(
    private val session: SabrSession,
    private val request: SabrRequest,
    private val context: SabrRequestContext,
    private val timeoutMs: Long,
) : BaseDataSource(/* isNetwork = */ true) {
    private object End

    /** What the last request delivered. Set before the first byte can be read. */
    @Volatile var segment: SabrSegment? = null
        private set

    private var uri: Uri? = null
    private var job: Job? = null
    private var parts = LinkedBlockingQueue<Any>()
    private var current: ByteArray? = null
    private var currentPosition = 0
    private var toSkip = 0L
    private var isEnded = false
    private var isTransferring = false

    override fun open(dataSpec: DataSpec): Long {
        transferInitializing(dataSpec)
        uri = dataSpec.uri
        toSkip = dataSpec.position
        isEnded = false
        current = null
        val parts = LinkedBlockingQueue<Any>()
        this.parts = parts
        val delivered = segment
        val exact = if (toSkip == 0L || request.isInit || request.sequenceNumber != null || delivered == null) request
        // The first attempt took the live segment that contains a time. Go on with that one.
        else SabrRequest(
            request.kind, request.format, sequenceNumber = delivered.sequenceNumber,
            playerTimeMs = delivered.startMs + (request.targetDurationMs ?: 0) / 2,
            resolution = request.resolution, targetDurationMs = request.targetDurationMs,
        )
        job = scope.launch {
            try {
                session.load(exact, context, timeoutMs, Pipe(parts))
                parts += End
            } catch (error: Throwable) {
                parts += error
            }
        }
        // Errors of the request belong to opening it, so wait until it delivers something.
        if (toSkip > 0) skip() else advance()
        isTransferring = true
        transferStarted(dataSpec)
        if (isEnded) return 0
        val length = segment?.length ?: -1
        return if (length >= 0) length - dataSpec.position else C.LENGTH_UNSET.toLong()
    }

    private inner class Pipe(private val parts: LinkedBlockingQueue<Any>) : SabrSink {
        override fun onStart(segment: SabrSegment) {
            this@SabrDataSource.segment = segment
        }

        override fun onData(data: ByteArray, offset: Int, length: Int) {
            parts += data.copyOfRange(offset, offset + length)
        }
    }

    /** Waits for the next bytes. */
    private fun advance() {
        if (isEnded || current != null) return
        val next = try {
            parts.take()
        } catch (interruption: InterruptedException) {
            job?.cancel()
            Thread.currentThread().interrupt()
            throw InterruptedIOException()
        }
        when (next) {
            End -> isEnded = true
            is ByteArray -> {
                current = next
                currentPosition = 0
            }
            is IOException -> throw next
            else -> throw IOException("The SABR request ended", next as Throwable)
        }
    }

    private fun skip() {
        while (toSkip > 0) {
            advance()
            val data = current ?: return
            val count = minOf(toSkip, (data.size - currentPosition).toLong()).toInt()
            consume(data, count)
            toSkip -= count
        }
    }

    private fun consume(data: ByteArray, count: Int) {
        currentPosition += count
        if (currentPosition == data.size) current = null
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        advance()
        val data = current ?: return C.RESULT_END_OF_INPUT
        val count = minOf(length, data.size - currentPosition)
        data.copyInto(buffer, offset, currentPosition, currentPosition + count)
        consume(data, count)
        bytesTransferred(count)
        return count
    }

    override fun getUri(): Uri? = uri

    override fun close() {
        job?.cancel()
        job = null
        current = null
        uri = null
        if (isTransferring) {
            isTransferring = false
            transferEnded()
        }
    }

    private companion object {
        val scope = CoroutineScope(Dispatchers.Default)
    }
}
