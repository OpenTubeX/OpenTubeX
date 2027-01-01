package org.opentubex.app.model

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable

@Serializable
data class HomeInput(val page: String, val tab: String? = null, val incognito: Boolean = false)

/** The slice `home.page`. */
@Immutable
@Serializable
data class HomePage(
    val tabs: List<Tab> = emptyList(),
    val tab: String = "overview",
    val sections: List<HomeSection> = emptyList(),
    val empty: HomeEmpty? = null,
    /** Whether every section is hidden. */
    val blank: Boolean = false,
    /** What the user can show, hide and arrange. */
    val customize: List<HomeSectionOption> = emptyList(),
)

@Immutable
@Serializable
data class HomeSection(
    val id: String,
    val label: String,
    val icon: String? = null,
    /** The page that the heading leads to. */
    val route: String? = null,
    /** Shows the whole feed instead of a row. */
    val full: Boolean = false,
    /** Whether the feed has a tab of its own, which its row leads to. */
    val hasTab: Boolean = false,
    /** Whether reaching the end loads more, instead of a button. */
    val loadsMore: Boolean = false,
    val list: ListInfo? = null,
    val recommendations: Recommendations? = null,
    val youTube: YouTubeRecommendations? = null,
    val stats: List<LabeledValue>? = null,
)

@Immutable
@Serializable
data class LabeledValue(val label: String, val value: String)

@Immutable
@Serializable
data class HomeEmpty(val icon: String, val message: String, val description: String, val canSearch: Boolean = false, val canImport: Boolean = false)

@Immutable
@Serializable
data class HomeSectionOption(
    val id: String,
    val label: String,
    val icon: String? = null,
    val visible: Boolean = true,
    val full: Boolean = false,
    val fullLocked: Boolean = false,
    val canBeFull: Boolean = false,
)

@Immutable
@Serializable
data class FeedMessage(val text: String, val icon: String, val canRetry: Boolean = false)

@Immutable
@Serializable
data class Recommendations(
    val enabled: Boolean = false,
    val needsHistory: Boolean = false,
    val loading: Boolean = false,
    /** Changes with each new feed, which starts at its top. */
    val version: Int = 0,
    /** Whether loading more waits for the button. */
    val paused: Boolean = false,
    val info: String = "",
    val message: FeedMessage? = null,
    val list: ListInfo? = null,
    val options: RecommendationOptions = RecommendationOptions(),
)

@Immutable
@Serializable
data class RecommendationOptions(
    /** 0, 0.2 or 0.5 */
    val exploration: Double = 0.2,
    /** `off`, `favoritesAndWatchLater` or `allPlaylists` */
    val hideSaved: String = "off",
    val hideMusic: Boolean = false,
    val hideSubscribed: Boolean = false,
)

@Immutable
@Serializable
data class YouTubeRecommendations(
    val loading: Boolean = false,
    val failed: Boolean = false,
    val message: FeedMessage? = null,
    val list: ListInfo? = null,
    val options: RecommendationOptions = RecommendationOptions(),
)

/** The slices `trending.page` and `popular.page`. */
@Immutable
@Serializable
data class TrendingPage(
    val tabs: List<Tab> = emptyList(),
    val tab: String = "",
    val loading: Boolean = false,
    val error: String? = null,
    val canRetry: Boolean = true,
    val empty: String? = null,
    /** When it was loaded, such as "3 minutes ago". */
    val refreshed: String? = null,
    val list: ListInfo? = null,
)

@Serializable
data class HashtagInput(val page: String, val hashtag: String, val incognito: Boolean = false)

/** The slice `hashtag.page`. */
@Immutable
@Serializable
data class HashtagPage(
    val title: String = "",
    val details: String = "",
    val tabs: List<Tab> = emptyList(),
    val tab: String = "videos",
    val loading: Boolean = false,
    val error: String? = null,
    val canRetry: Boolean = true,
    val empty: String = "",
    val list: ListInfo? = null,
)

@Serializable
data class PostInput(val page: String, val postId: String, val authorId: String? = null, val commentId: String? = null, val incognito: Boolean = false)

/** The slice `post.page`. Its list holds the post. */
@Immutable
@Serializable
data class PostPage(
    val title: String = "",
    val loading: Boolean = false,
    val problem: PageProblem? = null,
    val list: ListInfo? = null,
    val route: String? = null,
    val comments: PostComments? = null,
)

@Immutable
@Serializable
data class PageProblem(val message: String, val icon: String? = null, val canRetry: Boolean = false)

@Immutable
@Serializable
data class PostComments(
    val postId: String,
    val authorId: String? = null,
    val channelName: String = "",
    val channelThumbnail: String? = null,
    val count: Long? = null,
    val highlightedCommentId: String? = null,
    val canSort: Boolean = false,
)

