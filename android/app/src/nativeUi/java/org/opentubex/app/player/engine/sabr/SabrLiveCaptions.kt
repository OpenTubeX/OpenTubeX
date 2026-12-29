package org.opentubex.app.player.engine.sabr

/** A line of captions, in milliseconds of the media timeline. */
data class CaptionCue(val startMs: Long, val endMs: Long, val text: String, val settings: String = "")

/**
 * Reads the live caption segments of SABR. They are fragmented MP4 like the
 * media, and each sample is a complete WebVTT document whose X-TIMESTAMP-MAP
 * places its cues on the media timeline, as in HLS.
 */
internal object SabrLiveCaptions {
    private const val MPEG_TIMESCALE = 90_000
    /** Timestamps of MPEG transport streams have 33 bits. */
    private const val ROLLOVER = 1L shl 33
    private val TIMING = Regex("^(\\S+)[ \\t]+-->[ \\t]+(\\S+)(.*)$")

    fun parse(segment: ByteArray, segmentStartMs: Long): List<CaptionCue> =
        documents(segment).flatMap { document -> parseDocument(document, segmentStartMs) }.toList()

    private fun documents(segment: ByteArray): Sequence<String> = sequence {
        var position = 0
        while (position + 8 <= segment.size) {
            var size = uint32(segment, position)
            var header = 8
            if (size == 1L && position + 16 <= segment.size) {
                size = (uint32(segment, position + 8) shl 32) or uint32(segment, position + 12)
                header = 16
            } else if (size == 0L) {
                size = (segment.size - position).toLong()
            }
            if (size < header || size > segment.size - position) throw IllegalArgumentException("Invalid caption segment")
            val type = String(segment, position + 4, 4, Charsets.ISO_8859_1)
            // Segments without captions have an empty sample.
            if (type == "mdat" && size > header) yield(String(segment, position + header, size.toInt() - header))
            position += size.toInt()
        }
    }

    private fun uint32(data: ByteArray, offset: Int): Long =
        (0 until 4).fold(0L) { value, index -> (value shl 8) or (data[offset + index].toLong() and 0xff) }

    private fun parseDocument(document: String, segmentStartMs: Long): List<CaptionCue> {
        val blocks = document.removePrefix("\uFEFF").replace("\r\n", "\n").replace('\r', '\n').split(Regex("\n{2,}"))
        val header = blocks.firstOrNull()?.takeIf { it.startsWith("WEBVTT") } ?: return emptyList()
        val offsetMs = timestampOffset(header, segmentStartMs)
        return blocks.drop(1).mapNotNull { block -> parseCue(block.trim('\n'), offsetMs) }
    }

    private fun timestampOffset(header: String, segmentStartMs: Long): Long {
        val map = header.lineSequence().firstOrNull { it.startsWith("X-TIMESTAMP-MAP") } ?: return 0
        val local = Regex("LOCAL:((?:\\d{1,}:)?\\d{2}:\\d{2}\\.\\d{3})").find(map)?.groupValues?.get(1)?.let(::timeMs) ?: return 0
        var ticks = Regex("MPEGTS:(\\d+)").find(map)?.groupValues?.get(1)?.toLongOrNull() ?: return 0
        // Servers that wrap the timestamp are brought back to the time of the segment.
        val segmentTicks = segmentStartMs * MPEG_TIMESCALE / 1000
        while (ticks < segmentTicks - ROLLOVER / 2) ticks += ROLLOVER
        return ticks * 1000 / MPEG_TIMESCALE - local
    }

    private fun parseCue(block: String, offsetMs: Long): CaptionCue? {
        val lines = block.lines()
        // An identifier can precede the times.
        val index = lines.take(2).indexOfFirst { "-->" in it }
        if (index < 0) return null
        val (start, end, settings) = TIMING.find(lines[index])?.destructured ?: return null
        val text = lines.drop(index + 1).joinToString("\n").trim()
        if (text.isEmpty()) return null
        return CaptionCue((timeMs(start) ?: return null) + offsetMs, (timeMs(end) ?: return null) + offsetMs, text, settings.trim())
    }

    private fun timeMs(text: String): Long? {
        val parts = text.split(':')
        if (parts.size !in 2..3) return null
        val seconds = parts.last().toDoubleOrNull() ?: return null
        val minutes = parts[parts.size - 2].toLongOrNull() ?: return null
        val hours = if (parts.size == 3) parts[0].toLongOrNull() ?: return null else 0
        return hours * 3_600_000 + minutes * 60_000 + Math.round(seconds * 1000)
    }
}
