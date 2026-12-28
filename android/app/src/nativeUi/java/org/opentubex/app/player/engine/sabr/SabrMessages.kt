package org.opentubex.app.player.engine.sabr

import kotlin.math.floor
import kotlin.math.roundToLong
import kotlinx.serialization.Serializable

/** Identifies one encoding of a video. [xtags] is null when it has none. */
@Serializable
data class SabrFormatId(val itag: Int, val lastModified: String = "0", val xtags: String? = null) {
    /** The ID that the shared code gives the format, see getSabrFormatId. */
    override fun toString() = "$itag-$lastModified-${xtags.orEmpty()}"

    /** The server leaves out fields that are zero or empty, such as the last modification of live formats. */
    fun matches(received: SabrFormatId?): Boolean = received != null && received.itag == itag &&
        received.lastModified == lastModified && received.xtags.orEmpty() == xtags.orEmpty()

    internal fun write(writer: ProtoWriter) {
        writer.int32(1, itag)
        writer.int64(2, lastModified.toULongOrNull()?.toLong() ?: 0)
        writer.string(3, xtags)
    }

    companion object {
        fun parse(id: String): SabrFormatId {
            // xtags can contain hyphens, so only the first two separators count.
            val (itag, lastModified, xtags) = id.split('-', limit = 3).let { if (it.size == 3) it else it + List(3 - it.size) { "" } }
            return SabrFormatId(itag.toIntOrNull() ?: 0, lastModified.ifEmpty { "0" }, xtags.ifEmpty { null })
        }

        internal fun read(reader: ProtoReader): SabrFormatId {
            var itag = 0
            var lastModified = "0"
            var xtags: String? = null
            reader.forEachField {
                when (tag) {
                    8 -> itag = int()
                    16 -> lastModified = long().toULong().toString()
                    26 -> xtags = string()
                    else -> return@forEachField false
                }
                true
            }
            return SabrFormatId(itag, lastModified, xtags)
        }
    }
}

@Serializable
data class SabrClientInfo(
    val clientName: Int? = null,
    val clientVersion: String? = null,
    val osName: String? = null,
    val osVersion: String? = null,
    val hl: String? = null,
    val deviceMake: String? = null,
    val deviceModel: String? = null,
) {
    internal fun write(writer: ProtoWriter) {
        writer.string(1, hl)
        writer.string(12, deviceMake)
        writer.string(13, deviceModel)
        writer.int32(16, clientName)
        writer.string(17, clientVersion)
        writer.string(18, osName)
        writer.string(19, osVersion)
    }
}

/** Media the request reports as buffered. */
data class SabrBufferedRange(
    val format: SabrFormatId,
    val startTimeMs: Long,
    val durationMs: Long,
    val startSegmentIndex: Int,
    val endSegmentIndex: Int,
    val coversEverything: Boolean = false,
) {
    internal fun write(writer: ProtoWriter) {
        writer.message(1) { format.write(this) }
        writer.int64(2, startTimeMs)
        writer.int64(3, durationMs)
        writer.int32(4, startSegmentIndex)
        writer.int32(5, endSegmentIndex)
        if (coversEverything) {
            writer.message(6) {
                int64(1, 0)
                int64(2, durationMs)
                int32(3, 1000)
            }
        }
    }

    companion object {
        /** Keeps the server from sending any segment of the format. */
        fun everything(format: SabrFormatId) =
            SabrBufferedRange(format, 0, Int.MAX_VALUE.toLong(), Int.MAX_VALUE, Int.MAX_VALUE, coversEverything = true)
    }
}

