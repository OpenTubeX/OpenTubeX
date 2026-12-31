package org.opentubex.app.platforms.media

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.model.StreamTogether

/** Names the page that the core runs, see WatchSessions. */
@Serializable
internal data class MediaInput(val sessionId: String)

/** The slice `media.page`: media of another site, or why it does not play. */
@Immutable
@Serializable
internal data class MediaState(
    val url: String = "",
    /** Shown instead of the player while yt-dlp looks for the streams. */
    val loading: MediaLoading? = null,
    val error: MediaError? = null,
    val isAgeRestricted: Boolean = false,
    /** Shown instead of the player of a stream that has not started. */
    val upcoming: String? = null,
    /** The colors of the video glow behind the page. */
    val ambient: Boolean = false,
    val title: String = "",
    val badges: List<String> = emptyList(),
    val metrics: List<Metric> = emptyList(),
    val engagement: List<Metric> = emptyList(),
    val creator: Creator? = null,
    val together: StreamTogether? = null,
    val metadata: MediaFacts = MediaFacts(),
    val chat: ChatName? = null,
    val panels: MediaPanels = MediaPanels(),
    /** What the download sheet needs. */
    val downloadInput: JsonElement? = null,
) {
    val hasDetails get() = loading == null && error == null && !isAgeRestricted
}

@Immutable
@Serializable
internal data class MediaLoading(val origin: String? = null)

@Immutable
@Serializable
internal data class MediaError(
    val title: String,
    val origin: String? = null,
    val message: String,
    val hint: String? = null,
    /** The labels of the buttons that load it again, null without one. */
    val retry: String? = null,
    val chooseFile: String? = null,
    val retryWithCookies: String? = null,
)

@Immutable
@Serializable
internal data class Metric(
    val icon: String? = null,
    val text: String = "",
    val label: String? = null,
    val url: String? = null,
    val route: String? = null,
    /** Milliseconds since when a stream runs, which counts up instead of [text]. */
    val startedAt: Long? = null,
    /** Lists the channels that stream together. */
    val opensTogether: Boolean = false,
)

@Immutable
@Serializable
internal data class Creator(
    val name: String = "",
    val avatar: String? = null,
    val isLive: Boolean = false,
    val link: MediaLink? = null,
    val follow: FollowTarget? = null,
    val liveWith: List<LiveWith> = emptyList(),
    val liveWithLabel: String = "",
)

/** A page of the app, or else a website. */
@Immutable
@Serializable
internal data class MediaLink(val route: String? = null, val url: String? = null) {
    fun target(title: String, avatar: String? = null) = LinkTarget(route ?: url.orEmpty(), title, isTitle = route != null, avatar)
}

@Immutable
@Serializable
internal data class FollowTarget(val platform: String, val id: String)

@Immutable
@Serializable
internal data class LiveWith(val id: String, val name: String, val avatar: String? = null, val linked: Boolean = true)

@Immutable
@Serializable
internal data class MediaFacts(val title: String = "", val rows: List<Fact> = emptyList()) {
    @Immutable
    @Serializable
    data class Fact(val label: String, val value: String)
}

@Immutable
@Serializable
internal data class ChatName(val title: String, val isReplay: Boolean = false)

/** Which panels the media has. [open] is the sheet on phones, and the others show beside the media on tablets. */
@Immutable
@Serializable
internal data class MediaPanels(
    val open: String? = null,
    val chat: Boolean = false,
    val chatOpen: Boolean = false,
    val transcript: Boolean = false,
    val transcriptOpen: Boolean = false,
    val chapters: Boolean = false,
    val chaptersOpen: Boolean = false,
    val playlist: Boolean = false,
    val queue: Boolean = false,
    val theater: Boolean = false,
)
