package org.opentubex.app.player.engine.source

import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.util.UriUtil
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener
import androidx.media3.exoplayer.hls.playlist.HlsMediaPlaylist
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/**
 * Loads the segments after the one that ExoPlayer loads at the same time, for
 * the Parallel Segment Loading setting. ExoPlayer itself loads the segments of
 * a stream one after another, which leaves slow connections to servers that
 * limit each request without enough of the video.
 *
 * @param limit how many segments of a stream load at once
 */
@OptIn(UnstableApi::class)
internal class SegmentPrefetch(private val upstream: DataSource.Factory, val limit: Int) : DataSource.Factory {
    /** A part of a file, which is what a segment is. */
    data class Segment(val uri: Uri, val position: Long, val length: Long)

    private val listeners = CopyOnWriteArrayList<TransferListener>()
    private val queue = PrefetchQueue<Segment>(limit - 1, MAX_BYTES, EXECUTOR, { segment -> segment.length.takeIf { it > 0 } }, ::load)

    /** Remembers the order of the segments, of which the next ones load with each. */
    fun follow(playlist: HlsMediaPlaylist) = queue.follow(
        playlist.baseUri,
        playlist.segments.map { Segment(UriUtil.resolveToUri(playlist.baseUri, it.url), it.byteRangeOffset, it.byteRangeLength) },
    )

    /** Does the same for one segment of a DASH stream, whose manifest has no list of them. */
    fun follow(stream: String, segments: List<Segment>) = queue.follow(stream, segments)

    override fun createDataSource(): DataSource = Source(upstream.createDataSource())

    private fun load(segment: Segment, into: Prefetched) {
        val source = upstream.createDataSource()
        // The bandwidth is what the network gives, and not how fast the memory answers later.
        listeners.forEach(source::addTransferListener)
        try {
            into.opened(source.open(DataSpec.Builder().setUri(segment.uri).setPosition(segment.position).setLength(segment.length).build()))
            val buffer = ByteArray(BUFFER_BYTES)
            while (!into.isCanceled) {
                val count = source.read(buffer, 0, buffer.size)
                if (count == C.RESULT_END_OF_INPUT) break
                into.append(buffer, count)
            }
        } finally {
            runCatching { source.close() }
        }
    }

    /** Reads a segment from what was loaded ahead, or from the network. */
    private inner class Source(private val network: DataSource) : DataSource {
        private var ahead: Prefetched? = null
        private var uri: Uri? = null
        private var position = 0

        override fun addTransferListener(transferListener: TransferListener) {
            network.addTransferListener(transferListener)
            listeners.addIfAbsent(transferListener)
        }

        override fun open(dataSpec: DataSpec): Long {
            val loaded = queue.take(Segment(dataSpec.uri, dataSpec.position, dataSpec.length)) ?: return network.open(dataSpec)
            // Before it waits, so that closing this cancels the load when the wait is interrupted.
            ahead = loaded
            val length = loaded.awaitLength()
            if (length == null) {
                ahead = null
                return network.open(dataSpec)
            }
            uri = dataSpec.uri
            position = 0
            return length
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            val loaded = ahead ?: return network.read(buffer, offset, length)
            if (length == 0) return 0
            val count = loaded.read(position, buffer, offset, length)
            if (count < 0) return C.RESULT_END_OF_INPUT
            position += count
            return count
        }

        override fun getUri(): Uri? = if (ahead != null) uri else network.uri
        override fun getResponseHeaders(): Map<String, List<String>> = if (ahead != null) emptyMap() else network.responseHeaders

        override fun close() {
            val loaded = ahead ?: return network.close()
            loaded.cancel()
            ahead = null
        }
    }

    private companion object {
        const val BUFFER_BYTES = 32 * 1024
        /** Of all segments that wait. Phones have little memory for more. */
        const val MAX_BYTES = 48L * 1024 * 1024
        val EXECUTOR = Executors.newCachedThreadPool { run -> Thread(run, "SegmentPrefetch").apply { isDaemon = true } }
    }
}
