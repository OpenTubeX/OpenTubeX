package org.opentubex.app.settings

import androidx.compose.runtime.Composable
import org.opentubex.app.core.Core
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.shell.Route

// What the tree only names: rows, tabs and pages that need more than a common control.

internal typealias RowView = @Composable (SettingsRow) -> Unit
internal typealias RowAction = suspend (SettingsScope) -> Unit
internal typealias TabView = @Composable (SettingsTree.Tab, Float) -> List<PageItem>

/** A page that arranges itself, by the ID of its subpage. [titleKey] is only for those that the tree has no entry for. */
internal class CustomSubpage(val titleKey: String? = null, val icon: String? = null, val content: @Composable (OpenSubpage) -> Unit)

internal val CustomRows: Map<String, RowView> = mapOf(
    "translationModelsKeptLoaded" to { TranslationModelsRow(it) },
    "downloadTranslationLanguage" to { DownloadLanguageRow(it) },
    "commentTranslationIgnoredLanguages" to { IgnoredLanguagesRow(it) },
    "themeAndColors" to { ThemeEntryRow(it) },
    "screenshotFilenamePattern:text" to { FileNamePreview("screenshotFilenamePattern", "settings.previewScreenshotName") },
    "thumbnailFilenamePattern:text" to { FileNamePreview("thumbnailFilenamePattern", "settings.previewThumbnailName") },
    "sponsorBlockColorPalette" to { ColorPaletteRow(it) },
    "sponsorBlockGeneratedUserId" to { GeneratedUserIdRow(it) },
    "historyRetentionDays" to { RetentionRow(it) },
    "searchHistoryRetentionDays" to { RetentionRow(it) },
    "newPassword" to { NewPasswordRow(it) },
    "batteryExemption" to { BatteryExemptionRow(it) },
    "youTubeBridge" to { YouTubeBridgeRow(it) },
    "appLockEnabled" to { AppLockRow(it) },
    "appLockTimeout" to { AppLockTimeoutRow(it) },
    "syncServerSharedTabs" to { SharedTabsRow(it) },
    "youTubeAccountSyncPlaylists" to { PlaylistSyncRow(it) },
    "youTubeWatchHistoryActive" to { RemoteHistoryRow(it) },
    "defaultInvidiousInstance" to { InvidiousInstanceRow(it) },
    "invidiousInstanceCredentials" to { InvidiousUserRow(it) },
    "invidiousInstancePassword" to { InvidiousPasswordRow(it) },
    "defaultInstanceText" to { DefaultInstanceText() },
    "setDefaultInstance" to { ActionsRow(it) },
    "copyDiagnosticReport" to { ActionsRow(it) },
    "returnYouTubeDislikesUrl" to { DislikeServerRow(it) },
    "yatteePassword" to { StoredPasswordRow(it) },
    "testYatteeConnection" to { YatteeTestRow(it) },
    "proxyPassword" to { StoredPasswordRow(it) },
    "proxyTestHint" to { ProxyTestHint(it) },
    "testProxy" to { ProxyTestRow(it) },
    "updateYtDlp" to { UpdateYtDlpRow(it) },
    "createYouTubeSession" to { YouTubeSessionRow(it) },
    "ytDlpPlaybackCookiesPath" to { CookieFileRow(it) },
)

internal val CustomControls: Map<String, RowView> = mapOf(
    "tags" to { TagsRow(it) },
    "channel-tags" to { TagsRow(it) },
    "sponsorblock-category" to { SegmentCategoryRow(it) },
    "tool-status" to { ToolStatusRow(it) },
    "account-profiles" to { AccountRow(it) },
    "button-group" to { AccountActionsRow(it) },
    "data-transfer-tile" to { DataTiles(it) },
    "data-transfer" to { DataTransferRow(it) },
    "storage-chart" to { StorageChartRow() },
    "storage-item" to { StorageItemRow(it) },
)

/** What the buttons of rows do that open no subpage of their own. */
internal val RowActions: Map<String, RowAction> = mapOf(
    "toastPosition:button" to { tell("settings.showTestToast") },
    "commentReplyNotifications:button" to { it.place.dialog = OpenSubpage("watched-comments") },
    "useQuickPlaybackSpeedBar:button" to { it.place.openSubpage("quick-playback-speed") },
    "screenshotFolderPath" to { scope -> scope.files.folder()?.let { Settings.update("screenshotFolderPath", it) } },
    "enableTimestampNotes:link" to { it.host.open(Route("/notes")) },
    "openProfileManager" to { it.place.openView(SettingsView.Profiles) },
    "importOpml" to { scope -> scope.files.open()?.let { tell("settings.importOpml", it) } },
    "exportOpml" to { it.files.save(Core.call("settings.exportOpml")) },
    "importChannelPlaybackSpeeds" to { scope -> scope.files.open()?.let { tell("settings.importChannelSpeeds", it) } },
    "openDownloads" to { it.place.openView(SettingsView.Downloads) },
    "removePassword" to { removePassword() },
    "youTubeSignIn" to { it.place.dialog = OpenSubpage("sign-in", "youtube") },
    "twitchSignIn" to { it.place.dialog = OpenSubpage("sign-in", "twitch") },
    "odyseeSignIn" to { it.place.dialog = OpenSubpage("sign-in", "odysee") },
    "setDefaultInstance" to { tell("settings.setDefaultInvidiousInstance") },
    "clearDefaultInstance" to { tell("settings.clearDefaultInvidiousInstance") },
    "copyDiagnosticReport" to {
        it.files.copy(t("Settings.Diagnostics.Report File"), Core.call("settings.diagnosticReport"))
        it.overlays.toast(t("Settings.Diagnostics.Report Copied"), "copy")
    },
    "saveDiagnosticReport" to { it.files.save(Core.call("settings.saveDiagnosticReport")) },
    "clearDiagnosticLog" to { tell("settings.clearDiagnosticLog") },
)

