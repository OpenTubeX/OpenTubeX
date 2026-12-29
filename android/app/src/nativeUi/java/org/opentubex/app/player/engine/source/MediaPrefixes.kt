package org.opentubex.app.player.engine.source

import android.os.SystemClock
import java.io.IOException
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request

/**
 * Keeps the first bytes of googlevideo streams: those that load ahead of a
 * video, and those that the player has read, so that a video which opens again
 * starts at once. Follows src/renderer/helpers/player/mediaPrefixCache.js.
 */
internal class MediaPrefixes(private val clock: () -> Long = SystemClock::elapsedRealtime) {
    /** Bytes of a stream from [start] on, which can still be on their way. */
    class Range internal constructor(val start: Long, val length: Int, private val host: String?) {
        private val lock = ReentrantLock()
        private val changes = lock.newCondition()
        private val bytes = ByteArray(length)
        @Volatile private var received = 0
        @Volatile var hasFailed = false
            private set
        @Volatile internal var call: Call? = null
        val end get() = start + length
        val isComplete get() = received == length

        /** A server that stalls must not hold back the backup one that the player asks instead. */
        internal fun serves(host: String?) = !hasFailed && (isComplete || this.host == host)

        /** Returns false when nobody needs the bytes any more. */
        internal fun append(chunk: ByteArray, offset: Int, count: Int): Boolean = lock.withLock {
            if (hasFailed) return false
            val kept = minOf(count, length - received)
            chunk.copyInto(bytes, received, offset, offset + kept)
            received += kept
            changes.signalAll()
            true
        }

        /** No more bytes come. Those of a complete range stay. */
        internal fun end() = lock.withLock {
            if (!isComplete) hasFailed = true
            changes.signalAll()
        }

        /** Waits for bytes at [position] of the stream. Returns how many it copied, or -1 when none will come. */
        fun read(position: Long, target: ByteArray, offset: Int, count: Int): Int = lock.withLock {
            val from = (position - start).toInt()
            if (from !in 0 until length) return -1
            while (received <= from && !hasFailed) changes.await()
            val available = minOf(count, received - from)
            if (available <= 0) return -1
            bytes.copyInto(target, offset, from, from + available)
            available
        }
    }

    private class Stream(var usedAtMs: Long, val ranges: MutableList<Range> = ArrayList())

    /** By [streamKey], the one that was used last at the end. */
    private val streams = LinkedHashMap<String, Stream>()

    private fun use(key: String): Stream = (streams.remove(key) ?: Stream(clock())).also {
        it.usedAtMs = clock()
        streams[key] = it
    }

    /** The bytes at [position], when enough of them are here or on their way to be worth it. */
    @Synchronized
    fun find(url: String, position: Long, length: Long): Range? {
        val key = streamKey(url) ?: return null
        val stream = streams[key] ?: return null
        if (clock() - stream.usedAtMs > MAX_AGE_MS) return null.also { drop(key) }
        val host = GoogleVideoHosts.host(GoogleVideoHosts.avoidUnreachable(url))
        val usable = stream.ranges.filter { it.serves(host) && position in it.start until it.end }
        val best = usable.maxByOrNull(Range::end) ?: return null
        if (best.end < position + length && best.end - position < MIN_PART) return null
        use(key)
        return best
    }

    /** Adds the bytes from [start] up to [end], which [Range.append] then delivers. Null when they are here already. */
    @Synchronized
    fun add(url: String, start: Long, end: Long): Range? {
        val key = streamKey(url) ?: return null
        val length = end - start + 1
        if (length !in 1..MAX_BYTES) return null
        val stream = use(key)
        if (stream.ranges.any { !it.hasFailed && it.start <= start && it.end > end }) return null
        val range = Range(start, length.toInt(), GoogleVideoHosts.host(GoogleVideoHosts.avoidUnreachable(url)))
        stream.ranges.removeAll { it.hasFailed || it.start >= start && it.end <= range.end && it.isComplete }
        stream.ranges += range
        evict(key)
        return range
    }

