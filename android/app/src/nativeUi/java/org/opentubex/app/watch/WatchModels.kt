package org.opentubex.app.watch

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import org.opentubex.app.model.ListInfo
import org.opentubex.app.player.model.NeighborShort

// What the slices of an open watch page hold, see src/nativeCore/watch/views.

/** A piece of a text that the core took apart, see src/nativeCore/watch/richText.js. */
@Immutable
@Serializable
data class Span(
    val text: String = "",
    val bold: Boolean = false,
    val italic: Boolean = false,
    val strike: Boolean = false,
    /** The search found it. */
    val marked: Boolean = false,
    val link: String? = null,
    /** Seeks the video, instead of a link. */
    val timeSeconds: Double? = null,
    /** The site shown before the label of a link, such as `youtube`. */
    val icon: String? = null,
    val image: SpanImage? = null,
)

@Immutable
@Serializable
data class SpanImage(val url: String, val alt: String = "", val size: Float = 16f)

/** `watch.video` */
@Immutable
@Serializable
data class Video(
    val videoId: String = "",
    val loading: Boolean = true,
    val title: String = "",
    val titleSpans: List<Span> = emptyList(),
    val deArrow: DeArrowTitle? = null,
    val thumbnail: String? = null,
    val channel: VideoChannel = VideoChannel(),
    val stats: VideoStats? = null,
    val compactStats: VideoStats? = null,
    val isLive: Boolean = false,
    val isUpcoming: Boolean = false,
    val badges: VideoBadges = VideoBadges(),
    val description: Description? = null,
    val disclosures: List<Disclosure> = emptyList(),
    val infoPanels: List<InfoPanel> = emptyList(),
    val license: String? = null,
    val category: String? = null,
    val tags: List<VideoTag> = emptyList(),
    val games: List<VideoGame> = emptyList(),
    val music: List<MusicTrack> = emptyList(),
    val sections: List<DescriptionSection> = emptyList(),
    val summary: VideoSummary? = null,
    val chapters: Chapters = Chapters(),
    val linkedVideo: LinkedVideo? = null,
    /** The video as playlists keep it. */
    val addToPlaylist: JsonObject? = null,
)

@Immutable
@Serializable
data class DeArrowTitle(val showsOriginal: Boolean = false, val label: String = "")

@Immutable
@Serializable
data class VideoChannel(
    val id: String = "",
    val name: String = "",
    /** The names of all channels of a collaboration. */
    val summary: String = "",
    val thumbnail: String? = null,
    val verified: Boolean = false,
    val verifiedArtist: Boolean = false,
    val subscribersText: String? = null,
    val subscriberCount: String = "",
    val pending: Boolean = false,
    val hidden: Boolean = false,
    val showsSubscribe: Boolean = true,
    val route: String? = null,
    val collaborators: List<ChannelRow> = emptyList(),
)

@Immutable
@Serializable
data class ChannelRow(val id: String? = null, val name: String = "", val thumbnail: String? = null, val subtitle: String? = null)

@Immutable
@Serializable
data class VideoStats(
    val pending: Boolean = false,
    val views: String? = null,
    val date: String? = null,
    val dateLabel: String? = null,
    val timeAgo: String? = null,
    val premiereStarted: String? = null,
    val showsDate: Boolean = false,
) {
    val isEmpty get() = !pending && views == null && date == null && timeAgo == null && premiereStarted == null
}

@Immutable
@Serializable
data class VideoBadges(val unlisted: Boolean = false, val ageRestricted: Boolean = false, val aiGenerated: Boolean = false, val sponsorBlock: String? = null)

@Immutable
@Serializable
data class Description(
    val spans: List<Span> = emptyList(),
    val preview: String = "",
    val isEmpty: Boolean = false,
    val translation: Translation? = null,
    val expanded: Boolean = false,
)

/** The button that translates a text, or shows its original again. */
@Immutable
@Serializable
data class Translation(val label: String = "", val loading: Boolean = false, val shown: Boolean = false)

@Immutable
@Serializable
data class Disclosure(val label: String = "", val description: String = "", val attribution: String? = null)