/** Tabs that put their items together themselves, by category and tab. */
internal val CustomTabs: Map<String, TabView> = mapOf(
    "playback/captions" to { tab, _ -> captionItems(tab) },
    "sync/sync" to { tab, _ -> syncItems(tab) },
)

internal val CustomSubpages: Map<String, CustomSubpage> = mapOf(
    "theme" to CustomSubpage { ThemeGalleryPage() },
    "custom-theme" to CustomSubpage("Settings.Theme Settings.Custom Theme.Custom Theme Creator", "palette") { ThemeEditorPage(it.argument) },
    "discover-themes" to CustomSubpage("Theme Discovery.Discover Themes", "magnifying-glass") { ThemeDiscoveryPage() },
    "app-icon" to CustomSubpage { AppIconPage() },
    "customize-navigation" to CustomSubpage { NavigationCustomizer(it) },
    "customize-watch-page" to CustomSubpage { WatchPageCustomizer() },
    "customize-quick-settings" to CustomSubpage { QuickSettingsCustomizer() },
    "customize-player" to CustomSubpage { PlayerCustomizer(it) },
    "customize-subscription-tabs" to CustomSubpage { SubscriptionTabsCustomizer() },
    "quick-playback-speed" to CustomSubpage { QuickSpeedsPage() },
    "rss-feeds" to CustomSubpage { FeedsPage() },
    "subscription-channel-settings" to CustomSubpage { SubscriptionChannelsPage() },
    "saved-channels" to CustomSubpage { SavedChannelsPage() },
    "download-templates" to CustomSubpage { DownloadTemplatesPage() },
    "automatic-downloads" to CustomSubpage { AutomaticDownloadsPage() },
    "export-backup" to CustomSubpage { ExportBackupPage() },
    "import-backup" to CustomSubpage { ImportBackupPage(it) },
    "import-takeout" to CustomSubpage { ImportTakeoutPage(it) },
) + PlayerPartPages

/** The last part of a section, which shows while a setting is on. */
internal class SectionFooter(val setting: String, val content: @Composable () -> Unit)

internal val SectionFooters: Map<String, SectionFooter> = mapOf("ai-slop-list" to SectionFooter("useAiSlopList") { AiSlopFooter() })

/** Dialogs that buttons of the pages open, by the name in [SettingsPlace.dialog]. */
internal val SettingsDialogs: Map<String, @Composable (OpenSubpage, onClosed: () -> Unit) -> Unit> = mapOf(
    "watched-comments" to { _, onClosed -> WatchedCommentsDialog(onClosed) },
    "podcasts" to { _, onClosed -> PodcastsDialog(onClosed) },
    "rsshub" to { _, onClosed -> RssHubDialog(onClosed) },
    "sign-in" to { dialog, onClosed -> SignInDialog(dialog.argument.orEmpty(), onClosed) },
)

/** The buttons and tiles that share the row of another. */
internal val SharedActions = mapOf("completeBackup" to listOf("youtubeTakeout"), "setDefaultInstance" to listOf("clearDefaultInstance"), "copyDiagnosticReport" to listOf("saveDiagnosticReport", "clearDiagnosticLog"))

/** Conditions that only the app can check. The form for a new password and buttons side by side are one row, where the tree has one for each part. */
internal fun isShown(row: SettingsRow): Boolean = when (row.id) {
    "confirmPassword", "settingsPassword" -> false
    "newPassword" -> !Settings.get("settingsPassword", false)
    "removePassword" -> Settings.get("settingsPassword", false)
    else -> SharedActions.values.none { row.id in it }
}

/** The rows that searches can lead to although another one shows them. */
internal val SharedRows = mapOf("settingsPassword" to "newPassword", "confirmPassword" to "newPassword", "syncUsername" to "sign in", "syncServerUrl" to "sign in", "syncPassword" to "sign in", "syncPrivacyPassphrase" to "sign in") +
    SharedActions.flatMap { (first, others) -> others.map { it to first } }
