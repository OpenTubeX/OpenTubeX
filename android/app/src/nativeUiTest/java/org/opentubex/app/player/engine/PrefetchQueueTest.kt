package org.opentubex.app.player.engine

import java.io.IOException
import java.util.concurrent.Executor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.opentubex.app.player.engine.source.PrefetchQueue
import org.opentubex.app.player.engine.source.Prefetched

class PrefetchQueueTest {
    private val loads = ArrayList<Pair<Int, Prefetched>>()
    private val pending = ArrayDeque<Runnable>()
    private val now = Executor(Runnable::run)

    private fun queue(executor: Executor = now, maxBytes: Long = 1000, load: (Int, Prefetched) -> Unit = { item, into ->
        into.opened(4)
        into.append(ByteArray(4) { item.toByte() }, 4)
    }) = PrefetchQueue<Int>(2, maxBytes, executor, sizeOf = { null }) { item, into ->
        loads += item to into
        load(item, into)
    }.apply { follow("video", (1..6).toList()) }

    private fun Prefetched.text(): String {
        val buffer = ByteArray(3)
        var position = 0
        return buildString {
            while (true) {
                val count = read(position, buffer, 0, buffer.size)
                if (count < 0) break
                repeat(count) { append(buffer[it]) }
                position += count
            }
        }
    }

    @Test
    fun `loads what follows and hands it over once`() {
        val queue = queue()
        assertNull("nothing was loaded before the first one", queue.take(1))
        assertEquals(listOf(2, 3), loads.map { it.first })
        assertEquals("2222", queue.take(2)!!.text())
        assertEquals(listOf(2, 3, 4), loads.map { it.first })
        assertNull("a retry asks the network", queue.take(2))
    }

    @Test
    fun `a seek ends what is no longer next`() {
        val queue = queue()
        queue.take(1)
        assertNull(queue.take(5))
        assertEquals(listOf(true, true, false), loads.map { it.second.isCanceled })
        assertEquals(listOf(2, 3, 6), loads.map { it.first })
    }

    @Test
    fun `keeps few streams and little memory`() {
        val queue = queue(maxBytes = 4)
        queue.take(1)
        assertEquals("the first one filled the memory", listOf(2), loads.map { it.first })
        for (quality in 1..4) queue.follow("quality$quality", listOf(quality * 10, quality * 10 + 1))
        assertTrue(loads.single().second.isCanceled)
        assertNull(queue.take(2))
    }

    @Test
    fun `ends what does not fit once its server says how long it is`() {
        val queue = queue(executor = { pending.addLast(it) }, maxBytes = 6)
        queue.take(1)
        while (pending.isNotEmpty()) pending.removeFirst().run()
        assertEquals("the lengths were not known before", listOf(2 to false, 3 to true), loads.map { (item, loaded) -> item to loaded.isCanceled })
        assertEquals("2222", queue.take(2)!!.text())
        while (pending.isNotEmpty()) pending.removeFirst().run()
        assertEquals("only one of them fits", listOf(2, 3, 3), loads.map { it.first })
        assertEquals("3333", queue.take(3)!!.text())
    }

    @Test
    fun `a failed load asks the network again, or fails where it stopped`() {
        val refused = queue { _, _ -> throw IOException("refused") }
        refused.take(1)
        assertNull(refused.take(2)!!.awaitLength())
        loads.clear()
        val cut = queue { _, into ->
            into.opened(4)
            into.append(ByteArray(2), 2)
            throw IOException("cut")
        }
        cut.take(1)
        val loaded = cut.take(2)!!
        assertEquals(4L, loaded.awaitLength())
        assertEquals(2, loaded.read(0, ByteArray(8), 0, 8))
        assertThrows(IOException::class.java) { loaded.read(2, ByteArray(8), 0, 8) }
    }

    @Test
    fun `a reader waits for the bytes that still load`() {
        val queue = queue(executor = { pending.addLast(it) })
        queue.take(1)
        val loaded = queue.take(2)!!
        val loader = Thread { pending.removeFirst().run() }
        Thread { Thread.sleep(20); loader.start() }.start()
        assertEquals(4L, loaded.awaitLength())
        assertEquals("2222", loaded.text())
        loader.join()
    }
}