@Immutable
@Serializable
data class InfoPanel(val title: String = "", val paragraphs: List<String> = emptyList(), val source: String? = null, val disclaimer: String? = null, val url: String? = null)

@Immutable
@Serializable
data class VideoTag(val text: String, val route: String? = null)

@Immutable
@Serializable
data class VideoGame(val title: String = "", val subtitle: String? = null, val thumbnail: String? = null, val route: String? = null)

@Immutable
@Serializable
data class MusicTrack(
    val title: String = "",
    val artist: String? = null,
    val album: String? = null,
    val label: String? = null,
    val license: String? = null,
    val thumbnail: String? = null,
    val route: String? = null,
    val artistRoute: String? = null,
)

@Immutable
@Serializable
data class DescriptionSection(val title: String = "", val items: List<SectionItem> = emptyList())

@Immutable
@Serializable
data class SectionItem(val title: String = "", val details: List<String> = emptyList(), val thumbnail: String? = null, val route: String? = null)

@Immutable
@Serializable
data class VideoSummary(val paragraphs: List<String> = emptyList(), val expanded: Boolean = false)

@Immutable
@Serializable
data class Chapters(val title: String = "", val note: String? = null, val items: List<VideoChapter> = emptyList())

@Immutable
@Serializable
data class VideoChapter(val title: String = "", val startSeconds: Double = 0.0, val endSeconds: Double? = null, val timestamp: String = "", val thumbnail: String? = null)

@Immutable
@Serializable
data class LinkedVideo(val videoId: String, val title: String = "")

/** `watch.state` */
@Immutable
@Serializable
data class WatchState(
    val videoId: String = "",
    val route: String = "",
    val loading: Boolean = true,
    /** What the streams wait for, while the page is ready. */
    val streamsPending: String? = null,
    val connection: ConnectionWait? = null,
    val hiddenAsAgeRestricted: Boolean = false,
    val isPrivate: Boolean = false,
    val error: WatchError? = null,
    val upcoming: Upcoming? = null,
    val paidTrailer: String? = null,
    val offline: Boolean = false,
    val actions: List<WatchAction> = emptyList(),
    val channelSettings: List<ChannelSetting> = emptyList(),
    val likes: Likes? = null,
    val quickBookmark: QuickBookmarkState? = null,
    val formats: Formats = Formats(),
    val panels: Panels = Panels(),
    val places: PanelPlaces = PanelPlaces(),
    val theater: Theater = Theater(),
    /** Comments and recommendations wait until the video has started. */
    val secondaryReady: Boolean = false,
    val commentPreviews: List<CommentPreview> = emptyList(),
    val commentPreviewsPending: Boolean = false,
    val playing: Boolean = false,
    val chapterIndex: Int = -1,
    val loopedChapter: Int? = null,
    val shorts: ShortsState? = null,
    val paidPromotion: Boolean = false,
    val ambient: Boolean = false,
)

@Immutable
@Serializable
data class ConnectionWait(val retrying: Boolean = false)

@Immutable
@Serializable
data class WatchError(val message: String = "", val icon: String = "circle-exclamation", val customIcon: Boolean = false, val hint: String? = null, val actions: List<ErrorAction> = emptyList())

@Immutable
@Serializable
data class ErrorAction(val id: String, val label: String, val icon: String)

@Immutable
@Serializable
data class Upcoming(val startsIn: String? = null, val startsAt: String? = null, val message: String? = null, val hasTrailer: Boolean = false, val reminder: Reminder? = null)

@Immutable
@Serializable
data class Reminder(val active: Boolean = false, val loading: Boolean = false, val label: String = "")

@Immutable
@Serializable
data class WatchAction(val id: String, val label: String = "", val icon: String? = null, val active: Boolean = false, val submenu: List<ActionChoice>? = null)

/** An entry of the submenu of a [WatchAction], such as a device that opens the video. */
@Immutable
@Serializable
data class ActionChoice(val id: String, val label: String = "", val icon: String? = null)

@Immutable
@Serializable
data class ChannelSetting(val type: String, val label: String = "", val icon: String? = null, val enabled: Boolean = true, val forgetLabel: String? = null)