/** What the player does and wants, as `VideoPlaybackAbrRequest` tells the server. */
internal class SabrAbrRequest(
    val audioFormat: SabrFormatId,
    val videoFormat: SabrFormatId,
    val captionFormat: SabrFormatId?,
    val isInit: Boolean,
    val bufferedRanges: List<SabrBufferedRange>,
    /** The height of the video format. Only video requests have one. */
    val resolution: Int?,
    val isAudio: Boolean,
    val bandwidthEstimate: Long,
    val playbackRate: Float,
    val viewportWidth: Int,
    val viewportHeight: Int,
    val drcEnabled: Boolean,
    val voiceBoostEnabled: Boolean,
    val ustreamerConfig: ByteArray,
    val clientInfo: SabrClientInfo,
    var playerTimeMs: Long,
    var poToken: ByteArray,
    var playbackCookie: ByteArray?,
    var contexts: List<SabrContextUpdate>,
    var unsentContextTypes: List<Int>,
) {
    fun encode(cuepoints: Collection<SabrCuepoint>): ByteArray = ProtoWriter().apply {
        message(1) { writeClientState(this) }
        if (!isInit) for (format in listOfNotNull(audioFormat, videoFormat, captionFormat)) message(2) { format.write(this) }
        for (range in bufferedRanges) message(3) { range.write(this) }
        bytes(5, ustreamerConfig)
        message(16) { audioFormat.write(this) }
        message(17) { videoFormat.write(this) }
        if (captionFormat != null) message(18) { captionFormat.write(this) }
        message(19) { writeStreamerContext(this) }
        for (cuepoint in cuepoints) {
            message(24) {
                string(7, cuepoint.identifier)
                // Like YouTube's player when it throttles ad requests, this skips the ad.
                int32(8, AD_STATE_RATECONTROL_CLIENT)
                int64(10, cuepoint.startTimeMs)
                int64(11, cuepoint.durationMs)
            }
        }
    }.toByteArray()

    private fun writeClientState(writer: ProtoWriter) = with(writer) {
        if (resolution != null) int64(13, 0)
        int32(16, resolution)
        int32(18, viewportWidth)
        int32(19, viewportHeight)
        int32(21, resolution)
        bool(22, false)
        int64(23, bandwidthEstimate)
        int64(28, playerTimeMs)
        float(35, playbackRate)
        int32(40, if (captionFormat != null) TRACK_TYPES_WITH_CAPTIONS else if (isAudio) 1 else 0)
        bool(46, drcEnabled)
        bool(76, voiceBoostEnabled)
    }

    private fun writeStreamerContext(writer: ProtoWriter) = with(writer) {
        message(1) { clientInfo.write(this) }
        bytes(2, poToken)
        bytes(3, playbackCookie)
        for (context in contexts) {
            message(5) {
                int32(1, context.type)
                bytes(2, context.value)
            }
        }
        for (type in unsentContextTypes) int32(6, type)
    }

    private companion object {
        const val AD_STATE_RATECONTROL_CLIENT = 11
        /** Audio, video and captions. SABR sends no captions without both of the others. */
        const val TRACK_TYPES_WITH_CAPTIONS = 7
    }
}

/** The IDs of the parts of a response. */
internal object UmpPart {
    const val MEDIA_HEADER = 20
    const val MEDIA = 21
    const val MEDIA_END = 22
    const val LIVE_METADATA = 31
    const val NEXT_REQUEST_POLICY = 35
    const val SABR_REDIRECT = 43
    const val SABR_ERROR = 44
    const val RELOAD_PLAYER_RESPONSE = 46
    const val SABR_CONTEXT_UPDATE = 57
    const val STREAM_PROTECTION_STATUS = 58
    const val SABR_CONTEXT_SENDING_POLICY = 59
    const val CUEPOINT_LIST = 69
}

internal data class SabrMediaHeader(
    val headerId: Int,
    val isInit: Boolean,
    val sequenceNumber: Int,
    val startMs: Long,
    val format: SabrFormatId?,
    /** Null when the server does not tell. */
    val lengthBytes: Long?,
)

internal class SabrRequestPolicy(val backoffTimeMs: Int, val playbackCookie: ByteArray?)

internal class SabrContextUpdate(val type: Int, val value: ByteArray, val sendByDefault: Boolean, val keepsExisting: Boolean)

internal class SabrSendingPolicy(val start: List<Int>, val stop: List<Int>, val discard: List<Int>)

internal data class SabrCuepoint(val identifier: String, val startTimeMs: Long, val durationMs: Long)

/** The newest segment of a live stream, and how far back it can be played. */
data class SabrLiveHead(
    val sequenceNumber: Int,
    val timeMs: Long,
    val minSeekableTimeMs: Long,
    val maxSeekableTimeMs: Long,
    /** When the head was reported, on the session's clock. */
    val receivedAtMs: Long,
)

/** Reads the messages of response parts. Each function throws for invalid data. */
internal object SabrParts {
    fun mediaHeader(data: ByteArray): SabrMediaHeader {
        var headerId = 0
        var isInit = false
        var sequenceNumber = 0
        var startMs = 0L
        var format: SabrFormatId? = null
        var lengthBytes: Long? = null
        ProtoReader(data).forEachField {
            when (tag) {
                8 -> headerId = int()
                64 -> isInit = bool()
                72 -> sequenceNumber = int()
                88 -> startMs = long()
                106 -> format = SabrFormatId.read(message())
                112 -> lengthBytes = long()
                else -> return@forEachField false
            }
            true
        }
        return SabrMediaHeader(headerId, isInit, sequenceNumber, startMs, format, lengthBytes)
    }

    fun requestPolicy(data: ByteArray): SabrRequestPolicy {
        var backoffTimeMs = 0
        var cookie: ByteArray? = null
        ProtoReader(data).forEachField {
            when (tag) {
                32 -> backoffTimeMs = int()
                58 -> cookie = bytes()
                else -> return@forEachField false
            }
            true
        }
        return SabrRequestPolicy(backoffTimeMs, cookie)
    }

