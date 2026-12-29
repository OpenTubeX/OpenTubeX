package org.opentubex.app.player.engine.sabr

import android.util.Log
import java.io.IOException
import java.util.Base64
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.withContext

/** What a session needs from the shared core, see `sabrData` in Watch.js. */
class SabrConfig(
    val url: String,
    /** The PO token, in base64url. */
    val poToken: String,
    /** The configuration YouTube sent for the video, in base64. */
    val ustreamerConfig: String,
    val clientInfo: SabrClientInfo,
)

enum class SabrStreamKind { AUDIO, VIDEO, TEXT, LIVE_HEAD }

/** One segment, or one format's initialization data. */
class SabrRequest(
    val kind: SabrStreamKind,
    val format: SabrFormatId,
    val isInit: Boolean = false,
    /** The number of the segment. Null asks a live stream for the segment that contains [playerTimeMs]. */
    val sequenceNumber: Int? = null,
    val playerTimeMs: Long = 0,
    /** The height of a video format. */
    val resolution: Int? = null,
    /** Only segments of live streams have one. */
    val targetDurationMs: Long? = null,
)

/** The state of the player when it asks for a segment. */
class SabrRequestContext(
    val audioFormat: SabrFormatId,
    val videoFormat: SabrFormatId,
    val captionFormat: SabrFormatId? = null,
    val bufferedRanges: List<SabrBufferedRange> = emptyList(),
    val drcEnabled: Boolean = false,
    val voiceBoostEnabled: Boolean = false,
    val bandwidthEstimate: Long = 0,
    val playbackRate: Float = 1f,
    val viewportWidth: Int = 0,
    val viewportHeight: Int = 0,
    /** How long playback can go on without more data, read again while the request waits. */
    val bufferedAheadSeconds: () -> Double = { 0.0 },
    val currentPlaybackRate: () -> Float = { 1f },
)

/** Receives a segment while it arrives. */
interface SabrSink {
    /** Called once, before the first bytes. The length is -1 when the server does not tell. */
    fun onStart(segment: SabrSegment)
    fun onData(data: ByteArray, offset: Int, length: Int)
}

/** The segment that SABR delivers. For live streams, only its response tells the number and the time. */
class SabrSegment(/** [UNKNOWN] if a lookup found none. */ val sequenceNumber: Int, val startMs: Long, val length: Long) {
    companion object { const val UNKNOWN = -1 }
}

/** Called on the session's thread. */
interface SabrSessionListener {
    /** Playback waits this long for the server, which the player shows as a countdown. */
    fun onBackoff(durationMs: Long) {}

    /**
     * The session cannot go on and needs a new player response, once. [token]
     * goes with its request, and [mediaWithheld] tells that YouTube keeps the
     * rest of the media from sessions like this one.
     */
    fun onReloadRequired(token: String?, mediaWithheld: Boolean) {}

    /** YouTube distrusts the session's token, but still sends media for about a minute. */
    fun onAttestationPending() {}

    /** No newly minted token got the session attested. Playback goes on until YouTube withholds the media. */
    fun onAttestationFailed() {}

    fun onLiveHead(head: SabrLiveHead) {}
}

/**
 * Loads the segments of one video over SABR. Like the WebView interface, each
 * request asks for one segment of one format: it reports everything else as
 * buffered, reads until the segment is complete, and ends the response.
 *
 * All state is confined to [dispatcher], which must run one task at a time.
 * Audio and video load at the same time and share cookies, contexts, redirects
 * and the server's pacing.
 */