@Immutable
@Serializable
data class Likes(
    val canRate: Boolean = false,
    val pending: Boolean = false,
    /** `LIKE` or `DISLIKE`, of the signed-in account. */
    val rating: String? = null,
    val likes: String? = null,
    val dislikes: String? = null,
    /** The counts to the last digit, where [likes] and [dislikes] are short enough for a phone's toolbar. */
    val fullLikes: String? = null,
    val fullDislikes: String? = null,
    val likePercentage: Float? = null,
)

@Immutable
@Serializable
data class QuickBookmarkState(val saved: Boolean = false, val label: String = "", val icon: String? = null)

@Immutable
@Serializable
data class Formats(
    val active: String = "dash",
    /** The chosen way to extract the streams, `built-in` or `yt-dlp`, and the one that plays. */
    val engine: String = "built-in",
    val playingEngine: String = "built-in",
    val engineVersion: String? = null,
    val canChangeEngine: Boolean = false,
    val streamType: String? = null,
    val dash: Boolean = false,
    val legacy: Boolean = false,
    val audio: Boolean = false,
    val playsLocalFile: Boolean = false,
    val downloads: List<LocalFile> = emptyList(),
)

/** A download of the video. [mode] is `video` or `audio`. */
@Immutable
@Serializable
data class LocalFile(val id: Long, val mode: String = "video", val active: Boolean = false)

@Immutable
@Serializable
data class Panels(
    val open: String? = null,
    val comments: Boolean = false,
    val transcript: Boolean = false,
    val transcriptOpen: Boolean = false,
    val chat: Boolean = false,
    val chatOpen: Boolean = false,
    val chatIsReplay: Boolean = false,
    val playlist: Boolean = false,
    val queue: Int = 0,
    val nextInQueue: String? = null,
    val chapters: Boolean = false,
    val chaptersOpen: Boolean = false,
    val sponsorBlock: Boolean = false,
    val sponsorBlockOpen: Boolean = false,
    val metadataOpen: Boolean = false,
    val commentsOpen: Boolean = false,
)

@Immutable
@Serializable
data class Theater(val possible: Boolean = false, val enabled: Boolean = false)

/** Where the panels go beside and below the video on tablets, from top to bottom, by the names of src/renderer/helpers/watchPageLayout.js. */
@Immutable
@Serializable
data class PanelLayout(
    val start: List<String> = emptyList(),
    val below: List<String> = listOf("description", "summary", "comments"),
    val end: List<String> = listOf("chapters", "sponsorBlock", "transcript", "liveChat", "queue", "playlist", "recommendations"),
)

/** The layouts for one column of panels beside the video and for one on each side of it, and which panels the page has open. */
@Immutable
@Serializable
data class PanelPlaces(
    val oneColumn: PanelLayout = PanelLayout(),
    val twoColumns: PanelLayout = PanelLayout(),
    val shown: Set<String> = setOf("description", "comments", "recommendations"),
) {
    /** Without room beside the video, the usual layout applies. */
    fun layoutFor(columns: Int) = when (columns) { 0 -> PanelLayout(); 1 -> oneColumn; else -> twoColumns }

    fun hasShown(panels: List<String>) = panels.any { it in shown }
}

@Immutable
@Serializable
data class CommentPreview(val id: String = "", val author: String = "", val authorThumb: String? = null, val text: String = "")

@Immutable
@Serializable
data class ShortsState(val previous: NeighborShort? = null, val next: NeighborShort? = null)

/** `watch.upNext`, whose videos are in [list]. */
@Immutable
@Serializable
data class UpNext(
    val shown: Boolean = false,
    val pending: Boolean = true,
    val title: String = "",
    val offline: Boolean = false,
    val filtersHideAll: Boolean = false,
    val hideSaved: String = "off",
    val hideSubscribed: Boolean = false,
    val list: ListInfo? = null,
)

// Inputs

@Serializable
data class SessionInput(val sessionId: String)

@Serializable
data class SessionPart(val sessionId: String, val offset: Int = 0, val limit: Int = 100)

@Serializable
internal data class LayoutInput(val sessionId: String, val phone: Boolean, val portrait: Boolean, val narrow: Boolean, val wide: Boolean, val columns: Int, val lightTheme: Boolean)