/** A channel of a collaboration, from `item.channels`. */
@Immutable
@Serializable
data class Collaborator(val id: String, val name: String, val detail: String? = null, val avatar: String? = null, val route: String? = null)

@Serializable
data class SearchInput(val page: String, val route: String, val tab: String, val incognito: Boolean = false)

/** The slice `search.page`. */
@Immutable
@Serializable
data class SearchPage(
    val query: String = "",
    val platform: String = "youtube",
    val platforms: List<Choice> = emptyList(),
    val hasFilters: Boolean = false,
    /** The chosen filters, without the platform. */
    val activeFilters: List<ActiveFilter> = emptyList(),
    val loading: Boolean = false,
    val failed: Boolean = false,
    val correction: SearchCorrection? = null,
    val notice: SearchNotice? = null,
    /** Ways to search as a signed-in user, for `search.retryWith`. */
    val retries: List<SearchRetry> = emptyList(),
    val retryHint: String? = null,
    val retryError: String? = null,
    val failedSources: List<FailedSource> = emptyList(),
    /** The sources that a search of everything still waits for. */
    val pending: String? = null,
    /** Shown below the last result. */
    val end: String? = null,
    val empty: String? = null,
    val list: ListInfo? = null,
)

/** A filter of a search. Its [route] is the same search without it. */
@Immutable
@Serializable
data class ActiveFilter(val label: String, val route: String)

@Immutable
@Serializable
data class SearchCorrection(
    val kind: String,
    val query: String,
    val label: String,
    val route: String? = null,
    val originalLabel: String? = null,
    val originalQuery: String? = null,
    val originalRoute: String? = null,
)

@Immutable
@Serializable
data class SearchNotice(val title: String? = null, val body: String? = null)

@Immutable
@Serializable
data class SearchRetry(val id: String, val label: String, val icon: String? = null, val loading: Boolean = false)

@Immutable
@Serializable
data class FailedSource(
    val id: String,
    val name: String,
    val message: String = "",
    val icon: String? = null,
    val sourceIcon: String? = null,
    val neutral: Boolean = false,
    val canVerify: Boolean = false,
    val action: String? = null,
)

@Immutable
@Serializable
data class LinkAction(val id: String, val label: String, val icon: String? = null, val detail: String? = null)

/** The slice `search.filters`. */
@Immutable
@Serializable
data class SearchFilters(val groups: List<FilterGroup> = emptyList(), val canClear: Boolean = false)

@Immutable
@Serializable
data class FilterGroup(
    val name: String,
    val title: String,
    val values: List<String> = emptyList(),
    val options: List<Choice> = emptyList(),
    val multiple: Boolean = false,
)

@Serializable
data class ChannelInput(
    val page: String,
    val id: String? = null,
    val url: String? = null,
    val tab: String? = null,
    val query: String? = null,
    val incognito: Boolean = false,
    /** The tab of the app, whose search filters its tags use. */
    val appTab: String? = null,
)

/** The slice `channel.page`. */
@Immutable
@Serializable
data class ChannelPage(
    val id: String = "",
    val loading: Boolean = false,
    val error: ChannelError? = null,
    /** Shown instead of the channel while only family-friendly content may show. */
    val restricted: String? = null,
    val name: String = "",
    val handle: String? = null,
    val subscribers: String? = null,
    val verified: Boolean = false,
    val artist: Boolean = false,
    val avatar: String? = null,
    val banner: String? = null,
    /** Says that a saved copy shows, and from when. */
    val savedCopy: String? = null,
    val canSearch: Boolean = false,
    val canShare: Boolean = false,
    /** Null where the settings hide it, or the channel does not exist. */
    val subscribeButton: SubscribeButton? = null,
    val pinned: Boolean = false,
    val tabs: List<Tab> = emptyList(),
    /** `search` while the channel is searched. */
    val tab: String = "",
    val route: String? = null,
    val content: ChannelContent? = null,
)

@Immutable
@Serializable
data class ChannelError(val message: String, val retryable: Boolean = false, val missing: Boolean = false)

/** The shown tab of a channel. */
@Immutable
@Serializable
data class ChannelContent(
    val loading: Boolean = false,
    val failed: Boolean = false,
    val sort: Select? = null,
    /** Absent where watched videos can't be hidden. */
    val hideWatched: Boolean? = null,
    val viewAllRoute: String? = null,
    /** The text that filters the loaded playlists or posts, absent elsewhere. */
    val filter: String? = null,
    val query: String? = null,
    /** The kinds of results of a search. */
    val types: Select? = null,
    val empty: String? = null,
    val list: ListInfo? = null,
    val shelves: List<ChannelShelf> = emptyList(),
    val about: ChannelAbout? = null,
)

