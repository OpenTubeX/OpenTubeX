package org.opentubex.app.model

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

/** The slice `history.page`. */
@Immutable
@Serializable
data class HistoryPage(
    val loading: Boolean = false,
    val total: Int = 0,
    val totalText: String = "",
    val query: String = "",
    val caseSensitive: Boolean = false,
    /** ISO dates, empty without a limit. */
    val fromDate: String = "",
    val toDate: String = "",
    val channel: String = "",
    /** Filled once `history.set` asked with `wantsChannels`. */
    val channels: List<Choice> = emptyList(),
    val hasFilters: Boolean = false,
    val dateError: String? = null,
    val searching: Boolean = false,
    val sort: Select = Select(),
    val hasUnwatched: Boolean = false,
    /** Whether new videos are added. */
    val remembers: Boolean = true,
    val repair: RepairStatus? = null,
    val repairBusy: Boolean = false,
    val empty: EmptyState? = null,
    val list: ListInfo? = null,
)

@Serializable
data class HistoryFilter(
    val page: String,
    val query: String? = null,
    val caseSensitive: Boolean? = null,
    val fromDate: String? = null,
    val toDate: String? = null,
    val channel: String? = null,
    val wantsChannels: Boolean? = null,
)

/** A repair of missing titles, channels and lengths. */
@Immutable
@Serializable
data class RepairStatus(
    val running: Boolean = false,
    val phase: String? = null,
    val progress: String = "",
    /** From 0 to 1, null while it waits. */
    val fraction: Float? = null,
    val error: String? = null,
)

@Immutable
@Serializable
data class RepairPreview(val busy: Boolean = false, val cookies: Boolean = false, val suggestsCookies: Boolean = false)

/** The slice `playlists.overview`. */
@Immutable
@Serializable
data class PlaylistsPage(
    val loading: Boolean = false,
    val query: String = "",
    val matchVideos: Boolean = false,
    val searching: Boolean = false,
    val sort: Select = Select(),
    val canReorder: Boolean = false,
    val canRefresh: Boolean = false,
    val refreshing: Boolean = false,
    val repair: RepairStatus? = null,
    val canRepair: Boolean = false,
    val repairBusy: Boolean = false,
    val total: Int = 0,
    val groups: List<GroupTab> = emptyList(),
    val groupId: String? = null,
    val empty: EmptyState? = null,
    val list: ListInfo? = null,
)

@Serializable
data class PlaylistInput(
    val page: String,
    /** The tab that the page belongs to */
    val tab: String,
    val id: String,
    /** Whether it is one of the user's playlists. */
    val own: Boolean = false,
    val show: Boolean = false,
    val season: String? = null,
    val query: String? = null,
    val thumbnail: String? = null,
    val incognito: Boolean = false,
)

/** A line about a playlist. The one with the total length can have a [regular] one, see [Badge]. */
@Immutable
@Serializable
data class PlaylistFact(val text: String, val regular: String? = null)

/** The slice `playlists.page`, for the user's playlists, YouTube's playlists and shows. */
@Immutable
@Serializable
data class PlaylistPage(
    val id: String = "",
    val own: Boolean = false,
    val loading: Boolean = false,
    val error: PlaylistError? = null,
    val title: String = "",
    val tabTitle: String = "",
    val description: RichText? = null,
    val thumbnail: String? = null,
    val statistics: List<PlaylistFact> = emptyList(),
    val channel: ItemChannel? = null,
    /** The playlist that this one was copied from. */
    val source: PlaylistSource? = null,
    val videoCount: Int = 0,
    /** The page that plays it from the start. */
    val start: String? = null,
    val startTitle: String = "",
    val queueing: Boolean = false,
    val canShare: Boolean = false,
    /** The buttons of the header. Their IDs come with the menu that runs them. */
    val actions: List<MenuAction> = emptyList(),
    val hasMenu: Boolean = false,
    /** A search for unavailable videos that runs. */
    val scan: ScanProgress? = null,
    val sort: Select = Select(),
    /** Tells how many videos loaded, while sorting waits for all. */
    val sorting: String? = null,
    val seasons: Select? = null,
    val seasonLoading: Boolean = false,
    val seasonError: String? = null,
    val notice: String? = null,
    val query: String = "",
    val searching: Boolean = false,
    val canReorder: Boolean = false,
    val empty: String? = null,
    val list: ListInfo? = null,
)

@Immutable
@Serializable
data class PlaylistError(val message: String, val retryable: Boolean = false)

@Immutable
@Serializable
data class PlaylistSource(val id: String, val label: String)

