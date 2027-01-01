package org.opentubex.app.model

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable

/** The slice `feeds.header`: the tabs of the subscriptions and what their header offers. */
@Immutable
@Serializable
data class FeedsHeader(
    /** `new`, `videos`, `shorts`, `live`, `posts`, `platforms` and `feeds`, as far as they show. */
    val tabs: List<Tab> = emptyList(),
    /** The tabs to start with, unless the address names one. */
    val startTab: String? = null,
    val startNewFeedTab: String? = null,
    val startPlatformTab: String? = null,
    /** Whether any feed has something to refresh, sort or filter. */
    val followsAnything: Boolean = false,
    /** Says that the settings hide every tab. */
    val hidden: String? = null,
    val refreshing: Boolean = false,
    val newFeed: SectionedFeed = SectionedFeed(),
    val platforms: SectionedFeed = SectionedFeed(),
    /** Null with fewer than two feeds. */
    val rssFilter: Select? = null,
    val groups: List<GroupTab> = emptyList(),
    val groupId: String? = null,
    val pinnedGroupIds: List<String> = emptyList(),
)

/** A feed of several kinds, whose [view] is `tabbed` or `combined`. */
@Immutable
@Serializable
data class SectionedFeed(
    val view: String = "tabbed",
    val sortBy: Select? = null,
    val tabs: List<Tab> = emptyList(),
    val filter: Select? = null,
)

/** The feeds are `videos`, `shorts`, `live` and `posts`. */
@Serializable
data class FeedInput(val feed: String)

@Immutable
@Serializable
data class NextRefresh(val at: Long, val text: String)

/** The slice `feeds.youTube`. */
@Immutable
@Serializable
data class SubscriptionFeed(
    val feed: String = "",
    val loading: Boolean = false,
    val refreshing: Boolean = false,
    /** In percent, null while no refresh runs. */
    val progress: Float? = null,
    val canRefresh: Boolean = false,
    val canCancel: Boolean = false,
    /** Whether any channel fills this feed. */
    val hasSources: Boolean = false,
    val cacheError: String? = null,
    val hasNew: Boolean = false,
    val canMarkSeen: Boolean = false,
    val lastRefresh: String? = null,
    /** Shows without a [lastRefresh]. */
    val neverRefreshed: String? = null,
    val nextRefresh: NextRefresh? = null,
    /** In milliseconds, null when it does not refresh on its own. */
    val refreshInterval: Long? = null,
    /** Why the backend can't load this feed. */
    val unavailable: EmptyState? = null,
    val empty: EmptyState? = null,
    val errors: List<ChannelRefreshError> = emptyList(),
    /** Whether only the first screen's part of the feed is loaded, see `feeds.loadFullCache`. */
    val partial: Boolean = false,
    val list: ListInfo? = null,
)

@Immutable
@Serializable
data class ChannelRefreshError(
    val id: String,
    val name: String,
    val thumbnail: String? = null,
    val route: String? = null,
    /** The feeds that failed: YouTube's, or only `platforms` or `feeds` for channels of other sites and RSS feeds. */
    val feeds: List<String> = emptyList(),
    val reasons: List<String> = emptyList(),
    val details: String = "",
    /** The channel is gone, so the user should unsubscribe. */
    val missing: Boolean = false,
    /** Retrying first asks the user to pass a browser check. */
    val needsCheck: Boolean = false,
    val hideable: Boolean = true,
    /** Null for YouTube channels and RSS feeds. */
    val channel: PlatformChannelId? = null,
)

/** The slice `feeds.new`. */
@Immutable
@Serializable
data class NewFeed(
    val refreshing: Boolean = false,
    /** Whether any channel or feed can refresh. */
    val hasSources: Boolean = false,
    val progress: Float? = null,
    val cacheError: String? = null,
    val errors: List<ChannelRefreshError> = emptyList(),
    val sections: List<FeedSection> = emptyList(),
    val empty: EmptyState? = null,
)

@Immutable
@Serializable
data class FeedSection(
    val id: String,
    val title: String,
    val icon: String? = null,
    val visible: Boolean = true,
    val loading: Boolean = false,
    val hasSources: Boolean = false,
    val hasNew: Boolean = false,
    /** Why it shows nothing on its own, in the New feed. */
    val empty: EmptyState? = null,
    val list: ListInfo? = null,
)

/** The slices `feeds.platforms`, which has [sections], and `feeds.rss`, which has one [list]. */
@Immutable
@Serializable
data class FollowedFeed(
    val loading: Boolean = false,
    val refreshing: Boolean = false,
    val canRefresh: Boolean = false,
    val canCancel: Boolean = false,
    /** Whether any channel or feed fills this one. */
    val hasSources: Boolean = false,
    val lastRefresh: String? = null,
    /** Shows without a [lastRefresh]. */
    val neverRefreshed: String? = null,
    val nextRefresh: NextRefresh? = null,
    val refreshInterval: Long? = null,
    val errorSummary: String = "",
    val errors: List<ChannelRefreshError> = emptyList(),
    val hasNew: Boolean = false,
    val sections: List<FeedSection> = emptyList(),
    val empty: EmptyState? = null,
    val list: ListInfo? = null,
)
