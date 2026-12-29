package org.opentubex.app.player.engine

import java.io.ByteArrayOutputStream
import java.io.IOException
import kotlin.math.max
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.opentubex.app.player.engine.sabr.SabrAbortedException
import org.opentubex.app.player.engine.sabr.SabrBufferedRange
import org.opentubex.app.player.engine.sabr.SabrClientInfo
import org.opentubex.app.player.engine.sabr.SabrConfig
import org.opentubex.app.player.engine.sabr.SabrException
import org.opentubex.app.player.engine.sabr.SabrFormatId
import org.opentubex.app.player.engine.sabr.SabrHttp
import org.opentubex.app.player.engine.sabr.SabrHttpStatusException
import org.opentubex.app.player.engine.sabr.SabrRequest
import org.opentubex.app.player.engine.sabr.SabrRequestContext
import org.opentubex.app.player.engine.sabr.SabrResponse
import org.opentubex.app.player.engine.sabr.SabrSegment
import org.opentubex.app.player.engine.sabr.SabrSession
import org.opentubex.app.player.engine.sabr.SabrSessionListener
import org.opentubex.app.player.engine.sabr.SabrSink
import org.opentubex.app.player.engine.sabr.SabrStreamKind
import org.opentubex.app.player.engine.sabr.SabrTimeoutException

internal object Vectors {
    val json = Json { ignoreUnknownKeys = true }
    fun text(name: String) = checkNotNull(javaClass.getResourceAsStream("/$name")) { "Run _scripts/android/playerTestVectors.mjs" }
        .bufferedReader().use { it.readText() }
}

