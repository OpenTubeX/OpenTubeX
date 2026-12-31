package org.opentubex.app.model

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable

@Serializable
data class PlatformInput(
    val page: String,
    val platform: String,
    val id: String,
    val tab: String? = null,
    val filters: ChosenFilters? = null,
    val incognito: Boolean = false,
)

/** The slice `platform.channel`. */
@Immutable
@Serializable
data class PlatformChannelPage(
    val platform: PlatformName? = null,
    val loading: Boolean = false,
    val error: PlatformError? = null,
    val channel: PlatformChannel? = null,
    /** The label of the button that opens the website. */
    val website: String? = null,
    val tabs: List<Tab> = emptyList(),
    val tab: String = "",
    val route: String? = null,
    val content: PlatformTab? = null,
)

@Immutable
@Serializable
data class PlatformChannel(
    val platform: String,
    val id: String,
    val name: String,
    val url: String,
    val avatar: String? = null,
    val banner: String? = null,
    val description: RichText? = null,
    val followers: String? = null,
    val canFollow: Boolean = false,
    val pinned: Boolean = false,
)

@Immutable
@Serializable
data class PlatformTab(val loading: Boolean = false, val error: PlatformError? = null, val empty: String = "", val list: ListInfo? = null)

/** The slice `platform.playlist`. */
@Immutable
@Serializable
data class PlatformPlaylistPage(
    val platform: PlatformName? = null,
    val loading: Boolean = false,
    val error: PlatformError? = null,
    val playlist: PlatformPlaylist? = null,
    val website: String? = null,
    val empty: String = "",
    val list: ListInfo? = null,
)

@Immutable
@Serializable
data class PlatformPlaylist(
    val title: String,
    val url: String,
    val author: String? = null,
    val avatar: String? = null,
    val channelRoute: String? = null,
    val thumbnail: String? = null,
    val count: String? = null,
)

/** The slice `platform.category`. */
@Immutable
@Serializable
data class PlatformCategoryPage(
    val platform: PlatformName? = null,
    val loading: Boolean = false,
    val error: PlatformError? = null,
    val category: PlatformCategory? = null,
    val website: String? = null,
    val tabs: List<Tab> = emptyList(),
    val tab: String = "",
    val filters: PlatformFilters? = null,
    val empty: String = "",
    val list: ListInfo? = null,
)

@Immutable
@Serializable
data class PlatformCategory(
    val name: String,
    val url: String,
    val thumbnail: String? = null,
    /** The viewers and followers. */
    val details: List<String> = emptyList(),
    val tags: List<String> = emptyList(),
    val description: String? = null,
)

/** The filters of live streams and videos of a platform. */
@Immutable
@Serializable
data class PlatformFilters(
    val sort: String = "",
    /** What applies while the user chose none. */
    val defaultSort: String = "",
    val sorts: List<Choice> = emptyList(),
    val type: String = "",
    val types: List<Choice> = emptyList(),
    val languages: List<String> = emptyList(),
    val languageChoices: List<Choice> = emptyList(),
    val allLanguages: String = "",
    val tags: List<String> = emptyList(),
    /** Whether `platforms.searchTags` suggests tags. */
    val canSearchTags: Boolean = false,
)

/** Changed filters. Those left out stay. */
@Serializable
data class ChosenFilters(val sort: String? = null, val type: String? = null, val languages: List<String>? = null, val tags: List<String>? = null)

@Serializable
data class TwitchInput(
    val page: String,
    val tab: String? = null,
    val query: String? = null,
    val filters: ChosenFilters? = null,
    val incognito: Boolean = false,
)

/** The slice `twitch.page`. A [search] replaces the lists, except for the followed channels. */
@Immutable
@Serializable
data class TwitchPage(
    val platform: PlatformName? = null,
    val tabs: List<Tab> = emptyList(),
    val tab: String = "categories",
    val query: String = "",
    val search: SearchPage? = null,
    val loading: Boolean = false,
    val error: PlatformError? = null,
    val filters: PlatformFilters? = null,
    val list: ListInfo? = null,
    val empty: String = "",
    val following: TwitchFollowing? = null,
)

@Immutable
@Serializable
data class TwitchFollowing(val empty: String? = null, val live: TitledList? = null, val offline: TitledList? = null)

@Immutable
@Serializable
data class TitledList(val title: String, val empty: String? = null, val list: ListInfo? = null)
