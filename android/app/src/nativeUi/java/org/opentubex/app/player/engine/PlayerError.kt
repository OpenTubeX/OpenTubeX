package org.opentubex.app.player.engine

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.ExoPlaybackException
import androidx.media3.exoplayer.mediacodec.MediaCodecDecoderException
import androidx.media3.exoplayer.mediacodec.MediaCodecRenderer
import androidx.media3.exoplayer.source.BehindLiveWindowException
import org.opentubex.app.player.engine.sabr.SabrAbortedException
import org.opentubex.app.player.engine.sabr.SabrConnectionException
import org.opentubex.app.player.engine.sabr.SabrHttpStatusException
import org.opentubex.app.player.engine.sabr.SabrProtocolException
import org.opentubex.app.player.engine.sabr.SabrTimeoutException
import org.opentubex.app.player.engine.source.LoadErrors

/**
 * A playback error in the terms of the shared recovery code, which decides by
 * the codes of Shaka Player (views/Watch/playerErrorRecovery.js).
 */
data class PlayerError(
    val code: Code,
    /** The status of the server's answer, for [Code.BAD_HTTP_STATUS]. */
    val httpStatus: Int? = null,
    /** The address that failed, for errors of the network. */
    val url: String? = null,
    /** For logs and for the text in the error card. */
    val message: String = "",
    val positionSeconds: Double = 0.0,
) {
    /** [shakaCode] is what `shaka.util.Error.Code` calls it. */
    enum class Code(val shakaCode: Int) {
        /** The server answered with an error. */
        BAD_HTTP_STATUS(1001),
        /** The connection failed. */
        HTTP_ERROR(1002),
        TIMEOUT(1003),
        /** The manifest or the media cannot be read. */
        MANIFEST_ERROR(4000),
        /** The device failed to decode the media. */
        VIDEO_ERROR(3016),
        /** The source has nothing to play in the wanted format. */
        NO_STREAM(4032),
        /** The media is encrypted for apps that have a license for it. */
        DRM(6001),
        UNKNOWN(0),
    }

    /** What the core shows in front of its own explanation, such as `[BAD_HTTP_STATUS: 403]`. */
    val label: String get() = if (httpStatus != null) "[$code: $httpStatus]" else "[$code]"

    val isConnectionProblem get() = code == Code.HTTP_ERROR || code == Code.TIMEOUT

    companion object {
        /** The words of the core for streams that it cannot recover, as a parser's own message means nothing to viewers. */
        const val UNREADABLE = "[MANIFEST_ERROR] Unable to recover the video stream. Please reload this video."

        @OptIn(UnstableApi::class)
        internal fun of(error: Throwable, positionSeconds: Double): PlayerError {
            val causes = generateSequence(error) { it.cause.takeIf { cause -> cause !== it } }.take(10).toList()
            fun result(code: Code, status: Int? = null, url: String? = null, cause: Throwable = error) =
                PlayerError(code, status, url, if (code == Code.MANIFEST_ERROR) UNREADABLE else cause.message ?: error.message ?: cause.javaClass.simpleName, positionSeconds)

            for (cause in causes) {
                when (cause) {
                    is HttpDataSource.InvalidResponseCodeException ->
                        return result(Code.BAD_HTTP_STATUS, cause.responseCode, cause.dataSpec.uri.toString(), cause)
                    is SabrHttpStatusException -> return result(Code.BAD_HTTP_STATUS, cause.status, cause.url, cause)
                    is SabrTimeoutException -> return result(Code.TIMEOUT, url = cause.url, cause = cause)
                    is SabrConnectionException -> return result(if (LoadErrors.isTimeout(cause)) Code.TIMEOUT else Code.HTTP_ERROR, url = cause.url, cause = cause)
                    is SabrProtocolException, is SabrAbortedException -> return result(Code.HTTP_ERROR, cause = cause)
                    is HttpDataSource.HttpDataSourceException ->
                        return result(if (LoadErrors.isTimeout(cause)) Code.TIMEOUT else Code.HTTP_ERROR, url = cause.dataSpec.uri.toString(), cause = cause)
                }
            }
            val code = (error as? PlaybackException)?.errorCode ?: return result(Code.UNKNOWN)
            return result(
                when (code) {
                    PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED -> Code.HTTP_ERROR
                    PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT, PlaybackException.ERROR_CODE_TIMEOUT -> Code.TIMEOUT
                    in PlaybackException.ERROR_CODE_IO_UNSPECIFIED until PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED -> Code.HTTP_ERROR
                    in PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED until PlaybackException.ERROR_CODE_DECODER_INIT_FAILED -> Code.MANIFEST_ERROR
                    in PlaybackException.ERROR_CODE_DECODER_INIT_FAILED until PlaybackException.ERROR_CODE_DRM_UNSPECIFIED -> Code.VIDEO_ERROR
                    in PlaybackException.ERROR_CODE_DRM_UNSPECIFIED..PlaybackException.ERROR_CODE_DRM_LICENSE_EXPIRED -> Code.DRM
                    else -> Code.UNKNOWN
                },
            )
        }

        /** Whether the stream only has to jump back to what is still available. */
        @OptIn(UnstableApi::class)
        internal fun isBehindLiveWindow(error: PlaybackException): Boolean =
            error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW ||
                generateSequence<Throwable>(error) { it.cause }.take(10).any { it is BehindLiveWindowException }

        /** The type of the track whose decoder failed, null for other errors. */
        @OptIn(UnstableApi::class)
        internal fun failedDecoder(error: PlaybackException): Int? {
            if (error !is ExoPlaybackException || error.type != ExoPlaybackException.TYPE_RENDERER) return null
            val isDecoder = error.errorCode in PlaybackException.ERROR_CODE_DECODER_INIT_FAILED until PlaybackException.ERROR_CODE_DRM_UNSPECIFIED ||
                error.cause is MediaCodecDecoderException || error.cause is MediaCodecRenderer.DecoderInitializationException
            if (!isDecoder) return null
            return when {
                error.rendererFormat?.sampleMimeType.orEmpty().startsWith("video/") -> C.TRACK_TYPE_VIDEO
                error.rendererFormat?.sampleMimeType.orEmpty().startsWith("audio/") -> C.TRACK_TYPE_AUDIO
                else -> null
            }
        }

        /** Whether a SABR session ended because it asked for a new one. */
        internal fun isReplaced(error: Throwable): Boolean = generateSequence(error) { it.cause }.take(10).any { it is SabrAbortedException }
    }
}
