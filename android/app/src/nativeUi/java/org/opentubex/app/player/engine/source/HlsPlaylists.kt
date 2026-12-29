package org.opentubex.app.player.engine.source

import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.hls.playlist.DefaultHlsPlaylistParserFactory
import androidx.media3.exoplayer.hls.playlist.HlsMediaPlaylist
import androidx.media3.exoplayer.hls.playlist.HlsMultivariantPlaylist
import androidx.media3.exoplayer.hls.playlist.HlsPlaylist
import androidx.media3.exoplayer.hls.playlist.HlsPlaylistParserFactory
import androidx.media3.exoplayer.upstream.ParsingLoadable
import java.io.InputStream
import java.net.URLDecoder
import java.net.URLEncoder

/** Corrections to HLS playlists, see usePlayerRequests.js and the helpers it uses. */
internal object HlsPlaylists {
    private val ATTRIBUTE = Regex("(?:^|,)([\\w-]+)=(\"[^\"]*\"|[^,]*)")
    private val MEDIA_URL = Regex("^https?://.+$", RegexOption.MULTILINE)
    private const val MEDIA_TAG = "#EXT-X-MEDIA:"

    /** The attributes of a tag, with quoted values still quoted, as those can contain commas. */
    fun attributes(line: String): LinkedHashMap<String, String> =
        ATTRIBUTE.findAll(line.substring(MEDIA_TAG.length).trimEnd()).associateTo(LinkedHashMap()) { it.groupValues[1] to it.groupValues[2] }

    /**
     * YouTube can mark every audio rendition as not being the default one. Their
     * content IDs still tell the original track by the suffix .4.
     */
    fun preferOriginalAudio(playlist: String): String {
        val lines = playlist.split('\n').toMutableList()
        class AudioTag(val index: Int, val attributes: LinkedHashMap<String, String>, val group: String, val isOriginal: Boolean)
        val tags = lines.mapIndexedNotNull { index, line ->
            if (!line.startsWith(MEDIA_TAG)) return@mapIndexedNotNull null
            val attributes = attributes(line)
            val group = attributes["GROUP-ID"]
            if (attributes["TYPE"] != "AUDIO" || group == null) return@mapIndexedNotNull null
            AudioTag(index, attributes, group, attributes["YT-EXT-AUDIO-CONTENT-ID"]?.endsWith(".4\"") == true)
        }
        val withOriginal = tags.filter { it.isOriginal }.mapTo(HashSet()) { it.group }
        for (tag in tags) {
            if (tag.group !in withOriginal) continue
            tag.attributes["DEFAULT"] = if (tag.isOriginal) "YES" else "NO"
            if (tag.isOriginal) tag.attributes["AUTOSELECT"] = "YES"
            lines[tag.index] = MEDIA_TAG + tag.attributes.entries.joinToString(",") { (name, value) -> "$name=$value" }
        }
        return lines.joinToString("\n")
    }

    /**
     * Invidious replaces the path parameters of proxied segments with query
     * parameters. Some instances need the host of the segment as a parameter.
     */
    fun restoreProxiedPath(url: String): String {
        val path = StringBuilder(url.substringBefore('?').substringBefore('#'))
        var file: String? = null
        for (pair in url.substringAfter('?', "").substringBefore('#').split('&')) {
            if (pair.isEmpty()) continue
            val name = decode(pair.substringBefore('='))
            val value = decode(pair.substringAfter('=', ""))
            if (name == "file") {
                file = value
                continue
            }
            if (name == "hls_chunk_host") path.append("/host/").append(encode(value.replaceFirst(".c.youtube.com", ".googlevideo.com")))
            path.append('/').append(name).append('/').append(encode(value))
        }
        return if (file == null) path.toString() else path.append("/file/").append(encode(file)).toString()
    }

    fun restoreProxiedPaths(playlist: String): String = MEDIA_URL.replace(playlist) { restoreProxiedPath(it.value) }

    /** Twitch mutes parts of recordings, and only subscribers can load the others. */
    fun useMutedSegments(playlist: String): String = playlist.replace("-unmuted", "-muted")

    fun fix(playlist: String, url: String, usesMutedSegments: Boolean): String {
        if (MULTIVARIANT.containsMatchIn(playlist)) return preferOriginalAudio(playlist)
        var fixed = playlist
        if (hasQueryParameter(url, "local")) fixed = restoreProxiedPaths(fixed)
        if (usesMutedSegments) fixed = useMutedSegments(fixed)
        return fixed
    }

    private val MULTIVARIANT = Regex("^#EXT-X-STREAM-INF:", RegexOption.MULTILINE)

    private fun hasQueryParameter(url: String, name: String) = url.substringAfter('?', "").split('&').any { it.substringBefore('=') == name }
    private fun decode(text: String) = runCatching { URLDecoder.decode(text, "UTF-8") }.getOrDefault(text)

    /** Like encodeURIComponent, which keeps some characters that Java's encoder replaces. */
    private fun encode(text: String) = URLEncoder.encode(text, "UTF-8").replace("+", "%20").replace("%21", "!")
        .replace("%27", "'").replace("%28", "(").replace("%29", ")").replace("%7E", "~")
}

/** Reads playlists after [HlsPlaylists] corrected them and [hidesAds] left out ads. */
@OptIn(UnstableApi::class)
internal class HlsPlaylistFixes(
    private val usesMutedSegments: Boolean,
    private val hidesAds: ((playlist: String) -> String)?,
    private val onMediaPlaylist: ((HlsMediaPlaylist) -> Unit)? = null,
) : HlsPlaylistParserFactory {
    private val defaults = DefaultHlsPlaylistParserFactory()

    override fun createPlaylistParser(): ParsingLoadable.Parser<HlsPlaylist> = Fixing(defaults.createPlaylistParser())

    override fun createPlaylistParser(
        multivariantPlaylist: HlsMultivariantPlaylist,
        previousMediaPlaylist: HlsMediaPlaylist?,
    ): ParsingLoadable.Parser<HlsPlaylist> = Fixing(defaults.createPlaylistParser(multivariantPlaylist, previousMediaPlaylist))

    private inner class Fixing(private val parser: ParsingLoadable.Parser<HlsPlaylist>) : ParsingLoadable.Parser<HlsPlaylist> {
        override fun parse(uri: Uri, inputStream: InputStream): HlsPlaylist {
            val url = uri.toString()
            val playlist = HlsPlaylists.fix(inputStream.readBytes().decodeToString(), url, usesMutedSegments)
            return parser.parse(uri, (hidesAds?.invoke(playlist) ?: playlist).byteInputStream()).also { if (it is HlsMediaPlaylist) onMediaPlaylist?.invoke(it) }
        }
    }
}
