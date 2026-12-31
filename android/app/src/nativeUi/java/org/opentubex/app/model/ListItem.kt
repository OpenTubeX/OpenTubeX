package org.opentubex.app.model

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable

/**
 * An entry of any list, formatted for display. [type] tells what it is, and
 * the other fields are absent where they don't apply:
 *
 * - `video`, `short` (a portrait card) and `media` of another site
 * - `channel`, `playlist`, `hashtag`, `post`, `platformChannel`, `platformPlaylist`, `category`, `podcast`
 * - rows of single pages: `activity`, `subscription`, `download`, `choice`, `notes`, `notification`
 *
 * Icons are names of the icon registry, such as `eye` and `fab:youtube` for a
 * logo, `emoji:` with an emoji, or `image:` with an address. The last two have
 * `checked:` before them for a check badge. `bookmark` is the outlined and
 * `bookmark-filled` the filled one. `ItemIcon` draws all of them.
 */
@Immutable
@Serializable
data class ListItem(
    /** Identifies the entry in its list, for actions and as the key of its row. */
    val key: String,
    val type: String,
    val id: String = "",
    val title: String = "",
    /** The page that the entry opens. */
    val route: String? = null,
    /** What that page is called, where it is not the title. */
    val tabTitle: String? = null,
    /** The page on the website, for entries of other sites. */
    val url: String? = null,
    val thumbnail: String? = null,
    /** Shows the whole thumbnail, such as a square cover, instead of filling the frame. */
    val fitThumbnail: Boolean = false,
    /** An animation of the video, for a long press or the pointer. */
    val preview: String? = null,
    val placeholderIcon: String? = null,
    val icon: String? = null,
    val deArrow: DeArrow? = null,
    val channel: ItemChannel? = null,
    val badge: Badge? = null,
    /** Absent unless the video is in the quick bookmark playlist. */
    val quickBookmark: QuickBookmarkBadge? = null,
    val contentType: ContentType? = null,
    /** SponsorBlock's label of the whole video. */
    val label: ItemLabel? = null,
    /** How far it was watched, in percent. */
    val progress: Float? = null,
    val watched: Boolean = false,
    /** Not seen yet in a feed, or an unread notification. */
    val isNew: Boolean = false,
    val views: String? = null,
    val date: String? = null,
    val hiddenVideos: String? = null,
    val watchDate: String? = null,
    val tags: List<ItemTag> = emptyList(),
    val description: String? = null,
    val isLive: Boolean = false,
    val isUpcoming: Boolean = false,
    val lengthSeconds: Double? = null,
    /** When a premiere or stream starts, in milliseconds. */
    val startsAt: Long? = null,
    val playlistItemId: String? = null,
    val queueItemId: String? = null,
    /** Why it is recommended. */
    val reason: String? = null,
    /** What the user said about the recommendation: `none`, `positive`, `dismiss` or `blockChannel`. */
    val feedback: String? = null,
    val streamTogether: StreamTogether? = null,
    val category: ItemCategory? = null,
    val chapters: List<ItemChapter> = emptyList(),
    val expires: ShortLabel? = null,
    val muted: ShortLabel? = null,
    val count: String? = null,
    val isGame: Boolean = false,
    val canSubscribe: Boolean = false,
    val playlist: ItemPlaylist? = null,
    val post: Post? = null,
    /** The number in a numbered list, from 1. */
    val position: Int? = null,
    val canMoveUp: Boolean = false,
    val canMoveDown: Boolean = false,
    val canRemove: Boolean = false,
    /** Covered until the user reveals it, as a block list matches it. */
    val blocked: Boolean = false,
    val selected: Boolean = false,
    /** The setting that an entry of the sync activity leads to. */
    val settingId: String? = null,
    val subscription: SubscriptionRow? = null,
    val download: DownloadRow? = null,
    val notes: List<Note> = emptyList(),
)

/** A video whose title or thumbnail DeArrow replaced, which `item.toggleDeArrow` switches back. */
@Immutable
@Serializable
data class DeArrow(val showsOriginal: Boolean = false)

