package org.opentubex.app.player.engine.source

import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.Executor

/**
 * Loads what follows an item once that is taken.
 *
 * @param ahead how many items after the taken one load
 * @param maxBytes that wait in memory
 * @param sizeOf how long an item is, null when only its server knows
 * @param load reads an item until its end, or until it is canceled
 */
internal class PrefetchQueue<Item : Any>(
    private val ahead: Int,
    private val maxBytes: Long,
    private val executor: Executor,
    private val sizeOf: (Item) -> Long?,
    private val load: (Item, Prefetched) -> Unit,
) {
    private class Stream<Item>(var items: List<Item>, val waiting: LinkedHashMap<Item, Prefetched> = LinkedHashMap()) {
        /** The most that an item took, which the next one of unknown length probably takes too. */
        var largest = 0L
    }

    /** The streams that play, such as a video and its audio, the last used one at the end. */
    private val streams = LinkedHashMap<String, Stream<Item>>()

    /** Sets the order of a stream's items, which grows while it is live. */
    @Synchronized
    fun follow(name: String, items: List<Item>) {
        val stream = streams[name]
        if (stream != null) stream.items = items
        else streams[name] = Stream(items)
        // Every quality is a stream of its own.
        val idle = streams.entries.iterator()
        while (streams.size > MAX_STREAMS && idle.hasNext()) {
            idle.next().value.waiting.values.forEach(Prefetched::cancel)
            idle.remove()
        }
    }

    /** What was loaded of the item so far, null when nothing was. Starts to load the items after it. */
    @Synchronized
    fun take(item: Item): Prefetched? {
        val (name, stream) = streams.entries.lastOrNull { item in it.value.items } ?: return null
        streams.remove(name)
        streams[name] = stream
        val taken = stream.waiting.remove(item)
        val index = stream.items.indexOf(item)
        val next = stream.items.subList(index + 1, (index + 1 + ahead).coerceAtMost(stream.items.size))
        // Left behind by a seek
        stream.waiting.entries.removeAll { (waiting, loaded) -> (waiting !in next).also { if (it) loaded.cancel() } }
        for (following in next) {
            if (following in stream.waiting) continue
            val expected = sizeOf(following) ?: stream.largest
            if (reservedBytes() + expected > maxBytes) break
            val loading = Prefetched(expected, ::reserve)
            stream.waiting[following] = loading
            executor.execute { loading.run { load(following, loading) } }
        }
        return taken
    }

    private fun reservedBytes() = streams.values.sumOf { stream -> stream.waiting.values.sumOf { it.reserved } }

    /** Makes room for all [bytes] of an item, or ends it, so that the player loads it itself. One that was taken already has no limit. */
    @Synchronized
    private fun reserve(loading: Prefetched, bytes: Long): Boolean {
        val stream = streams.values.firstOrNull { it.waiting.containsValue(loading) } ?: return true
        stream.largest = maxOf(stream.largest, bytes)
        val fits = reservedBytes() - loading.reserved + bytes <= maxBytes
        if (fits) loading.reserved = bytes
        else {
            stream.waiting.values.remove(loading)
            loading.cancel()
        }
        return fits
    }

    private companion object {
        /** A video and its audio, and those of another quality while it changes. */
        const val MAX_STREAMS = 4
    }
}

/**
 * Bytes that one thread loads while another may already read them.
 *
 * @param reserved the memory that its queue keeps for it
 * @param reserve asks the queue for more before it is used
 */
internal class Prefetched(var reserved: Long, private val reserve: (Prefetched, Long) -> Boolean) {
    private val lock = Object()
    private var bytes = ByteArray(0)
    private var length: Long? = null
    private var isDone = false
    private var failure: IOException? = null
    private var size = 0

    @Volatile var isCanceled = false
        private set

    fun opened(length: Long) {
        val isKnown = length in 1..Int.MAX_VALUE.toLong()
        if (isKnown && !reserve(this, length)) return
        synchronized(lock) {
            if (isCanceled) return
            this.length = length
            if (isKnown) bytes = ByteArray(length.toInt())
            lock.notifyAll()
        }
    }

    fun append(data: ByteArray, count: Int) {
        // The queue locks itself before its items, so it is asked without the lock of this one.
        val grown = synchronized(lock) { if (size + count > bytes.size) maxOf(size + count, bytes.size * 2) else null }
        // What was expected stays reserved, as nobody knows yet how much follows.
        if (grown != null && !reserve(this, maxOf(reserved, grown.toLong()))) return
        synchronized(lock) {
            if (isCanceled) return
            if (grown != null) bytes = bytes.copyOf(grown)
            data.copyInto(bytes, size, 0, count)
            size += count
            lock.notifyAll()
        }
    }

    /** Runs the load, whose failure reaches the reader. */
    fun run(load: () -> Unit) {
        val error = try {
            if (!isCanceled) load()
            null
        } catch (error: IOException) {
            error
        } catch (error: RuntimeException) {
            IOException(error)
        }
        synchronized(lock) {
            failure = error
            isDone = true
            lock.notifyAll()
        }
    }

    /** How long it is, or null when it could not be opened, which another request may still do. */
    fun awaitLength(): Long? = synchronized(lock) {
        await { length != null || isDone || isCanceled }
        length.takeIf { !isCanceled }
    }

    /** Copies what follows [position], waiting for it, and returns -1 at the end. */
    fun read(position: Int, into: ByteArray, offset: Int, count: Int): Int = synchronized(lock) {
        await { size > position || isDone || isCanceled }
        if (size > position) {
            val copied = minOf(count, size - position)
            bytes.copyInto(into, offset, position, position + copied)
            return@synchronized copied
        }
        if (isCanceled) throw InterruptedIOException()
        failure?.let { throw it }
        -1
    }

    /** Ends the load and frees its memory. */
    fun cancel() = synchronized(lock) {
        isCanceled = true
        bytes = ByteArray(0)
        size = 0
        lock.notifyAll()
    }

    private inline fun await(condition: () -> Boolean) {
        try {
            while (!condition()) lock.wait()
        } catch (interrupted: InterruptedException) {
            // ExoPlayer interrupts loads that it no longer needs.
            Thread.currentThread().interrupt()
            throw InterruptedIOException()
        }
    }
}