internal class SabrSession(
    config: SabrConfig,
    private val http: SabrHttp,
    private val dispatcher: CoroutineDispatcher,
    /** Milliseconds of a clock that never goes back. */
    private val now: () -> Long,
    private val listener: SabrSessionListener,
    /** Mints another PO token. Null when the video has no way to get one. */
    private val mintPoToken: (suspend () -> String?)?,
    private val log: (message: String, error: Throwable?) -> Unit = { message, error -> Log.w(TAG, message, error) },
) {
    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val ustreamerConfig = decodeBase64(config.ustreamerConfig)
    private val clientInfo = config.clientInfo

    private var poToken = decodeBase64(config.poToken)
    private var requestNumber = 0
    private var playbackCookie: ByteArray? = null
    private val contexts = LinkedHashMap<Int, SabrContextUpdate>()
    private val activeContextTypes = LinkedHashSet<Int>()
    private var backoffUntilMs = 0L
    private var reloadRequested = false
    private var attestationPending = false
    private var mediaWithheld = false
    /** Recent ad breaks, oldest first. */
    private val cuepoints = LinkedHashMap<String, SabrCuepoint>()
    private val deliveredMediaFor = HashSet<SabrStreamKind>()
    private val initData = HashMap<SabrFormatId, ByteArray>()

    private var pendingAttestationMints = 0
    private var minting: Job? = null
    private var attestationFailed = false

    /** The server's URL, which redirects change. */
    @Volatile var url = config.url
        private set

    /** Ends what the session does by itself. It goes on when it loads again, as a player that failed releases and prepares its source. */
    fun close() {
        scope.coroutineContext.cancelChildren()
    }

    /**
     * Loads what [request] asks for into [sink]. Throws [SabrException] when it
     * cannot, which can be after a part of the segment has arrived.
     */
    suspend fun load(request: SabrRequest, context: SabrRequestContext, timeoutMs: Long, sink: SabrSink): SabrSegment =
        withContext(dispatcher) {
            if (request.isInit) {
                initData[request.format]?.let { data ->
                    val segment = SabrSegment(0, 0, data.size.toLong())
                    sink.onStart(segment)
                    sink.onData(data, 0, data.size)
                    return@withContext segment
                }
            }
            if (!request.isInit) return@withContext run(request, context, timeoutMs, sink)
            val copy = CachingSink(sink)
            run(request, context, timeoutMs, copy).also { initData[request.format] = copy.toByteArray() }
        }

    /** Asks for the live head, which also reaches the listener. */
    suspend fun loadLiveHead(context: SabrRequestContext, timeoutMs: Long): SabrLiveHead = withContext(dispatcher) {
        val request = SabrRequest(SabrStreamKind.LIVE_HEAD, context.audioFormat, playerTimeMs = LIVE_HEAD_TIME_MS)
        val operation = Operation(request, context, NoSink)
        withTimeouts(timeoutMs, operation) { operation.run() }
        operation.liveHead ?: throw SabrProtocolException("The server reported no live head")
    }

    private suspend fun run(request: SabrRequest, context: SabrRequestContext, timeoutMs: Long, sink: SabrSink): SabrSegment {
        val operation = Operation(request, context, sink)
        return withTimeouts(timeoutMs, operation) { operation.run() }
    }

    private suspend fun <Result> withTimeouts(timeoutMs: Long, operation: Operation, block: suspend () -> Result): Result = supervisorScope {
        val work = async { block() }
        val timeout = OperationTimeout(this, timeoutMs) { work.cancel() }
        operation.timeout = timeout
        try {
            work.await()
        } catch (error: CancellationException) {
            if (!timeout.expired) throw error
            operation.warn("timed out")
            throw SabrTimeoutException(url)
        } finally {
            timeout.clear()
        }
    }

    private class OperationTimeout(private val scope: CoroutineScope, private val timeoutMs: Long, private val onExpired: () -> Unit) {
        private var timer: Job? = null
        private var wasReset = false
        var expired = false
            private set

        init { restart() }

        fun restart() {
            clear()
            timer = scope.launch {
                delay(timeoutMs)
                expired = true
                onExpired()
            }
        }

        fun resetOnce() {
            if (wasReset) return
            wasReset = true
            restart()
        }

        fun clear() {
            timer?.cancel()
            timer = null
        }
    }

    private fun mintPoToken() {
        val mint = mintPoToken ?: return
        if (minting?.isActive == true || attestationFailed) return
        if (pendingAttestationMints >= MAX_PENDING_ATTESTATION_MINTS) {
            // YouTube still distrusts the newest token, so it will withhold the
            // media after the first minute. The session keeps playing until then,
            // unless the player switches to other streams sooner.
            log("SABR session still pending attestation after $pendingAttestationMints new PO tokens", null)
            attestationFailed = true
            listener.onAttestationFailed()
            return
        }
        pendingAttestationMints++
        minting = scope.launch {
            try {
                val token = mint()
                if (!token.isNullOrEmpty()) {
                    poToken = decodeBase64(token)
                    // Requests waiting for withheld media can get it now.
                    if (isAttestedPoToken(token)) mediaWithheld = false
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                log("Failed to mint a PO token for the SABR session pending attestation", error)
            }
        }
    }

    /** What one response said. */
    private class Outcome {
        var header: SabrMediaHeader? = null
        var receivedBytes = 0L
        var isComplete = false
        var liveHead: SabrLiveHead? = null
        /** Another live segment of the requested format, sent for the requested time. */
        var neighbor: SabrMediaHeader? = null
        var policy: SabrRequestPolicy? = null
        var policyBackoffUntilMs = 0L
        var isRedirected = false
        var hasContextUpdate = false
        var needsPoToken = false
        var error: String? = null
        var isFinished = false
    }

    /** One request of the player, which can take several requests to the server. */
    private inner class Operation(private val request: SabrRequest, private val context: SabrRequestContext, private val sink: SabrSink) {
        lateinit var timeout: OperationTimeout
        var liveHead: SabrLiveHead? = null
            private set

        private val abr = SabrAbrRequest(
            audioFormat = context.audioFormat,
            videoFormat = context.videoFormat,
            captionFormat = context.captionFormat,
            isInit = request.isInit,
            bufferedRanges = context.bufferedRanges,
            resolution = request.resolution.takeIf { request.kind == SabrStreamKind.VIDEO },
            isAudio = request.kind == SabrStreamKind.AUDIO,
            bandwidthEstimate = context.bandwidthEstimate,
            playbackRate = context.playbackRate,
            viewportWidth = context.viewportWidth,
            viewportHeight = context.viewportHeight,
            drcEnabled = context.drcEnabled,
            voiceBoostEnabled = context.voiceBoostEnabled,
            ustreamerConfig = ustreamerConfig,
            clientInfo = clientInfo,
            playerTimeMs = request.playerTimeMs,
            poToken = poToken,
            playbackCookie = playbackCookie,
            contexts = activeContexts(),
            unsentContextTypes = unsentContextTypes(),
        )
        private var body = abr.encode(cuepoints.values)
        private var startedAtMs = now()
        private var backoffRounds = 0
        private var backoffTimeMs = 0L
        private var retries = 0
        private val isLiveLookup = request.targetDurationMs != null && request.sequenceNumber == null
        /** The requested live segment lies between these times. */
        private var afterMs = Double.NEGATIVE_INFINITY
        private var beforeMs = Double.POSITIVE_INFINITY

        suspend fun run(): SabrSegment {
            while (true) {
                // Requests of other streams end themselves once one asked for a reload.
                if (reloadRequested) throw SabrAbortedException()
                val isLoop = waitForBackoff()
                val needsReload = waitForWithheldMedia(isLoop)
                if (needsReload || retries >= MAX_RETRIES) {
                    if (request.kind == SabrStreamKind.TEXT) {
                        // Stuck captions skip their segment. A reload or a failed request
                        // would stop the audio and video that still play.
                        warn("captions kept backing off, skipping the segment")
                        return SabrSegment(request.sequenceNumber ?: SabrSegment.UNKNOWN, request.playerTimeMs, 0)
                    }
                    requestReload(null, "after a retry loop, backoffs: $backoffRounds ($backoffTimeMs ms), retries: $retries")
                    throw SabrAbortedException()
                }
                if (abr.poToken !== poToken) {
                    // A token minted while this request waited replaces the one it was encoded with.
                    abr.poToken = poToken
                    body = abr.encode(cuepoints.values)
                }
                val outcome = send()
                finish(outcome)?.let { return it }
                prepareRetry(outcome)
            }
        }

        private fun hasDeliveredMedia() = request.kind in deliveredMediaFor

        /** Waits while the server paces the session. Returns whether it only ever does that. */
        private suspend fun waitForBackoff(): Boolean {
            var waited = false
            while (backoffUntilMs > now()) {
                waited = true
                val backoffMs = backoffUntilMs - now()
                var waitMs = backoffMs
                // The countdown covers the video, so show it only while playback waits
                // on the backoff: before the first media, or once the buffer runs out.
                // At the live edge, SABR paces every segment with a short backoff while
                // a few seconds still play. Captions never hold playback back.
                if (request.kind != SabrStreamKind.TEXT) {
                    val rate = context.currentPlaybackRate().takeIf { it > 0 } ?: 1f
                    val bufferedMs = context.bufferedAheadSeconds() * 1000 / rate
                    val playableMs = if (hasDeliveredMedia()) (bufferedMs - BACKOFF_STALL_BUFFER_MS).toLong() else 0
                    if (playableMs > 0) waitMs = min(waitMs, max(playableMs, BACKOFF_BUFFER_POLL_MS))
                    else listener.onBackoff(backoffMs)
                }
                delay(waitMs)
                backoffTimeMs += waitMs
            }
            if (!waited) return false

            // Long backoffs mostly happen at the start of a video, so only the first
            // one gives the request more time.
            timeout.resetOnce()
            if (abr.poToken !== poToken) {
                // The backoffs so far answered an older token, and the new one may get the media.
                backoffRounds = 0
                backoffTimeMs = 0
            } else {
                backoffRounds++
            }
            // Pacing is normal once this stream has delivered media. An unstarted
            // video still needs a bounded recovery even when its audio works. One
            // long policy, including extensions from another loader, is no loop.
            // A session pending attestation only gets about a minute of media, after
            // which YouTube withholds the rest behind backoffs that never end.
            val isLoop = backoffRounds >= MAX_BACKOFF_ROUNDS || (backoffRounds > 1 && backoffTimeMs >= MAX_BACKOFF_MS)
            if (isLoop && !hasDeliveredMedia()) return true
            if (isLoop && attestationPending) mediaWithheld = true
            return false
        }

        /** Returns whether the session has to be reloaded, now that playback needs the media. */
        private suspend fun waitForWithheldMedia(isLoop: Boolean): Boolean {
            if (isLoop || !mediaWithheld) return isLoop
            // Requests cannot get withheld media, and a reload interrupts buffered
            // playback too. Wait without either until playback needs more media,
            // which a paused video may never do.
            timeout.clear()
            while (mediaWithheld && context.bufferedAheadSeconds() >= WITHHELD_MEDIA_RELOAD_BUFFER_SECONDS && !reloadRequested) {
                delay(WITHHELD_MEDIA_POLL_MS)
            }
            if (reloadRequested) throw SabrAbortedException()
            // An attested token gets the media without a reload.
            if (mediaWithheld) return true
            backoffRounds = 0
            backoffTimeMs = 0
            timeout.restart()
            return false
        }

        private suspend fun send(): Outcome {
            // Redirects and retry policies send a new request, so time each one on its own.
            startedAtMs = now()
            val outcome = Outcome()
            val requestUrl = withRequestNumber(url, requestNumber++)
            try {
                http.post(requestUrl, body).use { response ->
                    if (response.status !in 200..299) {
                        warn("bad HTTP status ${response.status}")
                        throw SabrHttpStatusException(response.status, requestUrl)
                    }
                    val reader = UmpReader(PartHandler(outcome))
                    val buffer = ByteArray(READ_BUFFER_BYTES)
                    while (!outcome.isFinished) {
                        val count = response.read(buffer)
                        if (count < 0) break
                        reader.feed(buffer, 0, count)
                    }
                }
            } catch (error: SabrException) {
                throw error
            } catch (error: IOException) {
                if (reloadRequested) throw SabrAbortedException()
                warn("connection error: ${error.message ?: error}", outcome)
                throw SabrConnectionException(error, requestUrl)
            }
            return outcome
        }

        private inner class PartHandler(private val outcome: Outcome) : UmpReader.Listener {
            // The end of the segment completes this request. Parts behind it can arrive in
            // the same read, but they must not change the pacing of another stream.
            override fun onMedia(headerId: Int, data: ByteArray, offset: Int, length: Int) {
                val header = outcome.header
                if (outcome.isFinished || header == null || header.headerId != headerId) return
                if (outcome.receivedBytes == 0L) sink.onStart(SabrSegment(header.sequenceNumber, header.startMs, header.lengthBytes ?: -1))
                outcome.receivedBytes += length
                sink.onData(data, offset, length)
            }

            override fun onPart(type: Int, payload: ByteArray) {
                if (outcome.isFinished) return
                try {
                    handle(type, payload)
                } catch (invalid: ProtoException) {
                    // Parts that cannot be read are ignored, like those of unknown types.
                    log("Ignoring an invalid SABR part of type $type", invalid)
                }
            }

            private fun handle(type: Int, payload: ByteArray) {
                when (type) {
                    UmpPart.MEDIA_HEADER -> if (outcome.header == null) onMediaHeader(SabrParts.mediaHeader(payload), outcome)
                    UmpPart.MEDIA_END -> onMediaEnd(UmpReader.varint(payload, 0).toInt(), outcome)
                    UmpPart.STREAM_PROTECTION_STATUS -> onProtectionStatus(SabrParts.protectionStatus(payload), outcome)
                    UmpPart.SABR_ERROR -> outcome.error = SabrParts.error(payload)
                    UmpPart.SABR_REDIRECT -> SabrParts.redirectUrl(payload)?.let {
                        url = it
                        outcome.isRedirected = true
                    }
                    UmpPart.NEXT_REQUEST_POLICY -> {
                        // Audio and video can reach this policy at different times. Count from
                        // its receipt, so that each waits only the remaining time.
                        val policy = SabrParts.requestPolicy(payload)
                        outcome.policy = policy
                        outcome.policyBackoffUntilMs = now() + policy.backoffTimeMs
                    }
                    UmpPart.CUEPOINT_LIST -> SabrParts.cuepoints(payload).forEach(::addCuepoint)
                    UmpPart.LIVE_METADATA -> SabrParts.liveHead(payload, now())?.let { head ->
                        listener.onLiveHead(head)
                        if (request.kind == SabrStreamKind.LIVE_HEAD) {
                            // The head arrives before the media at the live edge, which is not needed.
                            outcome.liveHead = head
                            outcome.isFinished = true
                        }
                    }
                    UmpPart.SABR_CONTEXT_UPDATE -> SabrParts.contextUpdate(payload)?.let { update ->
                        if (!update.keepsExisting || update.type !in contexts) contexts[update.type] = update
                        // This applies even when the existing value is kept.
                        if (update.sendByDefault) activeContextTypes += update.type
                        outcome.hasContextUpdate = true
                    }
                    UmpPart.SABR_CONTEXT_SENDING_POLICY -> SabrParts.sendingPolicy(payload).let { policy ->
                        activeContextTypes += policy.start
                        activeContextTypes -= policy.stop.toSet()
                        contexts -= policy.discard.toSet()
                    }
                    UmpPart.RELOAD_PLAYER_RESPONSE -> {
                        requestReload(SabrParts.reloadToken(payload), "because YouTube requested it")
                        throw SabrAbortedException()
                    }
                }
            }
        }

        private fun onMediaHeader(header: SabrMediaHeader, outcome: Outcome) {
            if (!request.format.matches(header.format) || request.kind == SabrStreamKind.LIVE_HEAD) return
            val isRequested = if (request.isInit) header.isInit
            else !header.isInit && (isLiveLookup || header.sequenceNumber == request.sequenceNumber)
            if (isRequested) {
                outcome.header = header
            } else if (request.targetDurationMs != null && !header.isInit && outcome.neighbor == null) {
                outcome.neighbor = header
            }
        }

        private fun onMediaEnd(headerId: Int, outcome: Outcome) {
            val header = outcome.header
            if (header == null || header.headerId != headerId) return
            if (header.lengthBytes != null && header.lengthBytes != outcome.receivedBytes) {
                outcome.error = outcome.error ?: "SABR segment length mismatch: expected ${header.lengthBytes}, received ${outcome.receivedBytes}"
            } else {
                outcome.isComplete = true
            }
            outcome.isFinished = true
        }

        private fun onProtectionStatus(status: Int, outcome: Outcome) {
            attestationPending = status == ATTESTATION_PENDING
            if (status == ATTESTATION_PENDING) {
                listener.onAttestationPending()
                // Like YouTube's player, send a new token, which BotGuard may trust.
                // A request sent before the last mint says nothing about its token.
                if (abr.poToken === poToken) mintPoToken()
            }
            if (status == ATTESTATION_REQUIRED) outcome.needsPoToken = true
        }

        private fun addCuepoint(cuepoint: SabrCuepoint) {
            // Keep reporting a break after it stopped: SABR withholds the segment
            // that ends the break until the request reports it.
            if (cuepoint.identifier in cuepoints) return
            cuepoints[cuepoint.identifier] = cuepoint
            if (cuepoints.size > MAX_REPORTED_CUEPOINTS) cuepoints -= cuepoints.keys.first()
        }

        /** The segment once it is complete, or null when the response asks for another request. */
        private fun finish(outcome: Outcome): SabrSegment? {
            val policyCookie = outcome.policy?.playbackCookie
            outcome.liveHead?.let {
                if (policyCookie != null) playbackCookie = policyCookie
                liveHead = it
                return SabrSegment(it.sequenceNumber, it.timeMs, 0)
            }
            val header = outcome.header
            if (header != null && outcome.receivedBytes > 0 && outcome.isComplete) {
                if (!request.isInit) deliveredMediaFor += request.kind
                // Policies received before the end of the media can set the cookie of the
                // session, which the following requests must carry.
                if (policyCookie != null) playbackCookie = policyCookie
                return SabrSegment(header.sequenceNumber, header.startMs, outcome.receivedBytes)
            }
            if (outcome.needsPoToken) {
                warn("invalid PO token", outcome)
                throw SabrProtocolException("Invalid PO token", fatal = true)
            }
            outcome.error?.let {
                warn(it, outcome)
                throw SabrProtocolException(it)
            }
            if (outcome.receivedBytes > 0) {
                warn("response ended before MEDIA_END", outcome)
                throw SabrProtocolException("Incomplete segment, missing MEDIA_END part")
            }
            if (outcome.policy == null && !outcome.isRedirected && !outcome.hasContextUpdate && outcome.neighbor == null) {
                warn("empty response", outcome)
                throw SabrProtocolException("Empty response, this should not happen")
            }
            return null
        }

        private suspend fun prepareRetry(outcome: Outcome) {
            // Responses with only a context count too, so that none of them can loop forever.
            retries++
            outcome.neighbor?.let(::retarget)
            outcome.policy?.let { policy ->
                backoffUntilMs = outcome.policyBackoffUntilMs
                if (policy.playbackCookie != null) playbackCookie = policy.playbackCookie
                abr.playbackCookie = playbackCookie
            }
            abr.contexts = activeContexts()
            abr.unsentContextTypes = unsentContextTypes()

            val next = abr.encode(cuepoints.values)
            // A response with only a context needs a changed request to make progress.
            // Explicit retry policies and redirects also apply to unchanged ones.
            if (outcome.policy == null && !outcome.isRedirected && next.contentEquals(body)) {
                warn("context update did not change the playback request")
                throw SabrProtocolException("The context update did not change the playback request")
            }
            body = next

            // SABR answers a live segment that is not out yet with a policy to retry
            // without a backoff. Ask again at a pace instead of flooding the server.
            val policy = outcome.policy
            if (policy != null && policy.backoffTimeMs == 0 && request.targetDurationMs != null &&
                outcome.neighbor == null && !outcome.hasContextUpdate
            ) delay(LIVE_SEGMENT_POLL_MS)
        }

        /**
         * Live segment times are estimates, which a segment shorter than the target
         * duration shifts by up to a segment. SABR answers a time with the segment
         * that contains it, so ask for the requested segment at a time derived from
         * the neighbor SABR sent instead, between the neighbors seen so far.
         */
        private fun retarget(neighbor: SabrMediaHeader) {
            val sequenceNumber = request.sequenceNumber ?: return
            val targetMs = (request.targetDurationMs ?: return).toDouble()
            if (neighbor.sequenceNumber < sequenceNumber) afterMs = max(afterMs, abr.playerTimeMs.toDouble())
            else beforeMs = min(beforeMs, neighbor.startMs.toDouble())

            var timeMs = neighbor.startMs + (sequenceNumber - neighbor.sequenceNumber + 0.5) * targetMs
            if (timeMs <= afterMs || timeMs >= beforeMs) {
                // Segments around it differ from the target duration.
                val after = if (afterMs.isFinite()) afterMs else beforeMs - targetMs
                val before = if (beforeMs.isFinite()) beforeMs else afterMs + targetMs
                timeMs = (after + before) / 2
            }
            abr.playerTimeMs = timeMs.roundToLong()
        }

        /** Logs a failed attempt with how much of the segment arrived, as the player only reports the last one. */
        fun warn(reason: String, outcome: Outcome? = null) {
            val received = outcome?.let { ", received ${it.receivedBytes} of ${it.header?.lengthBytes ?: "?"} media bytes" }.orEmpty()
            log("SABR request ${request.kind} ${request.format}, segment ${request.sequenceNumber} failed: $reason$received after ${now() - startedAtMs} ms", null)
        }
    }

    private fun requestReload(token: String?, reason: String) {
        if (reloadRequested) return
        reloadRequested = true
        log("Reloading the SABR stream $reason", null)
        listener.onReloadRequired(token, mediaWithheld)
    }

    private fun activeContexts() = contexts.values.filter { it.type in activeContextTypes }
    private fun unsentContextTypes() = contexts.keys.filter { it !in activeContextTypes }

    private object NoSink : SabrSink {
        override fun onStart(segment: SabrSegment) {}
        override fun onData(data: ByteArray, offset: Int, length: Int) {}
    }

    private class CachingSink(private val sink: SabrSink) : SabrSink {
        private val copy = java.io.ByteArrayOutputStream()
        fun toByteArray(): ByteArray = copy.toByteArray()
        override fun onStart(segment: SabrSegment) = sink.onStart(segment)
        override fun onData(data: ByteArray, offset: Int, length: Int) {
            copy.write(data, offset, length)
            sink.onData(data, offset, length)
        }
    }

    companion object {
        private const val TAG = "OpenTubeXSabr"
        private const val READ_BUFFER_BYTES = 32 * 1024
        private const val ATTESTATION_PENDING = 2
        private const val ATTESTATION_REQUIRED = 3

        /** Asks for the live head, as YouTube's player does when it joins a stream. */
        const val LIVE_HEAD_TIME_MS = 9_007_199_254_740_991L

        /**
         * BotGuard trusted only one in five to ten of its runs in December 2026, and
         * each mint tries up to three. YouTube serves about a minute of an
         * unattested session, which leaves time for all of them.
         */
        private const val MAX_PENDING_ATTESTATION_MINTS = 10
        private const val MAX_BACKOFF_MS = 20_000L
        private const val MAX_BACKOFF_ROUNDS = 6
        private const val MAX_RETRIES = 100
        /** Leaves time for a reload before playback runs out of withheld media. */
        private const val WITHHELD_MEDIA_RELOAD_BUFFER_SECONDS = 10.0
        private const val WITHHELD_MEDIA_POLL_MS = 1000L
        /** Playback waits on a backoff once less than this is buffered. */
        private const val BACKOFF_STALL_BUFFER_MS = 500
        /** Checks the buffer at most this often while playback outlasts a backoff. */
        private const val BACKOFF_BUFFER_POLL_MS = 250L
        private const val LIVE_SEGMENT_POLL_MS = 500L
        /**
         * Ad breaks are minutes apart, so this keeps the ones around the playhead.
         * SABR sends an evicted break again when playback returns to it.
         */
        private const val MAX_REPORTED_CUEPOINTS = 8
        /** BotGuard returns a longer token when it does not trust the attestation. */
        private const val MAX_ATTESTED_PO_TOKEN_LENGTH = 120

        fun isAttestedPoToken(token: String) = token.length <= MAX_ATTESTED_PO_TOKEN_LENGTH

        /** YouTube mixes both alphabets of base64, with and without padding. */
        internal fun decodeBase64(text: String): ByteArray =
            Base64.getMimeDecoder().decode(text.replace('-', '+').replace('_', '/').trimEnd('=').let { it + "=".repeat((4 - it.length % 4) % 4) })

        /** Sets `rn`, which counts the requests of a session. */
        internal fun withRequestNumber(url: String, number: Int): String {
            val query = url.indexOf('?')
            if (query < 0) return "$url?rn=$number"
            val rest = url.substring(query + 1).split('&').filter { it.isNotEmpty() && it.substringBefore('=') != "rn" }
            return url.substring(0, query + 1) + (rest + "rn=$number").joinToString("&")
        }
    }
}
