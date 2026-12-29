package org.opentubex.app.player.engine.source

import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.ParserException
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy.FallbackOptions
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy.FallbackSelection
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy.LoadErrorInfo
import java.io.FileNotFoundException
import java.net.SocketTimeoutException
import org.opentubex.app.player.engine.sabr.SabrAbortedException
import org.opentubex.app.player.engine.sabr.SabrException
import org.opentubex.app.player.engine.sabr.SabrTimeoutException

/**
 * Decides which failed requests are sent again. Whatever this gives up on
 * reaches the core, which can replace the source.
 */
@OptIn(UnstableApi::class)
internal class LoadErrors(private val isOnline: () -> Boolean) : LoadErrorHandlingPolicy {
    /** When segment requests started timing out, without a segment loading since. */
    @Volatile private var timeoutsStartedAt = 0L

    override fun onLoadTaskConcluded(loadTaskId: Long) {
        timeoutsStartedAt = 0
    }

    override fun getRetryDelayMsFor(loadErrorInfo: LoadErrorInfo): Long {
        val error = loadErrorInfo.exception
        val delayMs = (loadErrorInfo.errorCount * 1000L).coerceAtMost(MAX_RETRY_DELAY_MS)
        if (error is SabrException && !error.isRecoverable || error is SabrAbortedException) return C.TIME_UNSET
        if (error is ParserException || error is FileNotFoundException || error is HttpDataSource.CleartextNotPermittedException) return C.TIME_UNSET
        if (error is HttpDataSource.InvalidResponseCodeException && error.responseCode in FINAL_STATUS) return C.TIME_UNSET
        // The stream goes on where it stopped once the connection is back.
        if (!isOnline()) return MAX_RETRY_DELAY_MS
        if (isTimeout(error)) {
            // On a slow network this does not mean that the format is broken. Audio and
            // video time out separately, so limit the time rather than the retries.
            val now = SystemClock.elapsedRealtime()
            if (timeoutsStartedAt == 0L) timeoutsStartedAt = now
            return if (now - timeoutsStartedAt < TIMEOUT_RECOVERY_MS) delayMs else C.TIME_UNSET
        }
        return if (loadErrorInfo.errorCount < MAX_ATTEMPTS) delayMs else C.TIME_UNSET
    }

    /** Never ends a load that [getRetryDelayMsFor] still wants to repeat. */
    override fun getMinimumLoadableRetryCount(dataType: Int): Int = Int.MAX_VALUE

    /** Automatic quality goes on with another format when the server has a problem with one. */
    override fun getFallbackSelectionFor(fallbackOptions: FallbackOptions, loadErrorInfo: LoadErrorInfo): FallbackSelection? {
        val status = (loadErrorInfo.exception as? HttpDataSource.InvalidResponseCodeException)?.responseCode ?: return null
        if (status == 401 || status == 403 || status == 429) return null
        return listOf(LoadErrorHandlingPolicy.FALLBACK_TYPE_LOCATION, LoadErrorHandlingPolicy.FALLBACK_TYPE_TRACK)
            .firstOrNull(fallbackOptions::isFallbackAvailable)
            ?.let { FallbackSelection(it, FORMAT_EXCLUSION_MS) }
    }

    companion object {
        private const val MAX_ATTEMPTS = 3
        private const val MAX_RETRY_DELAY_MS = 5_000L
        private const val TIMEOUT_RECOVERY_MS = 60_000L
        private const val FORMAT_EXCLUSION_MS = 30_000L
        /** Asking again does not change these answers. */
        private val FINAL_STATUS = setOf(401, 403, 404, 410, 429)

        fun isTimeout(error: Throwable): Boolean =
            generateSequence(error) { it.cause.takeIf { cause -> cause !== it } }.take(8).any { it is SocketTimeoutException || it is SabrTimeoutException }
    }
}