@Immutable
@Serializable
data class ScanProgress(val checked: Int = 0, val total: Int = 0)

/** What the editor of a playlist starts with, from `playlist.editable`. `playlist.edit` takes the changed fields. */
@Immutable
@Serializable
data class PlaylistEdit(
    val name: String = "",
    val description: String = "",
    /** Whether the playlist adds new videos of the YouTube playlist it was copied from on its own. Null without one. */
    val addNewSourceVideos: Boolean? = null,
    val addVideosToTop: Boolean = false,
    val shuffleByDefault: Boolean = false,
    val audioOnly: Boolean = false,
    val musicMode: Boolean = false,
    val removeWatchedVideos: Boolean = false,
    val removeWatchedVideosElsewhere: Boolean = false,
    /** In percent, null for the global one. */
    val removeWatchedVideosThreshold: Int? = null,
    val globalThreshold: Int = 90,
    /** The name of a glyph, or an object with the `type` `emoji` or `image` and its `value`. */
    val quickBookmarkIcon: JsonElement? = null,
    val customThumbnail: String? = null,
    val defaultThumbnail: String? = null,
)

@Immutable
@Serializable
data class PlaylistEditErrors(val name: String? = null, val description: String? = null)

/** The slice `playlists.save`: the playlists that a video can be saved in. */
@Immutable
@Serializable
data class SaveToPlaylists(val query: String = "", val canSearch: Boolean = false, val playlists: List<PickerPlaylist> = emptyList())

@Immutable
@Serializable
data class PickerPlaylist(
    val id: String,
    val name: String,
    val thumbnail: String? = null,
    val count: String? = null,
    val detail: String? = null,
    val included: Boolean = false,
    val selected: Boolean = false,
    val disabled: Boolean = false,
)

@Serializable
data class SaveVideoInput(val page: String, val video: JsonElement)

/** Names the videos to add: a playlist, the queue, or with [prompt] those that shared code asked for. */
@Serializable
data class AddToPlaylistsInput(
    val page: String,
    val videos: List<JsonElement>? = null,
    val playlistId: String? = null,
    val remotePlaylistId: String? = null,
    val title: String? = null,
    val videoCount: Int? = null,
    val queue: Boolean? = null,
    val prompt: Boolean? = null,
    val defaults: JsonElement? = null,
)

/** The slice `playlists.add`. */
@Immutable
@Serializable
data class AddToPlaylists(
    val title: String = "",
    val loading: Boolean = false,
    val preview: List<VideoPreview> = emptyList(),
    val videoCount: Int = 0,
    val query: String = "",
    val matchVideos: Boolean = false,
    val allowDuplicates: Boolean = false,
    val canAllowDuplicates: Boolean = false,
    val selectedText: String = "",
    val selectedCount: Int = 0,
    val sort: Select = Select(),
    val playlists: List<PickerPlaylist> = emptyList(),
    val newPlaylist: JsonElement? = null,
)

@Immutable
@Serializable
data class VideoPreview(val title: String = "", val author: String? = null, val thumbnail: String? = null)

@Immutable
@Serializable
data class PlaylistName(val id: String, val name: String, val videoCount: Int = 0)

@Immutable
@Serializable
data class CreatePlaylistOptions(val youTube: Boolean = false, val youTubeRefusesVideos: Boolean = false, val copiesSource: Boolean = false)

/** What the editor of a group starts with, from `groups.edit`. The kinds are `subscription` and `playlist`. */
@Immutable
@Serializable
data class GroupEditor(
    val id: String? = null,
    val name: String = "",
    val icon: String? = null,
    val showInAll: Boolean = true,
    val icons: List<String> = emptyList(),
    /** What each icon shows, for screen readers. */
    val iconLabels: Map<String, String> = emptyMap(),
    val items: List<GroupMember> = emptyList(),
)

@Immutable
@Serializable
data class GroupMember(
    val id: String,
    val name: String,
    val thumbnail: String? = null,
    val handle: String? = null,
    /** What the search looks through, null for only the name. */
    val searchText: String? = null,
    val placeholderIcon: String? = null,
    /** Null for channels on YouTube. */
    val platformName: String? = null,
    val platformIcon: String? = null,
    val included: Boolean = false,
)

@Serializable
data class SaveGroup(
    val kind: String,
    val id: String? = null,
    val name: String,
    val icon: String? = null,
    val showInAll: Boolean? = null,
    val addedIds: List<String> = emptyList(),
    val removedIds: List<String> = emptyList(),
    /** Whether a new group is selected. */
    val select: Boolean = false,
)

