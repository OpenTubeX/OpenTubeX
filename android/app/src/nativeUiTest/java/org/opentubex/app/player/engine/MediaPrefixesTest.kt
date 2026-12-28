package org.opentubex.app.player.engine

import java.nio.ByteBuffer
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.opentubex.app.player.engine.source.MediaPrefixes

class MediaPrefixesTest {
    private val file = ByteArray(400_000) { (it * 31).toByte() }
    private var nowMs = 0L
    private val prefixes = MediaPrefixes { nowMs }
    private val requests = ArrayList<String>()
    /** What the server answers with, by default what it was asked for. */
    private var answer: (IntRange) -> ByteArray = file::sliceArray

    private val client = OkHttpClient.Builder().addInterceptor { chain ->
        val range = chain.request().url.queryParameter("range")!!
        requests += range
        val (start, end) = range.split('-').map(String::toInt)
        Response.Builder().request(chain.request()).protocol(Protocol.HTTP_2).code(200).message("OK").body(answer(start..end).toResponseBody()).build()
    }.build()

    private fun url(itag: Int = 248, host: String = "rr1---sn-a") = "https://$host.googlevideo.com/videoplayback?id=abc&itag=$itag&lmt=1&clen=400000"

    private fun load(end: Long, url: String = url()) = prefixes.add(url, 0, end)?.also { prefixes.load(client, "test", url, it) }

    private fun MediaPrefixes.Range.bytes(position: Int, length: Int): ByteArray {
        val result = ByteArray(length)
        var filled = 0
        while (filled < length) filled += read((position + filled).toLong(), result, filled, length - filled).takeIf { it > 0 } ?: break
        return result.copyOf(filled)
    }

    @Test
    fun `what has loaded ahead is there for every address of the stream`() {
        load(199_999)
        assertEquals(listOf("0-199999"), requests)
        val other = url(host = "rr4---sn-b") + "&expire=2"
        assertArrayEquals(file.copyOfRange(100, 50_100), prefixes.find(other, 100, 50_000)!!.bytes(100, 50_000))
        // The rest of a request comes from the server, but only few bytes are not worth it.
        assertArrayEquals(file.copyOfRange(100_000, 200_000), prefixes.find(url(), 100_000, 200_000)!!.bytes(100_000, 200_000))
        assertNull(prefixes.find(url(), 199_000, 100_000))
        assertNull(prefixes.find(url(itag = 251), 0, 1000))
        assertNull(load(99_999))
    }

    @Test
    fun `a server that breaks off or ignores the range leaves nothing behind`() {
        answer = { file.sliceArray(0..100_000) }
        load(199_999)
        assertNull(prefixes.find(url(), 0, 100_000))
        answer = file::sliceArray
        assertNotNull(load(199_999))
        assertNotNull(prefixes.find(url(), 0, 100_000))
    }

    @Test
    fun `bytes that are on their way come from the server that the player would ask`() {
        val range = prefixes.add(url(), 0, 199_999)!!
        assertNull(prefixes.find(url(host = "rr4---sn-b"), 0, 1000))
        val found = prefixes.find(url(), 0, 1000)!!
        val read = FutureTask { found.bytes(0, 1000) }
        Thread(read).start()
        range.append(file, 0, 200_000)
        assertArrayEquals(file.copyOfRange(0, 1000), read.get(5, TimeUnit.SECONDS))
    }

    @Test
    fun `old streams make room for new ones`() {
        load(199_999)
        nowMs = 11 * 60_000L
        assertNull(prefixes.find(url(), 0, 1000))
        load(199_999)
        for (itag in 1..64) prefixes.add(url(itag), 0, 199_999)
        assertNull(prefixes.find(url(), 0, 1000))
        assertNotNull(prefixes.find(url(64), 0, 1000))
        prefixes.clear()
        assertNull(prefixes.find(url(64), 0, 1000))
    }

    @Test
    fun `an MP4 index names the bytes of the segment at a time`() {
        val index = ByteBuffer.allocate(32 + 3 * 12)
            .putInt(68).put("sidx".toByteArray()).putInt(0).putInt(1).putInt(1000).putInt(0).putInt(0).putShort(0).putShort(3)
        for (size in listOf(500, 700, 900)) index.putInt(size).putInt(5000).putInt(0)
        val bytes = index.array()
        assertEquals(1068L until 1568L, MediaPrefixes.segmentAt(bytes, 1000, 2.0))
        assertEquals(1568L until 2268L, MediaPrefixes.segmentAt(bytes, 1000, 5.0))
        assertEquals(2268L until 3168L, MediaPrefixes.segmentAt(bytes, 1000, 99.0))
        assertNull(MediaPrefixes.segmentAt(ByteArray(80), 1000, 2.0))
    }
}
