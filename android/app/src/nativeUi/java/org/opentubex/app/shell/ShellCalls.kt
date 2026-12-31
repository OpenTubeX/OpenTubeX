package org.opentubex.app.shell

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.shell.tabs.ReadTab
import org.opentubex.app.shell.tabs.SyncedSession

// Inputs of the methods in src/nativeCore/api/shell.js, and of the core's
// requests to the app.

@Serializable internal class NoInput
@Serializable internal class IdInput(val id: String)
@Serializable internal class UrlInput(val url: String)
@Serializable internal class TextInput(val text: String)
@Serializable internal class ValueInput(val value: String?)
@Serializable internal class NameInput(val name: String)
@Serializable internal class QueryInput(val query: String)
@Serializable internal class TabIdInput(val tabId: String?)
@Serializable internal class PathInput(val path: String, val startTime: Double? = null)
@Serializable internal class RoutesInput(val routes: List<String>)
@Serializable internal data class VisibilityInput(val active: Boolean? = null, val visible: Boolean? = null)
@Serializable internal class LinkInput(val url: String, val tabId: String?, val title: String? = null, val newTab: Boolean = false, val makeActive: Boolean = true)
@Serializable internal class MovePinInput(val kind: String, val id: String, val index: Int)
@Serializable internal class BackgroundPageInput(val route: String, val isUnloaded: Boolean)
@Serializable internal class AvatarInput(val route: String, val avatar: String)
@Serializable internal class SearchedTab(val id: String, val title: String, val route: String)
@Serializable internal class TabSearchInput(val query: String, val tabs: List<SearchedTab>)
@Serializable internal class SendTabInput(val tabId: String, val deviceId: String)
@Serializable internal class SessionInput(val key: String, val tabId: String? = null)
@Serializable internal class SearchInput(val query: String, val entryId: String? = null, val tabId: String? = null, val previewTitle: String? = null, val previewAvatar: String? = null)
@Serializable internal class RerunSearchInput(val tabId: String, val route: String)
@Serializable internal class LinksInput(val links: List<JsonElement>, val action: String)
@Serializable internal class SharedVideoInput(val videoId: String, val action: String)
@Serializable internal class SharedLink(val url: String, val videoId: String = "")
@Serializable internal class QuickSettingInput(val id: String, val value: JsonElement)
@Serializable internal class QuickSettingsPage(val path: String, val isPhoneWidth: Boolean)
@Serializable internal class ChannelCountInput(val count: Int)
@Serializable internal class AppearanceInput(val isDark: Boolean, val isSystemDark: Boolean)
@Serializable internal class ScreenInput(val watchPageColumns: Int)
@Serializable internal class PaletteInput(val route: String, val phoneLayout: Boolean, val tabletLayout: Boolean, val hardwareKeyboardAttached: Boolean)
@Serializable internal class PaletteSearchInput(val query: String, val videos: Boolean)
@Serializable internal class PaletteRowsInput(val start: Int)
@Serializable internal class ToastActionInput(val id: Long, val button: Int? = null)
@Serializable internal class ToastIdInput(val id: Long)
@Serializable internal class PlatformsInput(val ids: List<String>)
@Serializable internal class SettingsWindowInput(val isOpen: Boolean, val view: String?, val showsSync: Boolean)

@Serializable internal class CoreHistoryEntry(val route: String, val title: String, val titlePending: Boolean)

@Serializable
internal class CoreTab(
    val id: String,
    val title: String,
    val isPinned: Boolean,
    val isIncognito: Boolean,
    val isPlaying: Boolean,
    val isUnloaded: Boolean,
    val isLoading: Boolean,
    val loadState: String,
    val mountRevision: Int,
    val placementOpenerTabId: String?,
    val history: List<CoreHistoryEntry>,
    val historyIndex: Int,
)

@Serializable
internal class CoreTabs(
    val tabs: List<CoreTab>,
    val closedTabs: List<CoreTab>,
    val activeTabId: String,
    val presentedTabId: String,
    val selectionRevision: Int,
    val syncSessions: List<SyncedSession>,
)

/** What the core keeps for the WebView interface. */
@Serializable
internal class CoreSavedTabs(
    val tabs: List<CoreTab>,
    /** Oldest first. */
    val closedTabs: List<CoreTab>,
    val activeTabId: String,
    val selectionRevision: Int,
    val syncSessionId: String,
    val updatedAt: Long,
)

@Serializable internal class CoreRequest(val id: Long, val kind: String, val data: JsonElement)
@Serializable internal class CoreResponse(val id: Long, val result: JsonElement? = null, val error: String? = null)

@Serializable
internal class OpenPageRequest(
    val route: String? = null,
    val title: String? = null,
    val tabId: String? = null,
    val newTab: Boolean = false,
    val makeActive: Boolean = true,
    val lazyLoad: Boolean = false,
    val incognito: Boolean = false,
    val replace: Boolean = false,
    val replacesPath: String? = null,
)

@Serializable internal class HistoryRequest(val tabId: String? = null, val offset: Int)
/** @param untitledRoute only for a tab that still shows this page without a title */
@Serializable internal class TabTitleRequest(val tabId: String, val title: String, val untitledRoute: String? = null)
@Serializable internal class TabRouteInput(val tabId: String, val route: String)
@Serializable internal class ApplySyncRequest(val session: SyncedSession, val readTabs: List<ReadTab>? = null)
@Serializable internal class OpenSessionRequest(val session: SyncedSession)
@Serializable internal class SettingsRequest(val view: String? = null, val section: String? = null, val subpage: String? = null, val match: JsonElement? = null)

@Serializable
internal class SettingsWindowEvent(
    val isOpen: Boolean = false,
    val view: String? = null,
    val returnsToSettings: Boolean = false,
    val section: String? = null,
    val subpage: String? = null,
)

@Serializable internal class OverlayEvent(val name: String, val isOpen: Boolean)

@Serializable
internal class ToastButtonEvent(val label: String, val icon: String? = null, val primary: Boolean = false)

@Serializable
internal class ToastEvent(
    val id: Long,
    val message: String,
    val time: Long? = null,
    val hasAction: Boolean = false,
    val image: String? = null,
    val avatar: Boolean = false,
    val icon: String? = null,
    val buttons: List<ToastButtonEvent> = emptyList(),
    val verticalButtons: Boolean = false,
    val dismissible: Boolean = true,
    val dismissOnAction: Boolean = true,
)

@Serializable internal class ToastMessageEvent(val id: Long, val message: String)
@Serializable internal class ShortcutRequest(val shortcut: String)
@Serializable internal class WindowEventInput(val name: String)
