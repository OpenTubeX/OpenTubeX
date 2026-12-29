package org.opentubex.app.player.engine.source

import java.net.URI
import java.net.URLDecoder
import java.util.concurrent.ConcurrentHashMap

/**
 * A googlevideo node can stop responding, for example a cache of an internet
 * provider. Like YouTube's player, switch to the backup server named in the URL.
 * See src/renderer/helpers/player/googleVideoFallback.js.
 */
internal object GoogleVideoHosts {
    /** How long a node with a backup server has to answer. */
    const val RESPONSE_TIMEOUT_MS = 5_000L

    private val SERVER = Regex("sn-[\\da-z-]+")
    private val DIGITS = Regex("\\d+")

    /** Nodes that did not respond during this session. */
    private val unreachable = ConcurrentHashMap.newKeySet<String>()

    /** Skips the assigned node, for example a cache that is often slow but still responds. */
    @Volatile var alwaysUseBackup = false

    fun isGoogleVideo(url: String): Boolean = url.startsWith("https://") && host(url).let { it == "googlevideo.com" || it.endsWith(".googlevideo.com") }

    fun host(url: String): String = url.substringAfter("://", "").substringBefore('/').substringBefore('?').substringBefore(':').lowercase()

    /** The URL on the backup server, or null when it has none. */
    fun fallbackUrl(url: String): String? {
        val host = host(url)
        if (!host.endsWith(".googlevideo.com")) return null
        val server = parameter(url, "mn")?.split(',')?.getOrNull(1) ?: return null
        val number = parameter(url, "fvip") ?: return null
        if (!SERVER.matches(server) || !DIGITS.matches(number)) return null
        val backup = "rr$number---$server.googlevideo.com"
        if (backup == host) return null
        val start = url.indexOf("://") + 3
        return url.replaceRange(start, start + host.length, backup)
    }

    fun parameter(url: String, name: String): String? {
        val query = url.substringAfter('?', "").substringBefore('#')
        for (pair in query.split('&')) {
            if (pair.substringBefore('=') == name) return runCatching { URLDecoder.decode(pair.substringAfter('=', ""), "UTF-8") }.getOrNull()
        }
        // HLS segment URLs carry their parameters in the path.
        val path = url.substringAfter("://").substringBefore('?').split('/').drop(1)
        val index = path.indexOf(name)
        return if (index in 0 until path.lastIndex) path[index + 1].replace("%2C", ",", ignoreCase = true) else null
    }

    /** The URL on the backup server when its node did not respond before, or the user always wants it. */
    fun avoidUnreachable(url: String): String =
        if (!alwaysUseBackup && (unreachable.isEmpty() || host(url) !in unreachable)) url else fallbackUrl(url) ?: url

    fun markUnreachable(url: String): Boolean = fallbackUrl(url) != null && unreachable.add(host(url))

    /** Gives every node another chance, as they may respond to another IP address. */
    fun forgetUnreachable() = unreachable.clear()

    /**
     * Asks for bytes with the server's own query parameter instead of a header,
     * as YouTube's player does. [length] is null for everything up to the end.
     */
    fun withRange(url: String, position: Long, length: Long?): String {
        if (position == 0L && length == null) return url
        val separator = if ('?' in url) '&' else '?'
        return "$url${separator}range=$position-${if (length == null) "" else position + length - 1}"
    }

    /** Whether [withRange] works. Playlists and Invidious proxies do not know the parameter. */
    fun supportsRangeParameter(url: String): Boolean =
        isGoogleVideo(url) && runCatching { URI(url.substringBefore('?')).path }.getOrNull() == "/videoplayback"
}
