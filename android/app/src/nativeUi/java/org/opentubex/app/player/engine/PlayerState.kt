package org.opentubex.app.player.engine

import org.opentubex.app.player.engine.control.AbRange
import org.opentubex.app.player.engine.control.Chapter
import org.opentubex.app.player.engine.control.SeekHistory
import org.opentubex.app.player.engine.control.SleepTimerState
import org.opentubex.app.player.engine.source.LegacyFormat
import org.opentubex.app.player.engine.source.PlaybackFormat
import org.opentubex.app.player.engine.source.PlaybackSource
import org.opentubex.app.player.engine.tracks.AudioChoice
import org.opentubex.app.player.engine.tracks.AudioStream
import org.opentubex.app.player.engine.tracks.PickedAudio
import org.opentubex.app.player.engine.tracks.TextStream
import org.opentubex.app.player.engine.tracks.VideoStream

/** What the system's media controls show, and which of them the page offers. */
data class MediaInfo(
    val title: String = "",
    val artist: String = "",
    val artworkUrl: String? = null,
    val chapters: List<Chapter> = emptyList(),
    val hasPrevious: Boolean = false,
    val hasNext: Boolean = false,
)

/** One video to play. */
class PlaybackRequest(
    /** Tells videos apart, also when the same one plays in two tabs. A video that loads ahead keeps its key. */
    val key: String,
    /** The ID of the video, or the address of external media. */
    val videoId: String,
    val source: PlaybackSource,
    val info: MediaInfo = MediaInfo(),
    val format: PlaybackFormat = PlaybackFormat.DASH,
    /** Where to start, in seconds. Null starts live streams at their edge and videos at the beginning. */
    val startSeconds: Double? = null,
    val playWhenReady: Boolean = true,
    val speed: Float = 1f,
    /** `auto` or a resolution such as `1080`: the channel's quality or the default one. */
    val quality: String = "1080",
    val audio: AudioChoice = AudioChoice(),
    /** The volume saved for the channel. */
    val volume: Float? = null,
    /** Mints another PO token for a SABR session that YouTube distrusts, see `playback.sabrToken`. */
    val mintPoToken: PoTokenMinter? = null,
    /** Whose seek history it has: that of the video, or in an incognito tab one of its own. */
    val seekHistoryKey: String = videoId,
)

typealias PoTokenMinter = suspend () -> String?

/** Everything the interface shows about the player, except for the position, which changes with every frame. */
data class PlayerState(
    val key: String? = null,
    val videoId: String? = null,
    val info: MediaInfo = MediaInfo(),
    val source: PlaybackSource? = null,
    val format: PlaybackFormat = PlaybackFormat.DASH,
    val phase: Phase = Phase.IDLE,
    /** Whether the viewer wants it to play, also while it loads. */
    val isPlaybackIntended: Boolean = false,
    /** Whether it plays right now. */
    val isPlaying: Boolean = false,
    /** Null until the video has loaded. For live streams the length of what can be played. */
    val durationSeconds: Double? = null,
    val isLive: Boolean = false,
    val isSeekable: Boolean = false,
    /** How many seconds before position 0 a live stream can be rewound to its recording. Such positions are negative. */
    val earlierSeconds: Double = 0.0,
    val video: VideoSize? = null,
    /** False while the thumbnail has to stand in for the video. */
    val hasFirstFrame: Boolean = false,
    val quality: Quality = Quality(),
    /** One entry for each track the viewer can tell apart. */
    val audioTracks: List<AudioStream> = emptyList(),
    val audioTrack: AudioStream? = null,
    /** Captions that are part of the stream. The core lists the others. */
    val textTracks: List<TextStream> = emptyList(),
    val textTrackId: String? = null,
    val speed: Float = 1f,
    val sound: Sound = Sound(),
    val isLooping: Boolean = false,
    val abRange: AbRange = AbRange(),
    val sleepTimer: SleepTimerState = SleepTimerState(),
    val seekHistory: SeekHistory = SeekHistory(),
    val wait: Wait? = null,
    val error: PlayerError? = null,
    /** Playback stands still because there is no connection. It goes on by itself. */
    val isWaitingForConnection: Boolean = false,
    /** The video plays in the lowest quality or not at all, as nobody sees it. */
    val isVideoUnseen: Boolean = false,
) {
    enum class Phase { IDLE, LOADING, BUFFERING, READY, ENDED, FAILED }

    /** The size of the picture, with its pixels counted as squares. */
    data class VideoSize(val width: Int, val height: Int) {
        val aspectRatio get() = width.toFloat() / height
    }

    data class Quality(
        /** Whether the quality adapts to the connection. */
        val isAuto: Boolean = false,
        /** SABR and legacy streams have no automatic quality. */
        val supportsAuto: Boolean = false,
        /** What plays right now. */
        val current: VideoStream? = null,
        /** Every stream the device can play, in all codecs. */
        val options: List<VideoStream> = emptyList(),
        val legacyFormat: LegacyFormat? = null,
        val legacyOptions: List<LegacyFormat> = emptyList(),
        /** The limit of the current network, null without one or after the viewer picked a quality. */
        val networkLimit: Int? = null,
    )

    data class Sound(
        /** The viewer's volume from 0 to 1, without what normalization and others take away. */
        val volume: Float = 1f,
        val isMuted: Boolean = false,
        val boost: Float = 1f,
        val isMono: Boolean = false,
        val skipsSilence: Boolean = false,
    )

    /** The server asks for some patience before the video goes on. */
    data class Wait(val reason: Reason, val durationMs: Long, /** On the clock of `SystemClock.elapsedRealtime`. */ val endsAtMs: Long) {
        enum class Reason {
            /** YouTube waits for the ad that it would have shown. */
            AD,
            SABR_BACKOFF,
        }
    }

    val isBuffering get() = phase == Phase.LOADING || phase == Phase.BUFFERING
}