    /** Null when the server reports no usable head. */
    fun liveHead(data: ByteArray, receivedAtMs: Long): SabrLiveHead? {
        var sequenceNumber: Long? = null
        var timeMs: Long? = null
        var minTicks: Long? = null
        var minTimescale = 0
        var maxTicks: Long? = null
        var maxTimescale = 0
        ProtoReader(data).forEachField {
            when (tag) {
                24 -> sequenceNumber = long()
                32 -> timeMs = long()
                96 -> minTicks = long()
                104 -> minTimescale = int()
                112 -> maxTicks = long()
                120 -> maxTimescale = int()
                else -> return@forEachField false
            }
            true
        }
        val sequence = sequenceNumber?.takeIf { it in 1..Int.MAX_VALUE } ?: return null
        val time = timeMs ?: return null
        fun toMs(ticks: Long?, timescale: Int) = if (ticks != null && timescale > 0) (ticks * 1000.0 / timescale).roundToLong() else time
        return SabrLiveHead(sequence.toInt(), time, toMs(minTicks, minTimescale), toMs(maxTicks, maxTimescale), receivedAtMs)
    }

    fun redirectUrl(data: ByteArray): String? {
        var url: String? = null
        ProtoReader(data).forEachField { (tag == 10).also { if (it) url = string() } }
        return url?.ifEmpty { null }
    }

    fun error(data: ByteArray): String {
        var type: String? = null
        var code: Int? = null
        ProtoReader(data).forEachField {
            when (tag) {
                10 -> type = string()
                16 -> code = int()
                else -> return@forEachField false
            }
            true
        }
        return "SABR Error: type: $type, code: $code"
    }

    /** The token that a new player request passes back, null without one. */
    fun reloadToken(data: ByteArray): String? {
        var token: String? = null
        ProtoReader(data).forEachField {
            if (tag != 10) return@forEachField false
            message().forEachField { (tag == 10).also { if (it) token = string() } }
            true
        }
        return token
    }

    /** Null for an update without a type or a value. */
    fun contextUpdate(data: ByteArray): SabrContextUpdate? {
        var type: Int? = null
        var value: ByteArray? = null
        var sendByDefault = false
        var writePolicy = 0
        ProtoReader(data).forEachField {
            when (tag) {
                8 -> type = int()
                26 -> value = bytes()
                32 -> sendByDefault = bool()
                40 -> writePolicy = int()
                else -> return@forEachField false
            }
            true
        }
        val updated = value
        if (type == null || updated == null || updated.isEmpty()) return null
        return SabrContextUpdate(type, updated, sendByDefault, keepsExisting = writePolicy == 2)
    }

    fun sendingPolicy(data: ByteArray): SabrSendingPolicy {
        val start = ArrayList<Int>()
        val stop = ArrayList<Int>()
        val discard = ArrayList<Int>()
        ProtoReader(data).forEachField {
            when (tag) {
                8, 10 -> ints(start)
                16, 18 -> ints(stop)
                24, 26 -> ints(discard)
                else -> return@forEachField false
            }
            true
        }
        return SabrSendingPolicy(start, stop, discard)
    }

    fun protectionStatus(data: ByteArray): Int {
        var status = 0
        ProtoReader(data).forEachField { (tag == 8).also { if (it) status = int() } }
        return status
    }

    /** The ad breaks of a list. */
    fun cuepoints(data: ByteArray): List<SabrCuepoint> {
        val result = ArrayList<SabrCuepoint>()
        ProtoReader(data).forEachField {
            if (tag != 10) return@forEachField false
            readCuepoint(message())?.let(result::add)
            true
        }
        return result
    }

    private fun readCuepoint(info: ProtoReader): SabrCuepoint? {
        var hasCuepoint = false
        var hasTimeRange = false
        var identifier = ""
        var durationSeconds = 0.0
        var playheadSeconds = 0.0
        var startTicks = 0L
        var timescale = 0
        info.forEachField {
            when (tag) {
                10 -> {
                    hasCuepoint = true
                    message().forEachField {
                        when (tag) {
                            25 -> durationSeconds = double()
                            33 -> playheadSeconds = double()
                            50 -> identifier = string()
                            else -> return@forEachField false
                        }
                        true
                    }
                }
                34 -> {
                    hasTimeRange = true
                    message().forEachField {
                        when (tag) {
                            8 -> startTicks = long()
                            24 -> timescale = int()
                            else -> return@forEachField false
                        }
                        true
                    }
                }
                else -> return@forEachField false
            }
            true
        }
        if (!hasCuepoint || !hasTimeRange) return null
        val scale = if (timescale == 0) 1000 else timescale
        return SabrCuepoint(
            identifier,
            startTimeMs = floor((startTicks.toDouble() / scale - playheadSeconds) * 1000).toLong(),
            durationMs = (durationSeconds * 1000).roundToLong(),
        )
    }
}
