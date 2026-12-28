package org.opentubex.app.player.engine.source

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.ByteArrayDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.datasource.okhttp.OkHttpDataSource
import java.io.InterruptedIOException
import java.net.SocketTimeoutException
import okhttp3.OkHttpClient
import org.opentubex.app.PlayerPlatform

/**
 * Loads everything a player asks for: files and downloads from the device,
 * googlevideo by the rules of its servers, and the streams of other sites with
 * the headers that yt-dlp registered for them.
 */
@OptIn(UnstableApi::class)
internal class MediaDataSource private constructor(
    /** Files and the web without special rules. */
    private val general: DataSource,
    private val googleVideo: DataSource,
    private val external: DataSource,
) : DataSource {
    class Factory(context: Context, private val http: MediaHttp) : DataSource.Factory {
        private val application = context.applicationContext

        override fun createDataSource(): DataSource {
            fun source(client: OkHttpClient) = OkHttpDataSource.Factory(client).setUserAgent(http.userAgent).createDataSource()
            return MediaDataSource(
                DefaultDataSource(application, source(http.web)),
                GoogleVideoDataSource(source(http.googleVideo), http.prefixes),
                source(http.external),
            )
        }
    }

    private var current: DataSource? = null

    override fun addTransferListener(transferListener: TransferListener) {
        general.addTransferListener(transferListener)
        googleVideo.addTransferListener(transferListener)
        external.addTransferListener(transferListener)
    }

    override fun open(dataSpec: DataSpec): Long {
        val url = dataSpec.uri.toString()
        // Media3's own source for these takes every comma for the one that ends the header.
        if (DataUri.isDataUri(url)) return open(ByteArrayDataSource(DataUri.text(url).toByteArray()), dataSpec)
        if (!url.startsWith("http", ignoreCase = true)) return open(general, dataSpec)
        if (GoogleVideoHosts.supportsRangeParameter(url)) return open(googleVideo, dataSpec)
        // Read again for each request, as cookies can change.
        val headers = PlayerPlatform.externalStreamHeaders(url)
        return when {
            headers != null -> open(external, if (headers.isEmpty()) dataSpec else dataSpec.withAdditionalHeaders(headers))
            GoogleVideoHosts.isGoogleVideo(url) -> open(googleVideo, dataSpec)
            else -> open(general, dataSpec)
        }
    }

    private fun open(source: DataSource, dataSpec: DataSpec): Long {
        current = source
        return source.open(dataSpec)
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int = checkNotNull(current).read(buffer, offset, length)
    override fun getUri(): Uri? = current?.uri
    override fun getResponseHeaders(): Map<String, List<String>> = current?.responseHeaders.orEmpty()

    override fun close() {
        current?.close()
        current = null
    }
}

/**
 * Asks googlevideo for ranges with its query parameter, and switches to the
 * backup server when the assigned one does not answer. The first bytes of a
 * stream can be here already, see [MediaPrefixes].
 */
@OptIn(UnstableApi::class)
internal class GoogleVideoDataSource(private val upstream: DataSource, private val prefixes: MediaPrefixes) : DataSource {
    private val known = KnownBytes(::openUpstream)
    /** Keeps what the server delivers now. */
    private var remembered: MediaPrefixes.Range? = null

    override fun addTransferListener(transferListener: TransferListener) = upstream.addTransferListener(transferListener)

    override fun open(dataSpec: DataSpec): Long {
        if (dataSpec.length == C.LENGTH_UNSET.toLong()) return openUpstream(dataSpec)
        val url = dataSpec.uri.toString()
        known.open(dataSpec, prefixes.find(url, dataSpec.position, dataSpec.length))?.let { return it }
        if (dataSpec.position < MediaPrefixes.MAX_REMEMBERED_POSITION && dataSpec.length <= MediaPrefixes.MAX_REMEMBERED_BYTES) {
            remembered = prefixes.add(url, dataSpec.position, dataSpec.position + dataSpec.length - 1)
        }
        return openUpstream(dataSpec)
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        known.read(buffer, offset, length)?.let { return it }
        val count = upstream.read(buffer, offset, length)
        if (count > 0 && remembered?.append(buffer, offset, count) == false) remembered = null
        return count
    }

    private fun openUpstream(dataSpec: DataSpec): Long {
        val url = GoogleVideoHosts.avoidUnreachable(dataSpec.uri.toString())
        try {
            return upstream.open(rewrite(dataSpec, url))
        } catch (error: HttpDataSource.HttpDataSourceException) {
            val fallback = GoogleVideoHosts.fallbackUrl(url)
            if (fallback == null || !didNotAnswer(error)) throw error
            GoogleVideoHosts.markUnreachable(url)
            upstream.close()
            return upstream.open(rewrite(dataSpec, fallback))
        }
    }

    override fun getUri(): Uri? = known.uri ?: upstream.uri
    override fun getResponseHeaders(): Map<String, List<String>> = if (known.uri != null) emptyMap() else upstream.responseHeaders

    override fun close() {
        remembered?.end()
        remembered = null
        known.close()
        upstream.close()
    }

    private fun didNotAnswer(error: HttpDataSource.HttpDataSourceException): Boolean = when {
        Thread.currentThread().isInterrupted -> false
        error is HttpDataSource.InvalidResponseCodeException -> error.responseCode == 502
        error.cause is InterruptedIOException && error.cause !is SocketTimeoutException -> false
        else -> true
    }

    private fun rewrite(dataSpec: DataSpec, url: String): DataSpec {
        if (!GoogleVideoHosts.supportsRangeParameter(url)) return dataSpec.withUri(Uri.parse(url))
        val length = dataSpec.length.takeIf { it != C.LENGTH_UNSET.toLong() }
        // The answer starts at the requested byte, so no header may ask for a range of it again.
        return dataSpec.buildUpon()
            .setUri(GoogleVideoHosts.withRange(url, dataSpec.position, length))
            .setUriPositionOffset(dataSpec.uriPositionOffset + dataSpec.position)
            .setPosition(0)
            .setLength(C.LENGTH_UNSET.toLong())
            .build()
    }
}
