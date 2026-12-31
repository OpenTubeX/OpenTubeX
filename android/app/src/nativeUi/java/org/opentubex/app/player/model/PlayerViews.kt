package org.opentubex.app.player.model

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
import org.opentubex.app.player.engine.control.Chapter
import org.opentubex.app.shell.LOCAL_FILE_PREFIX

// What the core tells about an open watch page, see src/nativeCore/watch/views.

/** A video of a list, as `toListVideo` formats it. */
@Immutable
@Serializable
data class ListVideo(
    val videoId: String = "",
    val title: String = "",
    val author: String = "",
    val thumbnail: String? = null,
    val durationText: String? = null,
    /** Shows instead while the video is pointed at, see `Badge.regular`. */
    val regularDurationText: String? = null,
    val isLive: Boolean = false,
    val route: String = "",
    val queueItemId: String? = null,
    val playlistItemId: String? = null,
)

/** The slice `watch.player`. */
@Immutable
@Serializable
data class PlayerPage(
    val videoId: String = "",
    /** The address of media from another site, whose [videoId] only names it in the history. */
    val externalUrl: String = "",
    val title: String = "",
    /** The artist of a music track, without the channel's " - Topic". */
    val artist: String? = null,
    val channelId: String = "",
    val channelName: String = "",
    val channelThumbnail: String? = null,
    val thumbnail: String? = null,
    val duration: Double = 0.0,
    /** Known before the video has loaded, or null. */
    val aspectRatio: Double? = null,
    val isMusic: Boolean = false,
    val musicMediaType: String? = null,
    val musicMode: Boolean = false,
    val shortsPlayer: Boolean = false,
    /** Whether the Short starts over by itself, until the viewer turns that off. */
    val loops: Boolean = false,
    /** How long the notice about a paid promotion shows, null without one. */
    val paidPromotionMs: Long? = null,
    val endScreen: List<ListVideo> = emptyList(),
    val canSkipNext: Boolean = false,
    val canSkipPrevious: Boolean = false,
    val autoplay: Autoplay = Autoplay(),
    val countdown: Countdown? = null,
    val upNext: ListVideo? = null,
    /** Audio tracks that the streams lack. The page changes those when the viewer picks one. */
    val webAudioTracks: List<WebAudioTrack> = emptyList(),
    /** The label of the one that is picked while its streams load. */
    val pendingWebAudioLabel: String? = null,
    val waitingForConnection: Boolean = false,
    /** Why the streams were replaced, until the viewer has read it. */
    val recoveryNotice: String? = null,
    val downloaded: Boolean = false,
    val offline: Boolean = false,
) {
    @Serializable
    data class Autoplay(val possible: Boolean = false, val enabled: Boolean = false)

    @Serializable
    data class WebAudioTrack(val label: String, val language: String? = null)

    /** [endsAt] is in Unix milliseconds. */
    @Serializable
    data class Countdown(val endsAt: Long, val video: ListVideo)

    val isExternal get() = externalUrl.isNotEmpty()
    val isLocalFile get() = externalUrl.startsWith(LOCAL_FILE_PREFIX)

    /** A track of YouTube Music whose video is only its cover. */
    val isMusicTrack get() = musicMediaType == "audioTrack"
}

@Immutable
@Serializable
data class CaptionTrack(
    val id: String = "",
    val url: String,
    val label: String = "",
    val language: String = "",
    val mimeType: String = "",
    val isDubbed: Boolean = false,
    val isAutotranslated: Boolean = false,
    val translationName: String? = null,
    /** Whether it is in the media file itself, where the player finds it too. */
    val isEmbedded: Boolean = false,
)

/** A part of the video by how often viewers play it again. */
@Immutable
@Serializable
data class PopularityMarker(val startSeconds: Double, val endSeconds: Double, val intensity: Double)

/** A card that the creator placed on the end of the video. Its place is in fractions of the picture. */
@Immutable
@Serializable
data class Annotation(
    val id: String,
    /** `VIDEO`, `PLAYLIST` or `CHANNEL`. */
    val type: String,
    val title: String = "",
    val thumbnail: String,
    val channelId: String? = null,
    val description: String = "",
    val badge: String = "",
    val route: String,
    val left: Float,
    val top: Float,
    val width: Float,
    val aspectRatio: Float,
    val startTime: Double,
    val endTime: Double,
)

