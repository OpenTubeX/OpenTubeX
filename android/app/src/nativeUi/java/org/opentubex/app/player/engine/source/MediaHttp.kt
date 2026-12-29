package org.opentubex.app.player.engine.source

import android.content.Context
import android.webkit.WebSettings
import java.io.IOException
import java.net.SocketTimeoutException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asExecutor
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.opentubex.app.PlayerPlatform
import org.opentubex.app.player.engine.sabr.SabrHttp
import org.opentubex.app.player.engine.sabr.SabrResponse

/**
 * The HTTP clients of the player. All of them belong to the app's shared ones,
 * which follow its proxy settings. Media3's own HTTP sources and Cronet would not.
 */
internal class MediaHttp(context: Context) {
    private val application = context.applicationContext

    /** What the WebView interface sent for media. Reading it can load the WebView, so not on the main thread. */
    val userAgent: String by lazy { runCatching { WebSettings.getDefaultUserAgent(application) }.getOrDefault(SABR_USER_AGENT) }

    /** The beginnings of videos that opened, or probably open next. */
    val prefixes = MediaPrefixes()

    val googleVideo: OkHttpClient by lazy { PlayerPlatform.googleVideoClient.newBuilder().addInterceptor(FirstResponseTimeout).build() }
    /** For other servers, which can redirect to any address. */
    val web: OkHttpClient get() = PlayerPlatform.googleVideoClient
    /** For streams that yt-dlp registered, whose headers and cookies redirects must not take along. */
    val external: OkHttpClient by lazy { PlayerPlatform.externalStreamClient(application) }
    val sabr: SabrHttp by lazy { OkHttpSabr(PlayerPlatform.sabrClient.newBuilder().addInterceptor(FirstResponseTimeout).build()) }

    companion object {
        /** The metadata of SABR streams comes from the WEB client, so their requests name its browser. */
        const val SABR_USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
    }
}

/** Gives up on a googlevideo node that does not answer in time, when there is a backup server to ask instead. */
internal object FirstResponseTimeout : Interceptor {
    private val timer = Executors.newSingleThreadScheduledExecutor { task -> Thread(task, "googlevideo-timeout").apply { isDaemon = true } }

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        if (GoogleVideoHosts.fallbackUrl(request.url.toString()) == null) return chain.proceed(request)
        val expired = AtomicBoolean()
        val timeout = timer.schedule({
            expired.set(true)
            chain.call().cancel()
        }, GoogleVideoHosts.RESPONSE_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        try {
            return chain.proceed(request)
        } catch (error: IOException) {
            if (expired.get()) throw SocketTimeoutException("The server did not answer in time").initCause(error) else throw error
        } finally {
            timeout.cancel(false)
        }
    }
}

/** Sends SABR requests with the headers YouTube's player sends, and switches to the backup server like other media. */
internal class OkHttpSabr(private val client: Call.Factory) : SabrHttp {
    override suspend fun post(url: String, body: ByteArray): SabrResponse {
        val target = GoogleVideoHosts.avoidUnreachable(url)
        val fallback = GoogleVideoHosts.fallbackUrl(target)
        val response = try {
            send(target, body)
        } catch (error: IOException) {
            if (fallback == null) throw error
            null
        }
        if (response != null && (fallback == null || response.status != 502)) return response
        response?.close()
        GoogleVideoHosts.markUnreachable(target)
        return send(GoogleVideoHosts.avoidUnreachable(target), body)
    }

    private suspend fun send(url: String, body: ByteArray): OkHttpSabrResponse {
        if (!PlayerPlatform.isSabrUrl(url)) throw IOException("Not a SABR server")
        val call = client.newCall(
            Request.Builder().url(url).post(body.toRequestBody())
                .header("content-type", "application/x-protobuf")
                .header("accept-encoding", "identity")
                .header("accept", "application/vnd.yt-ump")
                .header("user-agent", MediaHttp.SABR_USER_AGENT)
                .build()
        )
        return suspendCancellableCoroutine { continuation ->
            continuation.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) = continuation.resumeWithException(e)
                override fun onResponse(call: Call, response: Response) =
                    continuation.resume(OkHttpSabrResponse(call, response)) { _, unused, _ -> unused.close() }
            })
        }
    }
}

private class OkHttpSabrResponse(private val call: Call, private val response: Response) : SabrResponse {
    override val status get() = response.code
    private val stream = response.body.byteStream()

    override suspend fun read(buffer: ByteArray): Int = suspendCancellableCoroutine { continuation ->
        continuation.invokeOnCancellation { call.cancel() }
        READER.execute {
            val count = try {
                synchronized(stream) { stream.read(buffer) }
            } catch (error: IOException) {
                continuation.resumeWithException(error)
                return@execute
            }
            continuation.resume(count)
        }
    }

    override fun close() {
        // Ends the transfer right away instead of reading the rest of the response.
        call.cancel()
        // The stream breaks when it closes in the middle of a read, which the canceled call ends.
        READER.execute { synchronized(stream) { response.close() } }
    }

    private companion object {
        val READER = Dispatchers.IO.asExecutor()
    }
}