/** The slice `queue.page`, whose list is named `queue`. */
@Immutable
@Serializable
data class WatchQueue(val count: String = "", val nextTitle: String? = null, val canSave: Boolean = false, val list: ListInfo? = null)

@Serializable
data class ChannelsInput(val page: String, val platform: String? = null, val query: String? = null, val inactiveFor: Int? = null)

/** The slice `channels.page`: the subscribed and followed channels. */
@Immutable
@Serializable
data class SubscribedChannels(
    /** Empty while the user only has YouTube. */
    val platforms: List<PlatformName> = emptyList(),
    val platform: String = "youtube",
    val groups: List<GroupTab> = emptyList(),
    val group: String? = null,
    val canCreateGroup: Boolean = false,
    val count: String = "",
    val query: String = "",
    val search: ChannelSearchField = ChannelSearchField(),
    val sort: Select = Select(),
    /** Channels without uploads for some days. */
    val activity: Select = Select(),
    /** Rows with groups and activity that can be selected, instead of a grid. */
    val isListView: Boolean = false,
    val canReorder: Boolean = false,
    val selection: ChannelSelection = ChannelSelection(),
    val empty: ChannelsEmpty? = null,
    val list: ListInfo? = null,
)

@Immutable
@Serializable
data class ChannelSearchField(
    val placeholder: String = "",
    /** The button that follows the address in the field, null while it holds none. */
    val addLabel: String? = null,
    val adding: Boolean = false,
    val open: Boolean = false,
)

/** [all] is `on`, `mixed` or `off`. Only channels on YouTube have settings. */
@Immutable
@Serializable
data class ChannelSelection(val ids: List<String> = emptyList(), val text: String? = null, val all: String = "off", val hasSettings: Boolean = false, val canUnsubscribe: Boolean = false)

@Immutable
@Serializable
data class ChannelsEmpty(val icon: String, val message: String, val description: String = "", val canImport: Boolean = false)

/** What a row of the subscribed channels shows besides its name. */
@Immutable
@Serializable
data class SubscriptionRow(
    /** `youtube`, `rss` or another platform. */
    val platform: String,
    val platformLabel: IconLabel? = null,
    val groups: RowGroups? = null,
    /** `recent`, `slowing`, `inactive` or `unknown`. */
    val activity: String? = null,
    val lastUpload: String? = null,
    val lastUploadDate: String? = null,
    val error: RowError? = null,
    val selected: Boolean = false,
    val canUnsubscribe: Boolean = false,
)

@Immutable
@Serializable
data class IconLabel(val name: String, val icon: String? = null)

@Immutable
@Serializable
data class RowGroups(val shown: List<IconLabel> = emptyList(), val more: String? = null, val moreNames: String? = null, val none: String? = null)

@Immutable
@Serializable
data class RowError(val text: String, val details: String = "")

/** The slice `notes.page`. */
@Immutable
@Serializable
data class NotesPage(
    val enabled: Boolean = false,
    val total: Int = 0,
    val shownIds: List<String> = emptyList(),
    val query: String = "",
    /** `all`, `notes` or `markers` */
    val type: String = "all",
    /** `newest`, `oldest` or `title` */
    val sort: String = "newest",
    val empty: String = "",
    val list: ListInfo? = null,
)

@Immutable
@Serializable
data class Note(val id: String, val seconds: Double = 0.0, val time: String = "", val text: String = "", val isMarker: Boolean = false, val route: String? = null)

/** The slice `stats.page`. */
@Immutable
@Serializable
data class StatsPage(
    val visible: Boolean = true,
    val hasData: Boolean = false,
    val devices: Select? = null,
    val summaries: List<StatsSummary> = emptyList(),
    val range: Select = Select(),
    val chart: StatsChart? = null,
    val weeks: List<StatsPoint> = emptyList(),
    val sort: Select = Select(),
    val breakdown: StatsBreakdown? = null,
    val canReset: Boolean = false,
    val canReplaceDevice: Boolean = false,
    val canAdjustImported: Boolean = false,
    val asksImportedSpeed: Boolean = false,
)

@Immutable
@Serializable
data class StatsSummary(val label: String, val value: String, val hint: String? = null, val icon: String? = null)

@Immutable
@Serializable
data class StatsChart(val title: String = "", val eyebrow: String = "", val highest: String = "", val points: List<StatsPoint> = emptyList())

@Immutable
@Serializable
data class StatsPoint(
    val key: String,
    val label: String,
    val fullLabel: String,
    val seconds: Double = 0.0,
    val duration: String = "",
    val channels: List<StatsChannel> = emptyList(),
)

