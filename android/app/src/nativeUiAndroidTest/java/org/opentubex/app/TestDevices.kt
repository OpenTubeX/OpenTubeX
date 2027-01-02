package org.opentubex.app

import android.content.Context
import android.net.nsd.NsdManager
import androidx.test.platform.app.InstrumentationRegistry
import java.io.Closeable
import java.io.DataInputStream
import java.io.IOException
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import org.json.JSONObject

/** Runs until the socket that it works with closes. */
private fun quietly(work: () -> Unit) = try { work() } catch (closed: IOException) { /* The other side or the test ended it. */ }

private fun download(url: String): ByteArray? {
    val connection = URL(url).openConnection(Proxy.NO_PROXY) as HttpURLConnection
    try {
        connection.connectTimeout = 5_000
        connection.readTimeout = 30_000
        return if (connection.responseCode == 200) connection.inputStream.use { it.readBytes() } else null
    } finally {
        connection.disconnect()
    }
}

/** A DLNA device on the network of this one. It loads the videos that it plays. */
internal class TestTelevision(name: String) : Closeable {
    /** What the app told it to do, in order. */
    val actions = CopyOnWriteArrayList<String>()
    /** Every video that arrived in full. */
    val received = CopyOnWriteArrayList<ByteArray>()
    /** Credentials that it was sent, which must never happen. */
    val passwords = CopyOnWriteArrayList<String>()
    @Volatile private var media = ""

    private val address = DeviceTestHelper.wifiAddress()
    /** Not bound to [address]: Android ends such a socket when an emulator loses Wi-Fi for a moment. */
    private val server = ServerSocket(0)
    private val discovery = MulticastSocket(SSDP_PORT).apply { joinGroup(InetSocketAddress(SSDP_ADDRESS, SSDP_PORT), NetworkInterface.getByInetAddress(address)) }
    private val replies = DatagramSocket(0, address)
    private val threads = Executors.newCachedThreadPool()
    private val description = """
        <root><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><friendlyName>$name</friendlyName><serviceList><service>
        <serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/control</controlURL>
        </service></serviceList></device></root>
    """.trimIndent()

    init {
        threads.execute { quietly { while (true) answerDiscovery() } }
        threads.execute { quietly { while (true) server.accept().let { socket -> threads.execute { socket.use { quietly { answer(it) } } } } } }
    }

    /** Asks for the video again, as after a seek. */
    fun load() = threads.execute { quietly { download(media)?.let(received::add) } }

    fun canLoad(): Boolean = threads.submit<Boolean> {
        try {
            Socket().use { it.connect(InetSocketAddress(address, URL(media).port), 1_000) }
            true
        } catch (closed: IOException) {
            false
        }
    }.get()

    private fun answerDiscovery() {
        val packet = DatagramPacket(ByteArray(8192), 8192)
        discovery.receive(packet)
        if ("M-SEARCH" !in String(packet.data, 0, packet.length)) return
        val reply = "HTTP/1.1 200 OK\r\nLOCATION: http://${address.hostAddress}:${server.localPort}/device.xml\r\n\r\n".encodeToByteArray()
        replies.send(DatagramPacket(reply, reply.size, packet.address, packet.port))
    }

    private fun answer(socket: Socket) {
        val input = DataInputStream(socket.getInputStream())
        val headers = AndroidProxyRelay.readHeaders(input).trim().lines().drop(1).associate { it.substringBefore(':').lowercase() to it.substringAfter(':').trim() }
        headers["authorization"]?.let(passwords::add)
        val body = ByteArray(headers["content-length"]?.toInt() ?: 0).also(input::readFully).decodeToString()
        val action = headers["soapaction"]?.substringAfter('#')?.trim('"')
        val answer = when (action) {
            null -> description
            "GetPositionInfo" -> "<GetPositionInfoResponse><RelTime>00:00:08</RelTime></GetPositionInfoResponse>"
            else -> {
                if (action == "SetAVTransportURI") media = body.substringAfter("<CurrentURI>").substringBefore("</CurrentURI>").replace("&amp;", "&")
                actions += action
                if (action == "Play") load()
                "<ok/>"
            }
        }.encodeToByteArray()
        socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Type: text/xml\r\nContent-Length: ${answer.size}\r\nConnection: close\r\n\r\n".encodeToByteArray() + answer)
    }

    override fun close() {
        discovery.close()
        replies.close()
        server.close()
        threads.shutdownNow()
    }

    private companion object {
        const val SSDP_ADDRESS = "239.255.255.250"
        const val SSDP_PORT = 1900
    }
}

/**
 * An FCast receiver on the network of this device, which does what the remote control says. It does not load the video,
 * as the relay for receivers never goes through a proxy such as [TestServer]. ChromecastTest covers that relay.
 */
internal class TestReceiver(name: String) : Closeable {
    @Volatile var title: String? = null
        private set
    @Volatile var position = 0.0
        private set
    @Volatile var isPaused = false
        private set
    @Volatile var isStopped = false
        private set

    private val server = ServerSocket(0)
    private val threads = Executors.newCachedThreadPool()
    private val nsd = InstrumentationRegistry.getInstrumentation().targetContext.getSystemService(Context.NSD_SERVICE) as NsdManager
    private val registration = ChromecastTest.registerService(nsd, name, "_fcast._tcp.", server.localPort, mapOf("v" to "3"))

    init {
        threads.execute { quietly { while (true) server.accept().let { socket -> threads.execute { socket.use { quietly { serve(it) } } } } } }
    }

    private fun serve(socket: Socket) {
        val input = DataInputStream(socket.getInputStream())
        fun send(opcode: Int, body: JSONObject?) {
            val data = body?.toString()?.encodeToByteArray() ?: ByteArray(0)
            socket.getOutputStream().write(ByteBuffer.allocate(data.size + 5).order(ByteOrder.LITTLE_ENDIAN).putInt(data.size + 1).put(opcode.toByte()).put(data).array())
        }
        fun report() = send(PLAYBACK_UPDATE, JSONObject(mapOf("state" to if (isPaused) 2 else 1, "time" to position, "duration" to 30, "speed" to 1)))
        send(VERSION, JSONObject(mapOf("version" to 3)))
        while (true) {
            val size = Integer.reverseBytes(input.readInt()) - 1
            val opcode = input.readByte().toInt()
            val body = ByteArray(size).also(input::readFully).decodeToString().ifEmpty { "{}" }.let(::JSONObject)
            when (opcode) {
                PLAY -> {
                    title = body.optJSONObject("metadata")?.optString("title")
                    position = body.getDouble("time")
                }
                PAUSE, RESUME -> isPaused = opcode == PAUSE
                SEEK -> position = body.getDouble("time")
                STOP -> isStopped = true
                PING -> send(PONG, null)
            }
            if (opcode in listOf(PLAY, PAUSE, RESUME, SEEK)) report()
        }
    }

    override fun close() {
        nsd.unregisterService(registration)
        server.close()
        threads.shutdownNow()
    }

    /** As in src/fcastSession.js. */
    private companion object {
        const val PLAY = 1
        const val PAUSE = 2
        const val RESUME = 3
        const val STOP = 4
        const val SEEK = 5
        const val PLAYBACK_UPDATE = 6
        const val VERSION = 11
        const val PING = 12
        const val PONG = 13
    }
}
