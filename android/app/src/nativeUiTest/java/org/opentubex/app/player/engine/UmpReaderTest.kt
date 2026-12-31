package org.opentubex.app.player.engine

import java.io.ByteArrayOutputStream
import java.io.IOException
import kotlinx.serialization.Serializable
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.opentubex.app.player.engine.sabr.UmpPart
import org.opentubex.app.player.engine.sabr.UmpReader

class UmpReaderTest {
    @Serializable
    class Numbers(val umpNumbers: List<Number>)

    @Serializable
    class Number(val value: Long, val bytes: String)

    private class Collector : UmpReader.Listener {
        val parts = ArrayList<Pair<Int, String>>()
        val media = HashMap<Int, ByteArrayOutputStream>()
        override fun onPart(type: Int, payload: ByteArray) { parts += type to payload.toHexString() }
        override fun onMedia(headerId: Int, data: ByteArray, offset: Int, length: Int) =
            media.getOrPut(headerId, ::ByteArrayOutputStream).write(data, offset, length)
    }

    private fun number(value: Int): ByteArray = when {
        value < 0x80 -> byteArrayOf(value.toByte())
        value < 0x4000 -> byteArrayOf((value and 0x3f or 0x80).toByte(), (value shr 6).toByte())
        else -> byteArrayOf((value and 0x1f or 0xc0).toByte(), (value shr 5).toByte(), (value shr 13).toByte())
    }

    private fun part(type: Int, payload: ByteArray) = number(type) + number(payload.size) + payload

    @Test
    fun `reads numbers like googlevideo writes them`() {
        for (number in Vectors.json.decodeFromString<Numbers>(Vectors.text("player-rules.json")).umpNumbers) {
            val bytes = number.bytes.hexToByteArray()
            assertEquals(bytes.size, UmpReader.varintLength(bytes[0]))
            assertEquals(number.value, UmpReader.varint(bytes, 0))
        }
    }

    @Test
    fun `finds the same parts wherever the response is split`() {
        val data = ByteArray(300) { (it * 7).toByte() }
        val response = part(UmpPart.MEDIA_HEADER, byteArrayOf(8, 1)) + part(300, ByteArray(0)) + part(UmpPart.MEDIA, number(256) + data) +
            part(UmpPart.MEDIA, number(2)) + part(UmpPart.MEDIA, number(256) + byteArrayOf(1, 2)) + part(UmpPart.MEDIA_END, number(256))
        for (size in 1..response.size) {
            val collector = Collector()
            val reader = UmpReader(collector)
            for (start in response.indices step size) reader.feed(response, start, minOf(size, response.size - start))
            assertEquals(listOf(UmpPart.MEDIA_HEADER to "0801", 300 to "", UmpPart.MEDIA_END to "8004"), collector.parts)
            assertEquals(setOf(256), collector.media.keys)
            assertArrayEquals(data + byteArrayOf(1, 2), collector.media.getValue(256).toByteArray())
        }
    }

    @Test
    fun `refuses a part or a response beyond the size limit`() {
        // A part of 128 MiB and a byte, of which only the declaration arrives
        val declaration = number(UmpPart.MEDIA) + byteArrayOf(0xf0.toByte(), 1, 0, 0, 8)
        assertThrows(IOException::class.java) { UmpReader(Collector()).feed(declaration) }

        val chunk = part(300, ByteArray(1024 * 1024))
        val reader = UmpReader(object : UmpReader.Listener {
            override fun onPart(type: Int, payload: ByteArray) {}
            override fun onMedia(headerId: Int, data: ByteArray, offset: Int, length: Int) {}
        })
        repeat(127) { reader.feed(chunk) }
        assertThrows(IOException::class.java) { reader.feed(chunk) }
    }
}
