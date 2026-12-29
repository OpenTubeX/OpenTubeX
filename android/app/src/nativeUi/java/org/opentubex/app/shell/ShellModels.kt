package org.opentubex.app.shell

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import org.opentubex.app.settings.SettingsTree

// What src/nativeCore/shell sends. Every field has a default, so that a screen
// can draw its frame before the first value arrives.

@Serializable
data class NavigationItem(val id: String, val labelKey: String, val icon: String)

@Serializable
data class NavigationPin(
    val id: String,
    val name: String = "",
    val route: String,
    val icon: String? = null,
    val emoji: String? = null,
    val image: String? = null,
    /** Whether the subscriptions show this group. */
    val selected: Boolean = false,
)

enum class PinKind(val id: String) { Playlists("playlists"), Groups("groups"), Channels("channels") }

@Serializable
data class NavigationState(
    val items: List<NavigationItem> = emptyList(),
    val playlists: List<NavigationPin> = emptyList(),
    val groups: List<NavigationPin> = emptyList(),
    val channels: List<NavigationPin> = emptyList(),
) {
    val hasPins get() = playlists.isNotEmpty() || groups.isNotEmpty() || channels.isNotEmpty()
    fun pins(kind: PinKind) = when (kind) {
        PinKind.Playlists -> playlists
        PinKind.Groups -> groups
        PinKind.Channels -> channels
    }
}

@Serializable
data class RailChannels(val total: Int = 0, val channels: List<NavigationPin> = emptyList())

@Serializable
data class ShellProfile(
    val id: String = "",
    val name: String = "",
    val initial: String = "",
    /** A hex color, or `var(--token)` of the theme. */
    val background: String = "",
    val foreground: String = "",
    val image: String? = null,
    val icon: String? = null,
    val emoji: String? = null,
    val isSeparate: Boolean = false,
    val hasOwnSettings: Boolean = false,
)

@Serializable
data class ShellProfiles(val activeId: String = "", val searchable: Boolean = false, val profiles: List<ShellProfile> = emptyList())

@Serializable
data class ManualSync(val label: String = "")

@Serializable
data class ShellStatus(
    val syncing: Boolean = false,
    val syncLabel: String = "",
    /** Set while sync has to be started by hand. */
    val manualSync: ManualSync? = null,
    /** `online`, `offline`, or `restored` for a moment after the connection came back. */
    val connection: String = "online",
    val networkAvailable: Boolean = true,
    val profile: ShellProfile = ShellProfile(),
    val canSendTabs: Boolean = false,
)

@Serializable
/** [arrivals] counts the times that unread notifications came in. */
data class UnreadCount(val count: Int = 0, val unread: Int = 0, val arrivals: Int = 0)

@Serializable
data class NotificationEntry(
    val id: String,
    val icon: String = "bell",
    val title: String = "",
    val body: String = "",
    val time: String = "",
    val read: Boolean = false,
    val thumbnail: String? = null,
    val progress: Float = 0f,
    /** The page that it opens, for its menu. */
    val url: String? = null,
    /** The name of that page, as far as the notification tells it. */
    val pageTitle: String? = null,
)

@Serializable
data class TabDetails(
    val id: String,
    val icon: String? = null,
    val avatar: String? = null,
    /** The page that the avatar belongs to. */
    val subject: String? = null,
    val thumbnail: String? = null,
    val hasLink: Boolean = false,
    /** Whether another device can open what the tab plays. */
    val playsVideo: Boolean = false,
)

@Serializable
data class DeviceTab(
    val id: String,
    val title: String = "",
    val route: String = "/",
    val icon: String? = null,
    val avatar: String? = null,
    val thumbnail: String? = null,
    val isPinned: Boolean = false,
)

@Serializable
data class DeviceSession(val key: String, val label: String, val icon: String, val tabs: List<DeviceTab> = emptyList())

@Serializable
data class SyncDevice(val id: String, val name: String, val icon: String)

@Serializable
data class SearchRow(val id: String, val query: String, val text: String, val icon: String, val label: String)

