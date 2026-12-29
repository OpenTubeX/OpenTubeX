package org.opentubex.app

import androidx.test.platform.app.InstrumentationRegistry
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors

/**
 * Serves what the app loads without its core: downloads, pictures, and streams. It stands in for the proxy of the user, so
 * it answers for every http address, whatever its host. Such as `http://media.test/video.webm`, as other addresses fail.
 */
internal class TestServer(network: TestNetwork) : AutoCloseable {
    class Request(val method: String, val url: String, private val headers: Map<String, String>) {
        fun header(name: String) = headers[name.lowercase()]
    }

    private class File(val bytes: ByteArray, val contentType: String, val authorization: String?, val movedTo: String? = null)

    /** Everything that it was asked for, also what it does not have. */
    val requests = CopyOnWriteArrayList<Request>()
    private val files = ConcurrentHashMap<String, File>()
    private val listener = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val threads = Executors.newCachedThreadPool()
    @Volatile private var held = CountDownLatch(0)
    @Volatile private var sentWhileHeld = 0

    init {
        network.useProxy(listener.localPort)
        threads.execute {
            try {
                while (true) listener.accept().let { socket -> threads.execute { socket.use(::answer) } }
            } catch (closed: IOException) {
                // The test is over.
            }
        }
    }

    /** @param authorization the only value of the header that gets the file */
    fun add(url: String, bytes: ByteArray, contentType: String, authorization: String? = null) {
        files[url] = File(bytes, contentType, authorization)
    }

    /** Sends whoever asks for [url] on to another address, which it also has to have. */
    fun redirect(url: String, to: String, authorization: String? = null) {
        files[url] = File(ByteArray(0), "", authorization, to)
    }

    /** Sends only the first [bytes] of each file until [release], so that a transfer lasts as long as the test needs. */
    fun hold(bytes: Int) {
        sentWhileHeld = bytes
        held = CountDownLatch(1)
    }

    fun release() = held.countDown()

    override fun close() {
        release()
        listener.close()
        threads.shutdownNow()
    }

    private fun answer(socket: Socket) {
        try {
            val lines = AndroidProxyRelay.readHeaders(socket.getInputStream()).trim().lines()
            val (method, url) = lines.first().split(" ")
            val request = Request(method, url, lines.drop(1).associate { it.substringBefore(':').lowercase() to it.substringAfter(':').trim() })
            requests += request
            val file = files[url]
            val output = socket.getOutputStream()
            fun head(status: String, length: Int, vararg headers: String) =
                output.write((listOf("HTTP/1.1 $status", "Content-Length: $length", "Connection: close") + headers).joinToString("\r\n", postfix = "\r\n\r\n").encodeToByteArray())
            if (file == null) return head("404 Not Found", 0)
            if (file.authorization != null && request.header("authorization") != file.authorization) return head("401 Unauthorized", 0, "WWW-Authenticate: Basic realm=\"Test\"")
            if (file.movedTo != null) return head("302 Found", 0, "Location: ${file.movedTo}")
            val range = request.header("range")?.removePrefix("bytes=")?.split("-")
            val start = range?.get(0)?.toInt() ?: 0
            val end = range?.get(1)?.toIntOrNull()?.coerceAtMost(file.bytes.lastIndex) ?: file.bytes.lastIndex
            val headers = arrayOf("Content-Type: ${file.contentType}", "Accept-Ranges: bytes")
            if (range == null) head("200 OK", file.bytes.size, *headers)
            else head("206 Partial Content", end + 1 - start, *headers, "Content-Range: bytes $start-$end/${file.bytes.size}")
            if (method == "HEAD") return
            val gate = held
            val first = if (gate.count > 0) (sentWhileHeld - start).coerceIn(0, end + 1 - start) else 0
            output.write(file.bytes, start, first)
            output.flush()
            gate.await()
            output.write(file.bytes, start + first, end + 1 - start - first)
        } catch (gone: IOException) {
            // The app ended the transfer.
        }
    }

    companion object {
        /** A file of e2e/fixtures/media. */
        fun media(name: String): ByteArray = InstrumentationRegistry.getInstrumentation().context.assets.open(name).use { it.readBytes() }
    }
}