/** The slice `watch.media`. */
@Immutable
@Serializable
data class MediaExtras(
    val videoId: String = "",
    val captions: List<CaptionTrack> = emptyList(),
    val captionTranslations: List<CaptionTrack> = emptyList(),
    val captionIndex: Int? = null,
    val preferredCaptionIndex: Int? = null,
    /** WebVTT whose cues name parts of images, as an address or `data:` URI. */
    val storyboard: String? = null,
    val popularity: List<PopularityMarker> = emptyList(),
    val annotations: List<Annotation> = emptyList(),
)

/** The parts of the slice `watch.video` that the player shows. */
@Immutable
@Serializable
data class VideoDetails(
    val videoId: String = "",
    val isLive: Boolean = false,
    val isUpcoming: Boolean = false,
    val isShort: Boolean = false,
    val chapters: Chapters = Chapters(),
    val linkedVideo: LinkedVideo? = null,
) {
    @Serializable
    data class Chapters(val title: String = "", val note: String? = null, val items: List<Item> = emptyList())

    @Serializable
    data class Item(
        val title: String,
        val startSeconds: Double,
        val endSeconds: Double? = null,
        val timestamp: String = "",
        val thumbnail: String? = null,
    )

    @Serializable
    data class LinkedVideo(val videoId: String, val title: String = "")

    val chapterMarks: List<Chapter>
        get() = chapters.items.mapIndexed { index, item ->
            Chapter(item.title, item.startSeconds, item.endSeconds ?: chapters.items.getOrNull(index + 1)?.startSeconds ?: Double.MAX_VALUE)
        }
}

/** The Short before or after the one that plays. */
@Immutable
@Serializable
data class NeighborShort(val videoId: String, val thumbnail: String? = null)

/** The parts of the slice `watch.state` that the player shows. */
@Immutable
@Serializable
data class PageOffers(
    val videoId: String? = null,
    val loading: Boolean = false,
    val hasPlayer: Boolean = false,
    val actions: List<Action> = emptyList(),
    val quickBookmark: QuickBookmark? = null,
    val panels: Panels = Panels(),
    val formats: Formats = Formats(),
    val theater: Theater = Theater(),
    val shorts: Shorts? = null,
    val streamsPending: String? = null,
) {
    @Serializable
    data class Action(val id: String, val label: String = "", val icon: String? = null, val active: Boolean = false)

    @Serializable
    data class QuickBookmark(val saved: Boolean = false, val label: String = "", val icon: String? = null)

    @Serializable
    data class Panels(
        val open: String? = null,
        val comments: Boolean = false,
        val transcript: Boolean = false,
        val chat: Boolean = false,
        val playlist: Boolean = false,
        val queue: Int = 0,
        val chapters: Boolean = false,
        val sponsorBlock: Boolean = false,
    )

    @Serializable
    data class Formats(val active: String = "dash", val playsLocalFile: Boolean = false, val legacy: Boolean = false)

    @Serializable
    data class Theater(val possible: Boolean = false, val enabled: Boolean = false)

    @Serializable
    data class Shorts(val previous: NeighborShort? = null, val next: NeighborShort? = null)

    fun action(id: String) = actions.find { it.id == id }
}

/** The slice `watch.voiceOver`. */
@Immutable
@Serializable
data class VoiceOverState(
    val available: Boolean = false,
    /** `idle`, `loading`, `ready` or `error`. */
    val state: String = "idle",
    val enabled: Boolean = false,
    val url: String? = null,
    val volume: Float = 1f,
    val originalVolume: Float = 0.1f,
)

/** The slice `player.options`: how the videos of a tab play until it closes. */
@Immutable
@Serializable
data class TabOptions(
    val musicMode: Boolean = false,
    val lightsOff: Boolean = false,
    val hideVideo: Boolean = false,
    val mirrored: Boolean = false,
    val rotation: Int = 0,
    val zoom: Float = 1f,
    val mono: Boolean = false,
    val skipSilence: Boolean = false,
)

/** An entry of the slice `notes.ofVideo`. */
@Immutable
@Serializable
data class NoteMark(val id: String, val seconds: Double, val time: String = "", val text: String = "", val isMarker: Boolean = false)