/** Something that happened once, for the page and the core. */
sealed interface PlayerEvent {
    val key: String

    /** The video has loaded, and its duration and tracks are known. */
    data class Loaded(override val key: String, val durationSeconds: Double?, /** `sound` or `picture` when the device has no decoder for it. */ val undecodedTrack: String?) : PlayerEvent
    /** The video ended by itself. After the sleep timer, nothing else may start. */
    data class Ended(override val key: String, val bySleepTimer: Boolean) : PlayerEvent
    /** The video or its A-B range started again. */
    data class Repeated(override val key: String) : PlayerEvent
    data class SleepTimerExpired(override val key: String) : PlayerEvent
    /** The viewer went to another position, unlike a skipped segment or a restored position. */
    data class ViewerSeek(override val key: String, val seconds: Double) : PlayerEvent
    /** The viewer picked a quality, which can be saved for the channel. */
    data class QualityPicked(override val key: String, /** `auto` or a resolution. */ val quality: String) : PlayerEvent
    data class SpeedPicked(override val key: String, val speed: Float) : PlayerEvent
    data class AudioPicked(override val key: String, val audio: PickedAudio) : PlayerEvent
    data class VolumePicked(override val key: String, val volume: Float) : PlayerEvent
    /** Playback cannot go on with this source. The core decides what to do, see `playback.error`. */
    data class Failed(override val key: String, val error: PlayerError) : PlayerEvent
    /** The SABR session needs a new player response. [token] goes with its request. */
    data class SabrReloadRequired(override val key: String, val token: String?, val mediaWithheld: Boolean) : PlayerEvent
    /** YouTube distrusts the session. The next videos should not use the direct player request. */
    data class SabrAttestationPending(override val key: String) : PlayerEvent
    /** YouTube will withhold the media soon, so other streams should take over while the video still plays. */
    data class SabrAttestationFailed(override val key: String) : PlayerEvent
    /** Twitch shows an ad in the stream. A playlist without it can go to [PlayerController.replaceSource]. */
    data class TwitchAdStarted(override val key: String) : PlayerEvent
    /** A button of the media controls, a headset or the Picture-in-Picture window. */
    data class SkipRequested(override val key: String, val toNext: Boolean) : PlayerEvent
    data class MarkerRequested(override val key: String) : PlayerEvent
}

/** Everything that has to survive when another source, or another tab, takes over the player. */
data class SavedPlayback(
    val key: String,
    val positionSeconds: Double,
    val isPaused: Boolean,
    val speed: Float,
    val quality: String,
    val audio: AudioChoice,
    val abRange: AbRange,
    val isLooping: Boolean,
    val textTrackId: String?,
)
