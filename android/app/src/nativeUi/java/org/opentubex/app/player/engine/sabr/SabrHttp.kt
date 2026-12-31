package org.opentubex.app.player.engine.sabr

import java.io.Closeable
import java.io.IOException

/** Sends a session's requests. The tests answer them without a network. */
internal interface SabrHttp {
    /** Throws [IOException] when no server answered. Canceling the coroutine ends the request. */
    suspend fun post(url: String, body: ByteArray): SabrResponse
}

internal interface SabrResponse : Closeable {
    val status: Int

    /** Reads what has arrived, at least one byte, or returns -1 at the end. */
    suspend fun read(buffer: ByteArray): Int

    /** Ends the response, also when more of it would follow. */
    override fun close()
}

/** Why a segment could not be loaded. */
sealed class SabrException(message: String, cause: Throwable? = null) : IOException(message, cause) {
    /** Whether asking for the same segment again can help. */
    open val isRecoverable get() = true
}

/** The session is being replaced, so its requests end without being a failure. */
class SabrAbortedException : SabrException("The SABR session is being replaced")

class SabrTimeoutException(val url: String) : SabrException("The SABR request timed out")

class SabrHttpStatusException(val status: Int, val url: String) : SabrException("SABR server answered with HTTP $status") {
    override val isRecoverable get() = status != 401 && status != 403
}

class SabrProtocolException(message: String, private val fatal: Boolean = false) : SabrException(message) {
    override val isRecoverable get() = !fatal
}

class SabrConnectionException(cause: Throwable, val url: String) : SabrException("Connection to the googlevideo server failed", cause)