@Immutable
@Serializable
data class StatsChannel(val id: String? = null, val name: String, val duration: String = "")

@Immutable
@Serializable
data class StatsBreakdown(
    val total: String = "",
    /** `channels` or `groups` */
    val view: String = "channels",
    val hasGroups: Boolean = false,
    val count: Int = 0,
    val canExpand: Boolean = false,
    val rows: List<StatsRow> = emptyList(),
    val notes: List<String> = emptyList(),
)

@Immutable
@Serializable
data class StatsRow(
    val id: String,
    val name: String,
    val avatar: String? = null,
    val icon: String? = null,
    val groupId: String? = null,
    val route: String? = null,
    val duration: String = "",
    /** From 0 to 1, of the longest row. */
    val share: Float = 0f,
    val detail: String = "",
)

@Immutable
@Serializable
data class ImportedSpeeds(val value: Double, val options: List<SpeedChoice> = emptyList())

@Immutable
@Serializable
data class SpeedChoice(val value: Double, val label: String)

/** What replacing another device's statistics would do, from `stats.replacePreview`. */
@Immutable
@Serializable
data class StatsReplacement(
    val token: String,
    val sourceName: String,
    val sourceTotal: String,
    val currentName: String,
    val currentTotal: String,
    val overlapDays: Int = 0,
    val results: StatsReplacementResults,
)

/** The totals when days that both have count the longer one, or both. */
@Immutable
@Serializable
data class StatsReplacementResults(val max: String, val sum: String)

/** The slice `profiles.list`. */
@Immutable
@Serializable
data class Profiles(val active: String = "", val default: String = "", val description: String = "", val searchable: Boolean = false, val profiles: List<Profile> = emptyList())

@Immutable
@Serializable
data class Profile(
    val id: String,
    val name: String,
    val icon: String? = null,
    val initial: String = "",
    val background: String = "",
    val foreground: String? = null,
    val isMain: Boolean = false,
    /** Whether it keeps its own subscriptions, history and playlists. */
    val separate: Boolean = false,
    val ownSettings: Boolean = false,
    val channels: Int = 0,
)

/** What the editor of a profile starts with, from `profiles.edit`. */
@Immutable
@Serializable
data class ProfileEditor(
    val id: String? = null,
    val name: String = "",
    val background: String = "",
    val icon: ProfileIcon? = null,
    val ownSettings: Boolean = false,
    val separate: Boolean = false,
    val canHaveOwnSettings: Boolean = true,
    val isMain: Boolean = false,
    val isDefault: Boolean = false,
    /** The background that follows the theme. */
    val themeColor: String = "",
    val colors: List<String> = emptyList(),
    val icons: List<ProfileIconChoice> = emptyList(),
    val automaticIcons: AutomaticProfileIcons = AutomaticProfileIcons(),
)

/** [type] is `icon`, `emoji`, `image` with a data URL, or `initial`. */
@Immutable
@Serializable
data class ProfileIcon(val type: String, val value: String? = null)

@Immutable
@Serializable
data class ProfileIconChoice(val icon: String, val name: String, val label: String)

/** What shows until the user picks an icon: before and after the profile has a name. */
@Immutable
@Serializable
data class AutomaticProfileIcons(val unnamed: ProfileIcon? = null, val named: ProfileIcon? = null)

@Serializable
data class SaveProfile(
    val id: String? = null,
    val name: String,
    val background: String,
    val icon: ProfileIcon? = null,
    val ownSettings: Boolean = false,
    val separate: Boolean = false,
)

/** [effect] is a question that has to be answered before it is saved. */
@Serializable
data class SavedProfile(val saved: Boolean = false, val effect: Effect? = null)

@Serializable
data class ProfileChannelsInput(val page: String, val id: String)

/** The slice `profiles.channels`. */
@Immutable
@Serializable
data class ProfileChannels(
    val query: String = "",
    val canRemove: Boolean = false,
    val own: ChannelPicker = ChannelPicker(),
    /** Channels of other profiles, null where the profile can't take them. */
    val others: ChannelPicker? = null,
)

@Immutable
@Serializable
data class ChannelPicker(
    val list: ListInfo? = null,
    val selectedCount: Int = 0,
    val selectedText: String = "",
    val allSelected: Boolean = false,
    val source: String? = null,
    val sources: List<Choice> = emptyList(),
    /** Instead of the usual words when the list is empty. */
    val emptyText: String? = null,
)