/**
 * Answers sessions the way _scripts/android/playerTestVectors.mjs answered the
 * shared JavaScript, and expects the same requests at the same times.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class SabrSessionTest {
    @Serializable
    class Recording(val session: Session, val sessions: List<Scenario>)

    @Serializable
    class Session(val url: String, val poToken: String, val ustreamerConfig: String, val clientInfo: SabrClientInfo)

    @Serializable
    class Scenario(
        val name: String, val tokens: List<Token>?, val bufferedSeconds: Double, val playbackRate: Float, val responses: List<Response>,
        val requests: List<Request>, val sent: List<Sent>, val events: List<Event>, val results: List<Result>,
    )

    @Serializable
    class Token(val token: String, val delayMs: Long = 0)

    @Serializable
    class Response(val status: Int, val error: String?, val chunks: List<String>)

    @Serializable
    class Range(val format: String, val startMs: Long, val durationMs: Long, val start: Int, val end: Int, val everything: Boolean)

    @Serializable
    class Request(
        val kind: SabrStreamKind, val format: String, val isInit: Boolean, val sequenceNumber: Int?, val startTimeMs: Long, val resolution: Int?,
        val targetDurationMs: Long?, val timeoutMs: Long, val audioFormat: String, val videoFormat: String, val captionFormat: String?,
        val drc: Boolean, val voiceBoost: Boolean, val ranges: List<Range>,
    )

    @Serializable
    data class Sent(val atMs: Long, val url: String, val body: String)

    @Serializable
    data class Event(
        val atMs: Long, val backoffMs: Long? = null, val reload: String? = null, val mediaWithheld: Boolean = false, val attestationFailed: Boolean = false,
    )

    @Serializable
    data class Result(val atMs: Long, val data: String? = null, val error: String? = null, val recoverable: Boolean? = null)

    private val recording = Vectors.json.decodeFromString<Recording>(Vectors.text("sabr-sessions.json"))

    @Test
    fun `sessions go like those of the shared code`() {
        assertTrue(recording.sessions.size > 20)
        for (scenario in recording.sessions) runTest { play(scenario) }
    }

    /** Playback that failed releases its source, and a retry prepares the same one. */
    @Test
    fun `sessions go on after the player has released them`() {
        for (scenario in recording.sessions) runTest { play(scenario, isPreparedAgain = true) }
    }

    private suspend fun TestScope.play(scenario: Scenario, isPreparedAgain: Boolean = false) {
        val sent = ArrayList<Sent>()
        val events = ArrayList<Event>()
        val http = object : SabrHttp {
            override suspend fun post(url: String, body: ByteArray): SabrResponse {
                val response = scenario.responses[minOf(sent.size, scenario.responses.lastIndex)]
                sent += Sent(currentTime, url, body.toHexString())
                if (response.error != null) throw IOException(response.error)
                return FakeResponse(response.status, response.chunks.map(String::hexToByteArray))
            }
        }
        val tokens = ArrayDeque(scenario.tokens.orEmpty())
        val mint: suspend () -> String? = {
            val token = tokens.removeFirstOrNull()
            if (token != null && token.delayMs > 0) delay(token.delayMs)
            token?.token
        }
        val session = SabrSession(
            SabrConfig(recording.session.url, recording.session.poToken, recording.session.ustreamerConfig, recording.session.clientInfo),
            http,
            StandardTestDispatcher(testScheduler),
            { currentTime },
            object : SabrSessionListener {
                override fun onBackoff(durationMs: Long) { events += Event(currentTime, backoffMs = durationMs) }
                override fun onReloadRequired(token: String?, mediaWithheld: Boolean) {
                    events += Event(currentTime, reload = token.orEmpty(), mediaWithheld = mediaWithheld)
                }
                override fun onAttestationFailed() { events += Event(currentTime, attestationFailed = true) }
            },
            mint.takeIf { scenario.tokens != null },
            log = { _, _ -> },
        )
        if (isPreparedAgain) session.close()
        delivered = null
        val results = scenario.requests.map { request(session, scenario, it) }
        session.close()

        assertEquals(scenario.name, scenario.results, results)
        assertEquals(scenario.name, scenario.events, events)
        assertEquals(scenario.name, scenario.sent.map { it.atMs to it.url }, sent.map { it.atMs to it.url })
        for ((index, expected) in scenario.sent.withIndex()) assertEquals("${scenario.name}, request $index", expected.body, sent[index].body)
    }

    private suspend fun TestScope.request(session: SabrSession, scenario: Scenario, request: Request): Result {
        val received = ByteArrayOutputStream()
        val sink = object : SabrSink {
            override fun onStart(segment: SabrSegment) = received.reset()
            override fun onData(data: ByteArray, offset: Int, length: Int) = received.write(data, offset, length)
        }
        try {
            if (request.kind == SabrStreamKind.LIVE_HEAD) {
                val head = session.loadLiveHead(context(scenario, request), request.timeoutMs)
                val expected = Vectors.json.parseToJsonElement(scenario.results.single().data!!.hexToByteArray().decodeToString()).jsonObject
                fun value(key: String) = expected.getValue(key).jsonPrimitive.long
                assertEquals(value("sequenceNumber"), head.sequenceNumber.toLong())
                assertEquals(value("timeMs"), head.timeMs)
                assertEquals(value("minSeekableTimeMs"), head.minSeekableTimeMs)
                assertEquals(value("maxSeekableTimeMs"), head.maxSeekableTimeMs)
                return scenario.results.single()
            }
            delivered = session.load(sabrRequest(request), context(scenario, request), request.timeoutMs, sink)
            return Result(currentTime, data = received.toByteArray().toHexString())
        } catch (error: SabrException) {
            val name = when (error) {
                is SabrAbortedException -> "aborted"
                is SabrHttpStatusException -> "status"
                is SabrTimeoutException -> "timeout"
                else -> "failed"
            }
            return Result(currentTime, error = name, recoverable = error.isRecoverable)
        }
    }

    private var delivered: SabrSegment? = null

    /**
     * The transport of the shared code finds out which live segment follows the
     * delivered one, which the chunk source of the native player does instead.
     */
    private fun sabrRequest(request: Request): SabrRequest {
        val format = SabrFormatId.parse(request.format)
        val target = request.targetDurationMs
            ?: return SabrRequest(request.kind, format, request.isInit, request.sequenceNumber, request.startTimeMs, request.resolution)
        val previous = delivered
            ?: return SabrRequest(request.kind, format, playerTimeMs = request.startTimeMs, resolution = request.resolution, targetDurationMs = target)
        return SabrRequest(
            request.kind, format, sequenceNumber = previous.sequenceNumber + 1, playerTimeMs = previous.startMs + target * 3 / 2,
            resolution = request.resolution, targetDurationMs = target,
        )
    }

    private fun TestScope.context(scenario: Scenario, request: Request) = SabrRequestContext(
        audioFormat = SabrFormatId.parse(request.audioFormat),
        videoFormat = SabrFormatId.parse(request.videoFormat),
        captionFormat = request.captionFormat?.let(SabrFormatId::parse),
        bufferedRanges = request.ranges.map {
            SabrBufferedRange(SabrFormatId.parse(it.format), it.startMs, it.durationMs, it.start, it.end, it.everything)
        },
        drcEnabled = request.drc,
        voiceBoostEnabled = request.voiceBoost,
        bandwidthEstimate = if (request.kind == SabrStreamKind.LIVE_HEAD) 0 else 2_345_678,
        playbackRate = scenario.playbackRate,
        viewportWidth = 1280,
        viewportHeight = 720,
        bufferedAheadSeconds = { max(0.0, scenario.bufferedSeconds - currentTime / 1000.0) },
        currentPlaybackRate = { scenario.playbackRate },
    )

    private class FakeResponse(override val status: Int, chunks: List<ByteArray>) : SabrResponse {
        private val rest = ArrayDeque(chunks)
        override suspend fun read(buffer: ByteArray): Int {
            val chunk = rest.removeFirstOrNull() ?: return -1
            chunk.copyInto(buffer)
            return chunk.size
        }
        override fun close() {}
    }
}