@Serializable
data class SearchField(val hasFilters: Boolean = false, val placeholder: String = "")

@Serializable
data class SearchPreview(
    /** Several links by their type, instead of what one leads to. */
    val groups: List<LinkGroup> = emptyList(),
    /** Whether all of them together can open in new tabs. */
    val openAll: Boolean = false,
    val videoId: String? = null,
    val thumbnail: String? = null,
    val avatar: String? = null,
    val title: String? = null,
    val details: String = "",
    /** With the regular length of the video, see `Badge.regular`. */
    val regularDetails: String? = null,
)

@Serializable
data class LinkGroup(val type: String, val label: String, val links: List<JsonElement>, val thumbnails: List<String?> = emptyList(), val actions: List<LinkAction>)

@Serializable
data class LinkAction(val id: String, val label: String, val icon: String)

@Serializable
data class SettingOption(val value: JsonElement = JsonNull, val name: String = "", val icon: String? = null, val color: String? = null, val group: String? = null)

@Serializable
internal data class QuickSetting(
    val id: String,
    val label: String = "",
    val icon: String? = null,
    val tooltip: String? = null,
    /** `toggle`, `select` or `slider`. */
    val control: String = "toggle",
    val value: JsonElement = JsonNull,
    val disabled: Boolean = false,
    val options: List<SettingOption> = emptyList(),
    val min: Float = 0f,
    val max: Float = 1f,
    val step: Float = 1f,
    val unit: String = "",
    /** The values of a toggle for a setting that is no boolean. */
    val offValue: JsonElement? = null,
    val onValue: JsonElement? = null,
    /** Shares its row with a neighbor. */
    val isPaired: Boolean = false,
    val marks: QuickSettingMarks? = null,
)

/** What is special about the value of a setting. */
@Serializable
internal data class QuickSettingMarks(
    /** It is not the default one. */
    val changed: Boolean = false,
    /** Whether it syncs, or null while it cannot. */
    val synced: Boolean? = null,
    /** The profile that has a value of its own. */
    val profile: String? = null,
    val performanceImpact: SettingsTree.PerformanceImpact? = null,
    /** The previous release does not have the setting. */
    val isNew: Boolean = false,
)

@Serializable
internal data class QuickSettingSection(val id: String, val label: String, val icon: String? = null, val settings: List<QuickSetting> = emptyList())

@Serializable
data class HighlightedText(val text: String, val highlighted: Boolean = false)

@Serializable
data class PaletteRow(
    val id: String,
    val label: List<HighlightedText> = emptyList(),
    val group: String = "",
    val detail: String = "",
    val icon: String? = null,
    val image: String? = null,
    val profile: String? = null,
    val shortcut: String = "",
    val isEnabled: Boolean = true,
)

@Serializable
data class PaletteResult(val total: Int = 0, val label: String = "", val rows: List<PaletteRow> = emptyList())

@Serializable
data class ReleaseNote(val type: String, val html: String = "", val level: Int = 0, val url: String = "", val label: String = "", val alert: String? = null)

@Serializable
data class UpdateProgress(val state: String = "", val percent: Int = 0)

@Serializable
data class UpdatePrompt(
    val title: String = "",
    val blocks: List<ReleaseNote> = emptyList(),
    /** The store or updater that installs updates of this app. */
    val updater: String? = null,
    val canInstall: Boolean = false,
    val progress: UpdateProgress? = null,
)

@Serializable
data class PromptOption(val value: String, val label: String, val icon: String? = null, val primary: Boolean = false, val destructive: Boolean = false)

@Serializable
data class CorePrompt(val title: String = "", val message: String = "", val options: List<PromptOption> = emptyList(), val buttons: List<PromptOption> = emptyList())

@Serializable
data class WellbeingState(val prompt: CorePrompt? = null)

@Serializable
data class TutorialPlatform(val id: String, val name: String, val icon: String? = null, val isEnabled: Boolean = false)

@Serializable
data class TutorialState(val profileDescription: String = "", val supportsPlatforms: Boolean = false, val platforms: List<TutorialPlatform> = emptyList())
