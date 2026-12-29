package org.opentubex.app.player.engine.source

import android.os.SystemClock

/**
 * Finds the ads that Twitch puts into the playlists of its live streams, see
 * src/twitchLiveAds.js. The core can get a playlist without them.
 */
internal class TwitchAds(private val now: () -> Long = SystemClock::elapsedRealtime, private val onAd: () -> Unit) {
    private var firstSeenAtMs: Long? = null

    /**
     * Leaves out the ads for as long as another playlist can take to replace
     * this one. After that they play, as the stream would stand still otherwise.
     */
    @Synchronized
    fun hide(playlist: String): String {
        if (!hasAd(playlist)) return playlist
        val seenAt = firstSeenAtMs
        val elapsed = if (seenAt == null) Long.MAX_VALUE else now() - seenAt
        if (elapsed >= RETRY_AFTER_MS) {
            firstSeenAtMs = now()
            onAd()
            return stripTrailingAds(playlist)
        }
        return if (elapsed < HIDDEN_FOR_MS) stripTrailingAds(playlist) else playlist
    }

    companion object {
        private const val HIDDEN_FOR_MS = 10_000L
        private const val RETRY_AFTER_MS = 60_000L
        private val AD_MARKER = Regex("CLASS=\"twitch-(?:stitched-)?ad\"|\\bstitched-ad-|X-TV-TWITCH-AD|#EXT-X-(?:CUE-OUT|SCTE35-OUT)\\b")

        /** Twitch titles the segments of the stream `live`, and its ads by their advertiser. */
        private fun isAdSegment(line: String): Boolean =
            line.startsWith("#EXTINF:") && ',' in line && line.substringAfter(',').trim().let { it.isNotEmpty() && it != "live" }

        fun hasAd(playlist: String): Boolean = AD_MARKER.containsMatchIn(playlist) || playlist.split('\n').any(::isAdSegment)

        /**
         * Removes the ads that follow the last segment of the stream, which is how
         * an ad break begins. A playlist without segments of the stream stays as it
         * is, as the player cannot start on an empty one.
         */
        fun stripTrailingAds(playlist: String): String {
            val lines = playlist.split('\n')
            var lastLiveSegment = -1
            var isAd = false
            for ((index, line) in lines.withIndex()) {
                val text = line.trim()
                if (text.startsWith("#EXTINF:")) isAd = isAdSegment(text)
                else if (text.isNotEmpty() && !text.startsWith("#")) {
                    if (!isAd) lastLiveSegment = index
                    isAd = false
                }
            }
            return if (lastLiveSegment < 0) playlist else lines.take(lastLiveSegment + 1).joinToString("\n") + "\n"
        }
    }
}

/**
 * Twitch streams can only be rewound by some seconds, but the recording of a
 * broadcast starts with it. Going back further than the stream allows plays the
 * recording, and going past its end returns to the stream.
 */
internal class TwitchRewind(private val live: PlaybackSource) {
    private val recording = live.twitchLiveRecording
    private var playsRecording = false

    /** Another source, and where to start in it in seconds. Null starts at the live edge. */
    class Switch(val source: PlaybackSource, val startSeconds: Double?)

    /** How many seconds before the start of the current window the broadcast began. */
    fun earlierSeconds(windowStartUnixMs: Long?): Double =
        if (playsRecording || recording == null || windowStartUnixMs == null) 0.0 else ((windowStartUnixMs - recording.startedAt) / 1000.0).coerceAtLeast(0.0)

    /** What to play for a seek, null when the current source has the position. */
    fun switchFor(seconds: Double, durationSeconds: Double, windowStartUnixMs: Long?): Switch? {
        val recording = recording ?: return null
        if (playsRecording) {
            if (seconds <= durationSeconds + TOLERANCE_SECONDS) return null
            playsRecording = false
            return Switch(live, null)
        }
        if (seconds >= -TOLERANCE_SECONDS || windowStartUnixMs == null) return null
        playsRecording = true
        val start = (windowStartUnixMs - recording.startedAt) / 1000.0 + seconds
        return Switch(live.copy(manifestSrc = recording.manifestSrc, twitchLiveLogin = null), start.coerceAtLeast(0.0))
    }

    /** Leaves the recording. Null while the stream plays. */
    fun switchToLive(): Switch? = if (!playsRecording) null else Switch(live, null).also { playsRecording = false }

    private companion object {
        const val TOLERANCE_SECONDS = 0.5
    }
}
