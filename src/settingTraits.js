// @ts-check

/**
 * What sets a setting apart from the others. A setting without traits can
 * differ between profiles, and exports, backups and settings sync include it.
 * The defaults are in `settingsDefaults.js`.
 * @typedef {object} SettingTraits
 * @property {true} [secret] A password, key or account token. It is encrypted
 *   at rest where the system can hold the key, and never transferable.
 * @property {false} [transferable] Never leaves this device: exports, backups
 *   and sync leave it out, and every profile shares it.
 * @property {true} [sharedOnly] The same in every profile.
 * @property {true} [deviceLocal] Describes this device, so each device keeps
 *   its own value instead of syncing it. Exports and backups keep it.
 * @property {false} [sync] Settings sync leaves it out for another reason.
 *   Exports and backups keep it.
 * @property {'syncServerSyncProfiles' | 'syncServerSyncPlaylists' | 'syncServerSyncSubscriptions'} [requires]
 *   Syncs only while this sync option is on too.
 * @property {'syncServerSyncSubscriptions'} [syncsWith] Syncs with this sync
 *   option instead of the Settings option.
 */

/** @type {Readonly<Record<string, Readonly<SettingTraits>>>} */
export const SETTING_TRAITS = Object.freeze({
  // Passwords, keys and account tokens
  youTubeAccount: { secret: true },
  proxyPassword: { secret: true },
  syncServerToken: { secret: true },
  syncServerPrivacyKey: { secret: true },
  yatteePassword: { secret: true },
  invidiousInstanceCredentials: { secret: true },
  twitchAccount: { secret: true },
  odyseeAccount: { secret: true },

  // Which profile's own settings show and the shared values they replace,
  // see `profileSettingsState` in the settings store.
  profileSettingsState: { transferable: false },
  // Local migration bookkeeping is not a user preference.
  historyWatchedStatusMigrated: { transferable: false },
  channelSettingsSyncMigration: { transferable: false },
  controlBarButtonsMigration: { transferable: false },
  navigationTwitchMigration: { transferable: false },
  navigationNotesMigration: { transferable: false },
  // Backup locations and schedules belong to this device.
  scheduledBackupEnabled: { transferable: false },
  scheduledBackupFolderPath: { transferable: false },
  scheduledBackupInterval: { transferable: false },
  scheduledBackupKeepCount: { transferable: false },
  scheduledBackupStatus: { transferable: false },
  // It names the language models downloaded on this device, and its memory.
  translationModelsKeptLoaded: { transferable: false },
  // Installed fonts are specific to the current operating system.
  appFont: { transferable: false },
  // Diagnostic logging is for troubleshooting this device.
  diagnosticLogging: { transferable: false },
  // Media servers depend on the current internet connection.
  alwaysUseBackupMediaServer: { transferable: false },
  // Proxies, external players and software, and paths depend on
  // process.env.IS_ELECTRON and on this device.
  useProxy: { transferable: false },
  proxyProtocol: { transferable: false },
  proxyHostname: { transferable: false },
  proxyPort: { transferable: false },
  proxyUsername: { transferable: false },
  videoIpBlockScriptPath: { transferable: false },
  externalPlayer: { transferable: false },
  externalPlayerExecutable: { transferable: false },
  // Approved in a native dialog on this device.
  externalPlayerApprovedArgs: { transferable: false },
  externalPlayerIgnoreWarnings: { transferable: false },
  externalPlayerIgnoreDefaultArgs: { transferable: false },
  externalPlayerCustomArgs: { transferable: false },
  showAddedExternalPlayerCustomArgs: { transferable: false },
  videoPlaybackEngine: { transferable: false },
  playbackEngineFallback: { transferable: false },
  ytDlpSource: { transferable: false },
  ytDlpChannel: { transferable: false },
  ytDlpPath: { transferable: false },
  ytDlpPlaybackAuthMode: { transferable: false },
  ytDlpPlaybackCookiesPath: { transferable: false },
  ytDlpPlaybackCookiesBrowser: { transferable: false },
  ytDlpPlaybackCookiesBrowserProfile: { transferable: false },
  ytDlpCookieUses: { transferable: false },
  ytDlpPlaybackCacheMaxEntrySize: { transferable: false },
  ytDlpFfmpegSource: { transferable: false },
  ytDlpFfmpegPath: { transferable: false },
  externalSoftwareUpdateMode: { transferable: false },
  ytDlpDownloadFolderPath: { transferable: false },
  // Picked in a native dialog on this device.
  ytDlpTemplateDownloadFolders: { transferable: false },
  ytDlpDownloadCustomArgs: { transferable: false },
  // Templates carry yt-dlp arguments and output paths, like the two above.
  ytDlpDownloadTemplates: { transferable: false },
  // It can name a custom template, which only exists here.
  ytDlpSelectedTemplate: { transferable: false },
  // The YouTube account is signed in on this device only.
  youTubeAccountSyncSubscriptions: { transferable: false },
  youTubeAccountSyncPlaylists: { transferable: false },
  youTubeAccountSyncState: { transferable: false },
  youTubeAccountWatchHistory: { transferable: false },
  youTubeAccountLoadRatings: { transferable: false },
  youTubeAccountReplyNotifications: { transferable: false },
  youTubeAccountPlayback: { transferable: false },
  // So are the Twitch and Odysee accounts.
  twitchAccountSyncFollows: { transferable: false },
  twitchAccountEarnChannelPoints: { transferable: false },
  twitchAccountSyncState: { transferable: false },
  odyseeAccountSyncFollows: { transferable: false },
  odyseeAccountSyncState: { transferable: false },
  // Scrolling, the tray and the app icon depend on this device.
  disableSmoothScrolling: { transferable: false },
  useTrayIcon: { transferable: false },
  trayIconPreset: { transferable: false },
  appIconPreset: { transferable: false },
  hideToTrayOnClose: { transferable: false },
  hideToTrayOnMinimize: { transferable: false },
  // It locks the settings of this device.
  settingsPassword: { transferable: false },
  // Folders on this device, and a former setting that chose one
  screenshotAskPath: { transferable: false },
  screenshotFolderPath: { transferable: false },
  thumbnailFolderPath: { transferable: false },
  // The sync account and its state on this device
  syncServerEnabled: { transferable: false },
  syncServerUrl: { transferable: false },
  syncServerUsername: { transferable: false },
  syncServerDeviceId: { transferable: false },
  syncServerDeviceName: { transferable: false },
  syncServerWatchStatsReset: { transferable: false },
  syncServerScopedWatchStatsResets: { transferable: false },
  syncServerPrivacyMode: { transferable: false },
  syncServerPrivacySalt: { transferable: false },
  syncServerAutoSync: { transferable: false },
  syncServerResumeAutoSync: { transferable: false },
  syncServerSyncSubscriptions: { transferable: false },
  syncServerSyncPlaylists: { transferable: false },
  syncServerSyncHistory: { transferable: false },
  syncServerSyncWatchStats: { transferable: false },
  syncServerSyncLiveReminders: { transferable: false },
  syncServerSyncNotifications: { transferable: false },
  syncServerSyncSearchHistory: { transferable: false },
  syncServerSyncCommentPins: { transferable: false },
  syncServerSyncProfiles: { transferable: false },
  syncServerSyncSessions: { transferable: false },
  syncServerSharedTabs: { transferable: false },
  syncServerSyncSettings: { transferable: false },
  syncServerSettingsExcluded: { transferable: false },
  syncServerSettingUpdatedAt: { transferable: false },
  syncServerLastSyncAt: { transferable: false },
  syncServerExpiredSession: { transferable: false },
  syncServerTokenRotation: { transferable: false },
  syncServerSnapshot: { transferable: false },
  syncServerActivityClearedThrough: { transferable: false },
  // Which new settings no longer show their dot on this device
  seenNewSettings: { transferable: false },
  // Seen marks sync with the history.
  subscriptionSeenVideos: { transferable: false },
  subscriptionSeenPosts: { transferable: false },
  rssFeedSeenItems: { transferable: false },
  // Depend on process.env.SUPPORTS_LOCAL_API
  backendFallback: { transferable: false },
  backendPreference: { transferable: false },
  proxyVideos: { transferable: false },
  // Server credentials belong to this device.
  yatteeServerUrl: { transferable: false },
  yatteeUsername: { transferable: false },
  yatteeProxyVideos: { transferable: false },

  // The settings below stay the same in every profile. They describe this
  // device, the app's windows or background work rather than how a profile
  // browses, or they hold data the profiles share, which a profile's own
  // settings must not change for the others.

  // App startup, windows and memory
  // Every profile is synced or none, see `requires`.
  defaultProfile: { sharedOnly: true, requires: 'syncServerSyncProfiles' },
  // Updating is tied to the installed application and operating system.
  checkForUpdates: { sharedOnly: true, deviceLocal: true },
  internetConnectivityChecks: { sharedOnly: true },
  startupBehavior: { sharedOnly: true },
  customTitleBar: { sharedOnly: true, deviceLocal: true },
  confirmCloseApp: { sharedOnly: true },
  confirmCloseWindowWithMultipleTabs: { sharedOnly: true },
  confirmQuitWithRunningDownloads: { sharedOnly: true },
  closeWindowWithLastTab: { sharedOnly: true },
  openDeepLinksInNewWindow: { sharedOnly: true },
  autoUnloadTabs: { sharedOnly: true, deviceLocal: true },
  autoUnloadMemoryThreshold: { sharedOnly: true, deviceLocal: true },
  autoUnloadTabPercentage: { sharedOnly: true, deviceLocal: true },
  // Window coordinates are only valid for the display they were saved on.
  scrollMiniPlayerSavedRect: { sharedOnly: true, deviceLocal: true },
  crossTabMiniPlayerSavedRect: { sharedOnly: true, deviceLocal: true },
  // The main process reads these when it opens a window, before a profile is
  // active, and its zoom commands change the shared scale.
  hideStartupSplash: { sharedOnly: true },
  uiScale: { sharedOnly: true, deviceLocal: true },
  // The side bar button saves whether the side bar is expanded, so it
  // follows the window's last state.
  expandSideBar: { sharedOnly: true, deviceLocal: true },
  // The main process applies these to every window, or reads them for its
  // own menus, tabs and downloads.
  contextMenuSearchEngines: { sharedOnly: true },
  keyboardShortcuts: { sharedOnly: true },
  tabCloseFocus: { sharedOnly: true },
  newTabPosition: { sharedOnly: true },
  switchToNewTabs: { sharedOnly: true },
  rememberTabNavigationHistory: { sharedOnly: true, deviceLocal: true },
  // Whether windows keep more than one tab
  enableMobileTabs: { sharedOnly: true, deviceLocal: true },
  tvLayout: { sharedOnly: true, deviceLocal: true },
  currentLocale: { sharedOnly: true },
  useAITranslationCompletions: { sharedOnly: true },
  enableDownloads: { sharedOnly: true },
  showSkipSilenceButton: { sharedOnly: true },
  enableSkipSilenceByDefault: { sharedOnly: true },
  showTaskbarMediaButtons: { sharedOnly: true, deviceLocal: true },
  // Notifications, background refreshes and downloads run for every profile.
  notificationMode: { sharedOnly: true, deviceLocal: true },
  enableUploadNotifications: { sharedOnly: true, deviceLocal: true },
  inactiveChannelNotificationDays: { sharedOnly: true, deviceLocal: true },
  commentReplyNotifications: { sharedOnly: true },
  twitchLiveNotifications: { sharedOnly: true, deviceLocal: true },
  // This device plays the streams, so another one keeps its own choice.
  twitchAutoplayLiveChannels: { sharedOnly: true, deviceLocal: true },
  // Hides the followed channels of other platforms from the refreshes and
  // notifications above, so it's shared like the channels themselves.
  disabledPlatforms: { sharedOnly: true },
  enableClosedAppSubscriptionRefresh: { sharedOnly: true, deviceLocal: true },
  // The index is one for all profiles
  indexSubscribedChannels: { sharedOnly: true, deviceLocal: true },
  saveChannelData: { sharedOnly: true, deviceLocal: true },
  ytDlpMaxConcurrentDownloads: { sharedOnly: true },
  ytDlpDownloadBandwidthLimit: { sharedOnly: true },
  ytDlpDownloadOnlyOnUnmeteredNetworks: { sharedOnly: true },
  // Each device downloads on its own, and its rules can name custom templates
  // that stay on that device. Backups keep the rules for the same device.
  ytDlpAutomaticDownloadRules: { sharedOnly: true, deviceLocal: true },
  ytDlpAutomaticDownloadConditions: { sharedOnly: true },
  // Removes downloads from the list that all profiles share
  deleteListenedEpisodeDownloads: { sharedOnly: true },
  deleteWatchedVideoDownloads: { sharedOnly: true },
  // Retention deletes the history and searches that other profiles may share,
  // and the video metadata history, which the main process also records, is
  // one for all profiles.
  historyRetentionDays: { sharedOnly: true },
  searchHistoryRetentionDays: { sharedOnly: true },
  enableVideoMetadataCache: { sharedOnly: true },
  trackRemovedVideos: { sharedOnly: true },
  removedVideoNotifications: { sharedOnly: true },
  removedVideoRetentionDays: { sharedOnly: true },
  removedVideoCheckIntervalHours: { sharedOnly: true },
  // Identities and drafts
  sponsorBlockUserId: { sharedOnly: true },
  sponsorBlockGeneratedUserId: { sharedOnly: true },
  sponsorBlockDraftSegmentsByVideoId: { sharedOnly: true },
  // The Invidious credentials are saved for the shared instance.
  defaultInvidiousInstance: { sharedOnly: true },
  // Data kept with the settings
  channelsHidden: { sharedOnly: true },
  videosHidden: { sharedOnly: true },
  forbiddenTitles: { sharedOnly: true },
  sponsorBlockChannelWhitelist: { sharedOnly: true },
  // Followed like subscriptions, so they sync with them.
  followedRssFeeds: { sharedOnly: true, syncsWith: 'syncServerSyncSubscriptions' },
  followedChannels: { sharedOnly: true, syncsWith: 'syncServerSyncSubscriptions' },
  // Groups and the channel order name the followed channels and feeds, which stay
  // on this device while subscriptions don't sync.
  subscriptionGroups: { sharedOnly: true, requires: 'syncServerSyncSubscriptions' },
  pinnedSubscriptionGroupIds: { sharedOnly: true, requires: 'syncServerSyncSubscriptions' },
  subscribedChannelsCustomOrder: { sharedOnly: true, requires: 'syncServerSyncSubscriptions' },
  timestampNotes: { sharedOnly: true },
  pinnedChannels: { sharedOnly: true },
  // Automatic metadata refreshes must not compete with user pin edits.
  pinnedChannelMetadata: { sharedOnly: true, sync: false },
  // Pins and groups name playlist IDs that only exist on peers when playlists sync too.
  pinnedPlaylistIds: { sharedOnly: true, requires: 'syncServerSyncPlaylists' },
  // Playlist bookmarks sync with playlists as their own collection.
  playlistBookmarks: { sharedOnly: true, sync: false },
  playlistReverseStates: { sharedOnly: true },
  quickBookmarkTargetPlaylistId: { sharedOnly: true },
  sharePlaylistId: { sharedOnly: true },
  userPlaylistsCustomOrder: { sharedOnly: true },
  userPlaylistsPinnedIds: { sharedOnly: true, requires: 'syncServerSyncPlaylists' },
  playlistGroups: { sharedOnly: true, requires: 'syncServerSyncPlaylists' },
  channelPlaybackSpeeds: { sharedOnly: true },
  channelVideoQualities: { sharedOnly: true },
  channelAudioTracks: { sharedOnly: true },
  channelSubtitlesStates: { sharedOnly: true },
  channelVolumes: { sharedOnly: true, deviceLocal: true },
  channelVolumeBoosts: { sharedOnly: true },

  // The settings below describe one physical device, or behave differently by
  // platform, so each device keeps its own value. Each profile can still
  // change them.
  autoPictureInPictureTriggers: { deviceLocal: true },
  mobileAutoPictureInPicture: { deviceLocal: true },
  pictureInPictureButtons: { deviceLocal: true },
  capacitorLayoutMode: { deviceLocal: true },
  tvScreenMargin: { deviceLocal: true },
  alwaysShowMobileSearchBar: { deviceLocal: true },
  autoUpdateChannelVolumes: { deviceLocal: true },
  continuePlaybackWhenScreenIsLocked: { deviceLocal: true },
  controlBarButtons: { deviceLocal: true },
  defaultVolume: { deviceLocal: true },
  displayCenterSkipButtons: { deviceLocal: true },
  displayVideoPlayButton: { deviceLocal: true },
  enableDoubleTapSeek: { deviceLocal: true },
  enableMobileChapterTaps: { deviceLocal: true },
  enableMobileFullscreenSeek: { deviceLocal: true },
  enableMobileFullscreenSwipe: { deviceLocal: true },
  enablePullToRefresh: { deviceLocal: true },
  fontSize: { deviceLocal: true },
  fullscreenDockWidth: { deviceLocal: true },
  fullscreenLandscapeRotation: { deviceLocal: true },
  fullscreenRotationIgnoresSystemLock: { deviceLocal: true },
  hapticFeedback: { deviceLocal: true },
  hapticFeedbackIgnoresSystemSetting: { deviceLocal: true },
  hiddenPlayerMenuControls: { deviceLocal: true },
  ignoreHeadphoneControls: { deviceLocal: true },
  seekWithHeadphoneControls: { deviceLocal: true },
  pauseWhenHeadphonesDisconnect: { deviceLocal: true },
  keepStatusBarHiddenInFullscreen: { deviceLocal: true },
  // TVs start without it, since it slows down their graphics.
  useFrostedGlassPlayerUi: { deviceLocal: true },
  keepPlayingOnNavigation: { deviceLocal: true },
  mobileFullscreenBrightness: { deviceLocal: true },
  mobileLeftSwipeAction: { deviceLocal: true },
  mobileRightSwipeAction: { deviceLocal: true },
  modalBackdrop: { deviceLocal: true },
  onlyShowImportantToasts: { deviceLocal: true },
  playerMenuControls: { deviceLocal: true },
  rememberVolume: { deviceLocal: true },
  showMobileSeekPreview: { deviceLocal: true },
  showProgressBarToast: { deviceLocal: true },
  showTabPreviews: { deviceLocal: true },
  switchToAudioInBackground: { deviceLocal: true },
  tabBarPosition: { deviceLocal: true },
  tabLoadingIndicator: { deviceLocal: true },
  verticalTabBarWidth: { deviceLocal: true },
  verticalTabHeight: { deviceLocal: true },
  thumbnailLeftSwipeAction: { deviceLocal: true },
  thumbnailRightSwipeAction: { deviceLocal: true },
  videoVolumeMouseScroll: { deviceLocal: true },
  videoPlaybackRateMouseScroll: { deviceLocal: true },
  videoSkipMouseScroll: { deviceLocal: true },
  switchTabsOnMouseRelease: { deviceLocal: true },
  switchTabsWithMouseWheel: { deviceLocal: true },
  enterFullscreenOnDisplayRotate: { deviceLocal: true },
  fullscreenActions: { deviceLocal: true },
  // How many buttons fit depends on the device's Android version.
  mediaNotificationControls: { deviceLocal: true },
  alwaysShowScrollbars: { deviceLocal: true },
  scrollSpeed: { deviceLocal: true },
  scrollbarThumbWidth: { deviceLocal: true },
  scrollbarTrackClicks: { deviceLocal: true },
  // Fixed column counts depend on the screen width.
  gridColumns: { deviceLocal: true },
  playlistGridColumns: { deviceLocal: true },
  // Their cost depends on the GPU, memory, connection and video decoders.
  ambientMode: { deviceLocal: true },
  expandedAmbientMode: { deviceLocal: true },
  preferredVideoCodec: { deviceLocal: true },
  fallbackVideoCodec: { deviceLocal: true },
  bufferAhead: { deviceLocal: true },
  bufferBehind: { deviceLocal: true },
  bufferBeforePlaying: { deviceLocal: true },
  segmentPrefetchLimit: { deviceLocal: true },
  ytDlpPreloadCount: { deviceLocal: true },
  ytDlpPreloadConcurrency: { deviceLocal: true },
  rssPreloadCount: { deviceLocal: true },
  translationModelDownloads: { deviceLocal: true },
  // Help with the settings, performance and app version of this device
  showPerformanceImpactIndicators: { deviceLocal: true },
  showNewSettingIndicators: { deviceLocal: true },
  highlightChangedSettings: { deviceLocal: true },
  // Names a vault on this device
  obsidianVault: { deviceLocal: true },
})