@Immutable
@Serializable
data class ItemChannel(
    val id: String? = null,
    val name: String = "",
    val handle: String? = null,
    /** One for each channel of a collaboration, null while it is not known. */
    val avatars: List<String?> = emptyList(),
    /** Absent when channel links are off. */
    val route: String? = null,
    val collaboration: Boolean = false,
    val verified: Boolean = false,
    val artist: Boolean = false,
    val subscribed: Boolean = false,
    val platform: PlatformName? = null,
    /** Such as "and 2 more", which opens the list of channels. */
    val moreChannels: String? = null,
)

@Immutable
@Serializable
data class PlatformName(val id: String, val name: String, val icon: String? = null)

/**
 * On the thumbnail. [kind] is `live`, `upcoming`, `station` or `duration`, whose [text] can be the length at the
 * playback speed. [regular] then shows instead while the card is pointed at.
 */
@Immutable
@Serializable
data class Badge(val text: String = "", val regular: String? = null, val kind: String = "duration", val downloaded: Boolean = false, val music: Boolean = false)

/** The icon of the quick bookmark playlist, on the thumbnails of its videos. [label] is its name. */
@Immutable
@Serializable
data class QuickBookmarkBadge(val icon: String, val label: String = "")

@Immutable
@Serializable
data class ContentType(val text: String, val icon: String)

@Immutable
@Serializable
data class ItemLabel(val category: String, val icon: String, val text: String)

@Immutable
@Serializable
data class ItemTag(val id: String, val label: String, val icon: String? = null)

@Immutable
@Serializable
data class ShortLabel(val label: String, val short: String)

@Immutable
@Serializable
data class ItemCategory(val name: String, val route: String? = null)

@Immutable
@Serializable
data class ItemChapter(val title: String, val detail: String? = null, val image: String? = null, val icon: String? = null, val route: String? = null)

@Immutable
@Serializable
data class StreamTogether(val summary: String, val channels: List<StreamTogetherChannel> = emptyList())

@Immutable
@Serializable
data class StreamTogetherChannel(val id: String, val name: String, val avatar: String? = null, val viewers: String? = null, val route: String? = null)

/** [kind] is `user`, `saved`, `remote` or `platform`. */
@Immutable
@Serializable
data class ItemPlaylist(
    val kind: String,
    val icon: String? = null,
    val count: String? = null,
    val videoCount: Int? = null,
    /** Whether [count] says more than a number, such as "Mix". */
    val isTextCount: Boolean = false,
    val pinned: Boolean = false,
    /** Whether the playlist follows one of the user's YouTube account. */
    val synced: Boolean = false,
)

/** Plain text with links and emphasis by offsets into it. */
@Immutable
@Serializable
data class RichText(val text: String = "", val spans: List<TextSpan> = emptyList())

@Immutable
@Serializable
data class TextSpan(val start: Int, val end: Int, val link: String? = null, val bold: Boolean = false, val italic: Boolean = false, val strike: Boolean = false)

/** The button that shows the translation of a text, or its original again. */
@Immutable
@Serializable
data class TextTranslation(val label: String, val loading: Boolean = false)

@Immutable
@Serializable
data class Post(
    val text: RichText = RichText(),
    val translation: TextTranslation? = null,
    val images: List<PostImage> = emptyList(),
    /** Shown instead of an attachment that the settings hide or that is gone. */
    val notice: String? = null,
    /** The attached video or playlist. */
    val item: ListItem? = null,
    val poll: Poll? = null,
    /** The post that this one shares, whose actions name it with `shared`. */
    val shared: ListItem? = null,
    val likes: String? = null,
    val canRate: Boolean = false,
    /** `LIKE` or `DISLIKE`. */
    val rating: String? = null,
    val comments: String? = null,
    val commentsLabel: String? = null,
    val canShare: Boolean = false,
)

@Immutable
@Serializable
data class PostImage(val url: String, val ratio: Float? = null)

@Immutable
@Serializable
data class Poll(
    val quiz: Boolean = false,
    val canVote: Boolean = false,
    /** The choice of the signed-in account. */
    val vote: Int? = null,
    val votes: String = "",
    val choices: List<PollChoice> = emptyList(),
)

@Immutable
@Serializable
data class PollChoice(
    val text: String = "",
    val image: String? = null,
    /** Whether it answers the quiz, which shows once the user answered or asked for it. */
    val correct: Boolean? = null,
    val explanation: String? = null,
    /** The part of the votes from 0 to 1, once the account voted. */
    val share: Float? = null,
    val shareText: String? = null,
)
