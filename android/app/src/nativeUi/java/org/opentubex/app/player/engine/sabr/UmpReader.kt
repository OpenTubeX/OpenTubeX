package org.opentubex.app.player.engine.sabr

import java.io.IOException

/**
 * Splits a SABR response into its parts while it arrives. Every part is
 * complete when it is reported, except for media, whose bytes are passed on
 * right away so that playback can start before the rest has arrived.
 */
internal class UmpReader(private val listener: Listener) {
    interface Listener {
        fun onPart(type: Int, payload: ByteArray)
        /** Some bytes of a [UmpPart.MEDIA] part, without the header ID in front of them. */
        fun onMedia(headerId: Int, data: ByteArray, offset: Int, length: Int)
    }

    /** The first bytes of a part, up to its type, size and the header ID of media. */
    private val head = ByteArray(15)
    private var headSize = 0

    private var type = NONE
    private var remaining = 0L
    private var mediaHeaderId = 0
    private var hasMediaHeaderId = false
    private var payload = ByteArray(0)
    private var payloadSize = 0
    private var received = 0L

    fun feed(data: ByteArray, offset: Int = 0, length: Int = data.size) {
        received += length
        if (received > MAX_RESPONSE_BYTES) throw IOException("SABR response exceeds the size limit")
        var position = offset
        val end = offset + length
        while (position < end || (type != NONE && remaining == 0L)) {
            position = when {
                type == NONE -> readPartHead(data, position)
                type == UmpPart.MEDIA && !hasMediaHeaderId -> readMediaHeaderId(data, position, end)
                type == UmpPart.MEDIA -> readMedia(data, position, end)
                else -> readPayload(data, position, end)
            }
        }
    }

    private fun readPartHead(data: ByteArray, position: Int): Int {
        head[headSize++] = data[position]
        val typeLength = varintLength(head[0])
        if (headSize <= typeLength) return position + 1
        val sizeLength = varintLength(head[typeLength])
        if (headSize < typeLength + sizeLength) return position + 1

        type = varint(head, 0).toInt()
        remaining = varint(head, typeLength)
        headSize = 0
        hasMediaHeaderId = false
        payloadSize = 0
        if (remaining > MAX_RESPONSE_BYTES) throw IOException("SABR part exceeds the response size limit")
        return position + 1
    }

    private fun readMediaHeaderId(data: ByteArray, position: Int, end: Int): Int {
        if (remaining == 0L) return finishPart(position)
        if (position == end) return end
        head[headSize++] = data[position]
        remaining--
        if (headSize == varintLength(head[0])) {
            mediaHeaderId = varint(head, 0).toInt()
            hasMediaHeaderId = true
            headSize = 0
        }
        return position + 1
    }

    private fun readMedia(data: ByteArray, position: Int, end: Int): Int {
        val count = minOf(remaining, (end - position).toLong()).toInt()
        if (count > 0) listener.onMedia(mediaHeaderId, data, position, count)
        remaining -= count
        return if (remaining == 0L) finishPart(position + count) else position + count
    }

    private fun readPayload(data: ByteArray, position: Int, end: Int): Int {
        val count = minOf(remaining, (end - position).toLong()).toInt()
        if (payload.size < payloadSize + count) payload = payload.copyOf(maxOf(payloadSize + count, minOf(payload.size * 2, MAX_RESPONSE_BYTES)))
        data.copyInto(payload, payloadSize, position, position + count)
        payloadSize += count
        remaining -= count
        if (remaining > 0) return position + count
        val part = type
        finishPart(position + count)
        listener.onPart(part, payload.copyOf(payloadSize))
        return position + count
    }

    private fun finishPart(position: Int): Int {
        type = NONE
        headSize = 0
        return position
    }

    companion object {
        /**
         * A safety budget of this app, not a protocol maximum. A response has one
         * requested segment, so this leaves room for high bitrates.
         */
        const val MAX_RESPONSE_BYTES = 128 * 1024 * 1024
        private const val NONE = -1

        fun varintLength(first: Byte): Int = when (val value = first.toInt() and 0xff) {
            in 0 until 0x80 -> 1
            in 0x80 until 0xc0 -> 2
            in 0xc0 until 0xe0 -> 3
            in 0xe0 until 0xf0 -> 4
            else -> 5.also { check(value >= 0xf0) }
        }

        /** Reads a UMP number, whose first byte tells its length, unlike those of protocol buffers. */
        fun varint(data: ByteArray, offset: Int): Long {
            val length = if (offset < data.size) varintLength(data[offset]) else 1
            if (offset + length > data.size) throw ProtoException("The part ended inside a number")
            var value = if (length == 5) 0L else (data[offset].toLong() and (0xffL shr length))
            var shift = if (length == 5) 0 else 8 - length
            for (index in 1 until length) {
                value = value or ((data[offset + index].toLong() and 0xff) shl shift)
                shift += 8
            }
            return value
        }
    }
}
