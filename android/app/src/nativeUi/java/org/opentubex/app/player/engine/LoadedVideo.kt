package org.opentubex.app.player.engine

import org.opentubex.app.player.engine.source.LegacyFormat
import org.opentubex.app.player.engine.source.PlaybackSource
import org.opentubex.app.player.engine.source.TwitchRewind
import org.opentubex.app.player.engine.tracks.TrackPolicy

/** The video in the player, with what the viewer chose for it. */
internal class LoadedVideo(val request: PlaybackRequest, val policy: TrackPolicy) {
    val key get() = request.key
    val videoId get() = request.videoId
    val seekHistoryKey get() = request.seekHistoryKey

    var info = request.info
    var source = request.source
        private set
    var mintPoToken = request.mintPoToken
    var rewind = TwitchRewind(request.source)
        private set
    var format = request.format
    /** The file that plays, for a source without adaptive streams. */
    var legacyFormat: LegacyFormat? = null
    var textTrackId: String? = null

    /** `auto` or a resolution, as it is saved for the channel. */
    var quality = request.quality
    /** Whether the viewer picked the quality on this network, whose limit then does not apply. */
    var ignoresNetworkLimit = false

    /** How often another codec took over since the video last played. */
    var decoderRetries = 0

    /** Plays other streams. A switch only goes between a stream and its recording. */
    fun use(next: PlaybackSource, isSwitch: Boolean = false) {
        source = next
        if (!isSwitch) rewind = TwitchRewind(next)
    }

    val isLocal get() = source.legacyFormats.any(LegacyFormat::localFile)
}