/** @type {Readonly<SettingTraits>} */
const NO_TRAITS = Object.freeze({})

/**
 * @param {string} settingId
 * @returns {Readonly<SettingTraits>}
 */
export function settingTraits(settingId) {
  return Object.hasOwn(SETTING_TRAITS, settingId) ? SETTING_TRAITS[settingId] : NO_TRAITS
}

/** @param {(traits: Readonly<SettingTraits>) => boolean} predicate */
function settingsWhere(predicate) {
  return new Set(Object.keys(SETTING_TRAITS).filter(settingId => predicate(SETTING_TRAITS[settingId])))
}

/** @param {Readonly<SettingTraits>} traits */
const isTransferable = traits => traits.secret !== true && traits.transferable !== false

/** Encrypted at rest, see `secretSettings.js` */
export const SECRET_SETTINGS = settingsWhere(traits => traits.secret === true)
/** Left out of exports, backups and sync, see `getTransferableSettings` */
export const NON_TRANSFERABLE_SETTINGS = settingsWhere(traits => !isTransferable(traits))
/** The same in every profile */
export const SHARED_ONLY_SETTINGS = settingsWhere(traits => !isTransferable(traits) || traits.sharedOnly === true)
/** Left out of settings sync */
export const NON_SYNCABLE_SETTINGS = settingsWhere(traits => (
  !isTransferable(traits) || traits.deviceLocal === true || traits.sync === false
))