@Immutable
@Serializable
data class ChannelShelf(
    val title: String = "",
    val subtitle: String? = null,
    val route: String? = null,
    val isPosts: Boolean = false,
    val isShorts: Boolean = false,
    val list: ListInfo? = null,
)

@Immutable
@Serializable
data class ChannelAbout(
    val description: RichText = RichText(),
    val translation: TextTranslation? = null,
    val plainDescription: String = "",
    val links: List<ChannelLink> = emptyList(),
    val details: List<LabeledValue> = emptyList(),
    val channels: List<RelatedChannel> = emptyList(),
    val tags: List<ChannelTag> = emptyList(),
)

@Immutable
@Serializable
data class ChannelLink(val title: String = "", val url: String, val icon: String? = null)

@Immutable
@Serializable
data class RelatedChannel(val id: String, val name: String, val avatar: String? = null, val route: String? = null)

@Immutable
@Serializable
data class ChannelTag(val label: String, val route: String? = null)

/** The slice `subscription.button`. */
@Immutable
@Serializable
data class SubscribeButton(
    val subscribed: Boolean = false,
    val label: String = "",
    val bell: Bell? = null,
    val hasOptions: Boolean = false,
    val optionsLabel: String = "",
    /** Profiles that have the channel while the active one doesn't. */
    val others: List<ProfileChip> = emptyList(),
)

@Immutable
@Serializable
data class Bell(val on: Boolean = false, val label: String = "")

@Immutable
@Serializable
data class ProfileChip(
    val id: String,
    val name: String,
    /** Without one the profile shows its [initial]. */
    val icon: String? = null,
    val initial: String = "",
    /** A CSS color, or a variable of the theme such as `var(--primary-color)`. */
    val background: String = "",
    val foreground: String? = null,
    val active: Boolean = false,
    val subscribed: Boolean = false,
)

@Serializable
data class SubscribeInput(
    val id: String,
    val name: String,
    val thumbnail: String? = null,
    val handle: String? = null,
    val profileId: String? = null,
    /** Shows the settings after subscribing, when there are other profiles. */
    val openOptions: Boolean = false,
    /** Whether the settings are what subscribes. */
    val inOptions: Boolean = false,
)

@Serializable
data class ChannelIds(val ids: List<String>)

/** The slice `subscription.options`, for one channel or several that change together. */
@Immutable
@Serializable
data class SubscriptionOptions(
    val title: String = "",
    val description: String? = null,
    val preferences: SubscriptionPreferences? = null,
    /** Null without followed channels of other sites. */
    val follow: FollowPreferences? = null,
    val profiles: List<ProfileChip> = emptyList(),
    /** Null while the channel is not subscribed to. */
    val groups: List<GroupState>? = null,
)

/** The states are `on`, `off`, or `mixed` when only some of the channels have it. */
@Immutable
@Serializable
data class SubscriptionPreferences(
    val feedTypes: List<FeedTypeState> = emptyList(),
    val notificationsOff: Boolean = false,
    val dailyLimit: DailyLimit = DailyLimit(),
    /** Null where members-only videos can't play. */
    val membersOnly: String? = null,
)

@Immutable
@Serializable
data class FeedTypeState(val id: String, val label: String, val icon: String? = null, val shown: String, val notifies: String? = null)

/** [choice] is `global`, `unlimited`, `count` or `mixed`. */
@Immutable
@Serializable
data class DailyLimit(val choice: String = "global", val count: Int? = null, val max: Int = 30)

@Immutable
@Serializable
data class GroupState(val id: String, val name: String, val icon: String? = null, val state: String)

/** The slice `follow.button`, for channels of other sites. */
@Immutable
@Serializable
data class FollowButton(
    val followed: Boolean = false,
    val label: String = "",
    val busy: Boolean = false,
    val bell: Bell? = null,
    val optionsLabel: String = "",
    /** The followed channel in subscription groups. */
    val key: String? = null,
)

/** What the feeds show of followed channels of other sites, and what those notify about. */
@Immutable
@Serializable
data class FollowPreferences(
    val platforms: List<ChannelPlatform> = emptyList(),
    val notifications: List<FollowNotification> = emptyList(),
    val dailyLimit: DailyLimit = DailyLimit(),
    val hidesRefreshErrors: Boolean = false,
)

@Immutable
@Serializable
data class ChannelPlatform(val name: String, val icon: String? = null)

/** The [state] is `on`, `off`, or `mixed` when only some of the channels have it. */
@Immutable
@Serializable
data class FollowNotification(val id: String, val label: String, val icon: String? = null, val state: String = "off")

@Serializable
data class PlatformChannelId(val platform: String, val id: String)
