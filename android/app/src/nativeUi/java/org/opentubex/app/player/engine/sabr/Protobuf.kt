package org.opentubex.app.player.engine.sabr

/**
 * Writes the protocol buffer fields that SABR requests need. A null value
 * leaves the field out, while zero and false are written, like googlevideo does.
 */
internal class ProtoWriter {
    private var buffer = ByteArray(256)
    private var size = 0

    fun toByteArray(): ByteArray = buffer.copyOf(size)

    fun int32(field: Int, value: Int?) = int64(field, value?.toLong())

    fun int64(field: Int, value: Long?) {
        if (value == null) return
        tag(field, VARINT)
        varint(value)
    }

    fun bool(field: Int, value: Boolean?) = int64(field, value?.let { if (it) 1 else 0 })

    fun float(field: Int, value: Float?) {
        if (value == null) return
        tag(field, FIXED32)
        val bits = value.toRawBits()
        repeat(4) { byte(bits ushr (8 * it)) }
    }

    fun double(field: Int, value: Double?) {
        if (value == null) return
        tag(field, FIXED64)
        val bits = value.toRawBits()
        repeat(8) { byte((bits ushr (8 * it)).toInt()) }
    }

    fun bytes(field: Int, value: ByteArray?) {
        if (value == null) return
        tag(field, LENGTH_DELIMITED)
        varint(value.size.toLong())
        reserve(value.size)
        value.copyInto(buffer, size)
        size += value.size
    }

    fun string(field: Int, value: String?) = bytes(field, value?.encodeToByteArray())

    inline fun message(field: Int, write: ProtoWriter.() -> Unit) = bytes(field, ProtoWriter().apply(write).toByteArray())

    private fun tag(field: Int, wireType: Int) = varint((field.toLong() shl 3) or wireType.toLong())

    private fun varint(value: Long) {
        var rest = value
        while (rest and 0x7f.inv() != 0L) {
            byte((rest.toInt() and 0x7f) or 0x80)
            rest = rest ushr 7
        }
        byte(rest.toInt())
    }

    private fun byte(value: Int) {
        reserve(1)
        buffer[size++] = value.toByte()
    }

    private fun reserve(count: Int) {
        if (size + count > buffer.size) buffer = buffer.copyOf(maxOf(buffer.size * 2, size + count))
    }

    companion object {
        const val VARINT = 0
        const val FIXED64 = 1
        const val LENGTH_DELIMITED = 2
        const val FIXED32 = 5
    }
}

/** Data that is no valid message, such as one that ends early. */
internal class ProtoException(message: String) : IllegalArgumentException(message)

/**
 * Reads a message field by field. [next] moves to a field, whose [tag] tells
 * its number and type, and one of the read functions or [skip] then has to
 * consume its value.
 */
internal class ProtoReader(private val data: ByteArray, private var position: Int = 0, private val end: Int = data.size) {
    var tag = 0
        private set

    val field get() = tag ushr 3
    val wireType get() = tag and 7

    fun next(): Boolean {
        if (position >= end) return false
        tag = long().toInt()
        // Zero and the end of a group end a message.
        return tag != 0 && wireType != 4
    }

    fun long(): Long {
        var value = 0L
        var shift = 0
        while (shift < 70) {
            if (position >= end) throw ProtoException("The message ended inside a number")
            val byte = data[position++].toInt()
            value = value or ((byte and 0x7f).toLong() shl shift)
            if (byte and 0x80 == 0) return value
            shift += 7
        }
        throw ProtoException("Invalid number")
    }

    fun int(): Int = long().toInt()
    fun bool(): Boolean = long() != 0L

    fun double(): Double {
        val start = take(8)
        var bits = 0L
        repeat(8) { bits = bits or ((data[start + it].toLong() and 0xff) shl (8 * it)) }
        return Double.fromBits(bits)
    }

    fun bytes(): ByteArray {
        val length = length()
        val start = take(length)
        return data.copyOfRange(start, start + length)
    }

    fun string(): String {
        val length = length()
        return data.decodeToString(take(length), position)
    }

    fun message(): ProtoReader {
        val length = length()
        val start = take(length)
        return ProtoReader(data, start, start + length)
    }

    /** Reads a repeated number, which can arrive packed or one by one. */
    fun ints(target: MutableList<Int>) {
        if (wireType != ProtoWriter.LENGTH_DELIMITED) {
            target += int()
            return
        }
        val packed = message()
        while (packed.position < packed.end) target += packed.int()
    }

    fun skip() {
        when (wireType) {
            ProtoWriter.VARINT -> long()
            ProtoWriter.FIXED64 -> take(8)
            ProtoWriter.LENGTH_DELIMITED -> take(length())
            3 -> skipGroup()
            ProtoWriter.FIXED32 -> take(4)
            else -> throw ProtoException("Unknown wire type $wireType")
        }
    }

    private fun skipGroup() {
        val group = field
        while (next()) skip()
        if (wireType != 4 || field != group) throw ProtoException("The message ended inside a group")
    }

    private fun length(): Int {
        val length = long()
        if (length < 0 || length > end - position) throw ProtoException("The message ended inside a field")
        return length.toInt()
    }

    private fun take(count: Int): Int {
        if (count > end - position) throw ProtoException("The message ended inside a field")
        return position.also { position += count }
    }
}

/** Reads a whole message. [read] consumes the fields it knows and returns false for the others, which are skipped. */
internal inline fun ProtoReader.forEachField(read: ProtoReader.() -> Boolean) {
    while (next()) if (!read()) skip()
}
