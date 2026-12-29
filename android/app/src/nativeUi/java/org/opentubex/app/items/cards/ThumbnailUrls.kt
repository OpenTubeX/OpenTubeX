package org.opentubex.app.items.cards

import java.util.Collections

private val LANDSCAPE = Regex("""(/vi(?:_webp)?/[^/?]+/)(?:maxres|sd|hq|mq)default(\.(?:jpg|webp)(?=[?#]|$))""")
private val LARGEST = Regex("""(/vi(?:_webp)?/[^/?]+/)maxresdefault(\.(?:jpg|webp)(?=[?#]|$))""")
private val SIZED = Regex("""(/vi(?:_webp)?/[^/?]+/)(maxresdefault|sddefault|hqdefault|oardefault)(\.(?:jpg|webp)(?=[?#]|$))""")
private val OTHER_HOST = Regex("""^https://yt4\.ggpht\.com(?=[/?#]|$)""")
private val SMALLER = mapOf("maxresdefault" to "sddefault", "sddefault" to "hqdefault", "hqdefault" to "mqdefault", "oardefault" to "oar2")

/** The largest slot in pixels for which YouTube's 320 × 180 version is sharp enough, as browsers pick it. */
private const val SMALL_SLOT = 640
private const val MAX_MISSING = 5000

/**
 * Which version of an image to load, as in src/renderer/helpers/videoThumbnail.js.
 * YouTube does not have every size of every thumbnail, and says so only when
 * it is asked for one.
 */
internal object ThumbnailUrls {
    /** Sizes that a video does not have, so that lists do not ask for them again. */
    private val missing: MutableMap<String, String> = Collections.synchronizedMap(object : LinkedHashMap<String, String>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, String>) = size > MAX_MISSING
    })

    /** @param width of the slot in pixels, null when it is not known */
    fun preferred(url: String, dataSaver: Boolean, width: Int?): String {
        val complete = url.trim().let { if (it.startsWith("//")) "https:$it" else it }
        // Blocklists of DNS servers often have this host, but not its twin with the same images.
        val reachable = OTHER_HOST.replace(complete, "https://yt3.ggpht.com")
        val sized = LANDSCAPE.replace(reachable, if (dataSaver) "$1mqdefault$2" else "$1maxresdefault$2")
        val fitting = if (width != null && width <= SMALL_SLOT) LARGEST.replace(sized, "$1mqdefault$2") else sized
        return generateSequence(fitting) { missing[it] }.last()
    }

    /** The next smaller version of a thumbnail, null when there is none. */
    fun smaller(url: String): String? {
        val match = SIZED.find(url) ?: return null
        val (start, name, end) = match.destructured
        return url.replaceRange(match.range, start + SMALLER.getValue(name) + end)
    }

    fun rememberMissing(url: String, smaller: String) {
        missing[url] = smaller
    }

    /** Whether the picture is the gray one that stands for a missing size. It is 4:3, and every real one of this size 16:9. */
    fun isPlaceholder(url: String, width: Int, height: Int): Boolean =
        if (LARGEST.containsMatchIn(url)) kotlin.math.abs(width * 3 - height * 4) <= 4 else SIZED.containsMatchIn(url) && width == 120 && height == 90
}