    private fun evict(keptKey: String) {
        for ((key, stream) in streams.toList()) {
            if (key == keptKey) continue
            val size = streams.values.sumOf { it.ranges.sumOf(Range::length) }
            if (size > MAX_BYTES || clock() - stream.usedAtMs > MAX_AGE_MS) drop(key)
        }
    }

    private fun drop(key: String) {
        for (range in streams.remove(key)?.ranges.orEmpty()) {
            range.end()
            range.call?.cancel()
        }
    }

    @Synchronized
    fun clear() = streams.keys.toList().forEach(::drop)

    /** Fetches a range that [add] returned. Blocks its thread. */
    fun load(client: OkHttpClient, userAgent: String, url: String, range: Range) {
        val address = GoogleVideoHosts.withRange(GoogleVideoHosts.avoidUnreachable(url), range.start, range.length.toLong())
        val call = client.newCall(Request.Builder().url(address).header("User-Agent", userAgent).build())
        call.timeout().timeout(LOAD_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        range.call = call
        try {
            if (range.hasFailed) return
            call.execute().use { response ->
                // A server that ignored the range would send other bytes.
                if (!response.isSuccessful || response.body.contentLength() != range.length.toLong()) return
                val chunk = ByteArray(CHUNK_BYTES)
                val body = response.body.byteStream()
                while (!range.isComplete) {
                    val count = body.read(chunk)
                    if (count < 0) return
                    if (!range.append(chunk, 0, count)) return
                }
            }
        } catch (error: IOException) {
            // The player asks for them itself.
        } finally {
            range.end()
            range.call = null
        }
    }

    companion object {
        private const val MAX_BYTES = 12 * 1024 * 1024
        private const val MAX_AGE_MS = 10 * 60_000L
        private const val LOAD_TIMEOUT_MS = 8_000L
        private const val CHUNK_BYTES = 16 * 1024
        /** A part of a request is only worth it from this size on. */
        private const val MIN_PART = 64 * 1024
        /** What the player reads itself stays when it belongs to the beginning and is small. */
        const val MAX_REMEMBERED_POSITION = 2_000_000L
        const val MAX_REMEMBERED_BYTES = 1_536_000L

        /** The same for every address that serves the same bytes, null for other servers. */
        fun streamKey(url: String): String? {
            if (!GoogleVideoHosts.supportsRangeParameter(url)) return null
            fun parameter(name: String) = GoogleVideoHosts.parameter(url, name)
            return listOf(parameter("id") ?: return null, parameter("itag") ?: return null, parameter("lmt") ?: return null, parameter("clen").orEmpty()).joinToString(":")
        }

        /**
         * The bytes of the segment at a time, read from the index of an MP4 file.
         *
         * @param offset where the index starts in the file
         */
        fun segmentAt(index: ByteArray, offset: Long, seconds: Double): LongRange? {
            fun byte(at: Int) = index[at].toLong() and 0xff
            fun int(at: Int) = byte(at) shl 24 or (byte(at + 1) shl 16) or (byte(at + 2) shl 8) or byte(at + 3)
            fun long(at: Int) = int(at) shl 32 or int(at + 4)
            if (index.size < 40 || int(4) != SIDX) return null
            val isLarge = int(0) == 1L
            if (isLarge && index.size < 48) return null
            val size = if (isLarge) long(8) else int(0)
            // Version and flags, and the ID of the track
            var at = if (isLarge) 16 else 8
            val hasLongTimes = byte(at) != 0L
            val timescale = int(at + 8)
            if (timescale == 0L) return null
            at += 12
            var time = if (hasLongTimes) long(at) else int(at)
            var start = offset + size + if (hasLongTimes) long(at + 8) else int(at + 4)
            at += if (hasLongTimes) 16 else 8
            val count = (int(at) and 0xffff).toInt()
            at += 4
            val target = seconds * timescale
            for (segment in 0 until count) {
                if (at + 12 > index.size) return null
                val reference = int(at)
                // One that points to another index, not to media.
                if (reference shr 31 != 0L || reference == 0L) return null
                time += int(at + 4)
                if (target < time || segment == count - 1) return start until start + reference
                start += reference
                at += 12
            }
            return null
        }

        private const val SIDX = 0x73696478L
    }
}
