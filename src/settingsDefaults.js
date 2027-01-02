import { DEFAULT_MATERIAL_SEED_COLOR } from './materialThemeConstants.js'
import { DEFAULT_SIGNAL_ACCENT_COLOR } from './signalTheme.js'
import { DEFAULT_LANDING_PAGE, DEFAULT_SYSTEM_THEMES, LEGACY_DEFAULT_LANDING_PAGE, DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS, DEFAULT_WATCHED_PERCENTAGE_THRESHOLD, MAIN_PROFILE_ID } from './constants.js'
import { DEFAULT_THUMBNAIL_SIZE } from './renderer/constants/thumbnailSize.js'
import { DEFAULT_VERTICAL_TAB_HEIGHT } from './renderer/constants/tabHeight.js'
import { DEFAULT_VIM_SCROLL_STEP } from './renderer/constants/vimScrollStep.js'
import { DEFAULT_SCROLLBAR_THUMB_WIDTH } from './renderer/constants/scrollbar.js'
import { DEFAULT_SCROLL_SPEED } from './renderer/helpers/scrollSpeed.js'
import { DEFAULT_SEARCH_ENGINES_SETTING } from './searchEngines.js'
import { DEFAULT_SEGMENT_PREFETCH_LIMIT } from './renderer/helpers/player/segmentPrefetch.js'
import { BUFFER_PRESETS } from './renderer/helpers/player/buffering.js'
import { DEFAULT_APP_FONT } from './renderer/helpers/appFont.js'
import { DEFAULT_YT_DLP_PLAYBACK_CACHE_MAX_ENTRY_SIZE_MB } from './ytDlpPlaybackCacheSettings.js'
import { DEFAULT_YT_DLP_PRELOAD_CONCURRENCY } from './renderer/helpers/player/ytDlpPlaybackPreload.js'
import { DEFAULT_HOME_SECTION_LAYOUT } from './renderer/helpers/homeSections.js'
import { normalizeWatchPageLayout } from './renderer/helpers/watchPageLayout.js'
import { DEFAULT_QUICK_SETTINGS } from './renderer/helpers/quickSettings.js'
import { DEFAULT_FULLSCREEN_ACTIONS } from './renderer/helpers/fullscreenActions.js'
import { DEFAULT_MEDIA_NOTIFICATION_BUTTONS } from './renderer/helpers/mediaNotificationButtons.js'
import { DEFAULT_FLOATING_MINI_PLAYER_CONTROLS, DEFAULT_PHONE_MINI_PLAYER_CONTROLS } from './renderer/helpers/miniPlayerControls.js'
import { DEFAULT_SUBSCRIPTION_TABS } from './renderer/helpers/subscriptionTabs.js'
import { DEFAULT_CONTROL_BAR_BUTTONS } from './renderer/helpers/controlBarButtons.js'
import { getDefaultPlayerMenuControls } from './renderer/helpers/playerMenuControls.js'
import { DEFAULT_NAVIGATION_ITEMS } from './navigationItems.js'
import { PAGE_LIST_TYPE_SETTINGS } from './pageListTypes.js'
import { DEFAULT_YT_DLP_COOKIE_USES } from './ytDlpCookieUses.js'

/** Preserve the landing-page default used before Home was introduced. */
export function resolveDefaultLandingPage(isFreshInstallation) {
  return isFreshInstallation ? DEFAULT_LANDING_PAGE : LEGACY_DEFAULT_LANDING_PAGE
}

/**
 * Create independent preference defaults for the current application platform.
 * TV boxes have slow graphics, so effects that redraw what moves beneath them
 * start off there.
 */
export function createDefaultSettings({ supportsLocalApi, isElectron, isTelevision = false, isWebos = false }) {
  return {
    scheduledBackupEnabled: false,
    scheduledBackupFolderPath: '',
    scheduledBackupInterval: 7,
    scheduledBackupKeepCount: 5,
    scheduledBackupStatus: {},
    alwaysShowScrollbars: false,
    autoOpenChapters: false,
    autoplayPlaylists: true,
    skipUnavailablePlaylistVideos: true,
    showUpNextPrompt: false,
    autoplayVideos: true,
    // Start a video that loaded in a background tab when the user first switches to the tab
    autoplayVideosOpenedInBackground: true,
    // Pause and keep stream-failure recovery errors visible instead of a toast
    pauseOnStreamRecovery: false,
    // Pause while the player or the device's media volume is muted, and resume once it isn't
    pauseWhenMuted: false,
    // Combinable triggers for automatically entering Picture-in-Picture: 'tab', 'minimize', 'blur'
    autoPictureInPictureTriggers: [],
    mobileAutoPictureInPicture: true,
    // The buttons beside play and pause in Android's Picture-in-Picture window: 'previousNext' or 'seek'
    pictureInPictureButtons: 'previousNext',
    // Scrolling past the player pins it at the top when there is room and docks it into the mini player otherwise
    keepPlayerVisibleOnScroll: true,
    // The controls of the floating mini player and of the phone mini player bar
    floatingMiniPlayerControls: [...DEFAULT_FLOATING_MINI_PLAYER_CONTROLS],
    phoneMiniPlayerControls: [...DEFAULT_PHONE_MINI_PLAYER_CONTROLS],
    keepPlayingOnNavigation: true,
    scrollMiniPlayerSavedRect: '',
    crossTabMiniPlayerSavedRect: '',
    scrollbarThumbWidth: DEFAULT_SCROLLBAR_THUMB_WIDTH,
    scrollbarTrackClicks: false,
    scrollSpeed: DEFAULT_SCROLL_SPEED,
    visibleSearchSuggestions: 10,
    avoidTranslation: 'disabled',
    // 'all' | 'readable': only replace translations of text in the languages the user reads
    avoidTranslationLanguages: 'all',
    backendFallback: false,
    diagnosticLogging: false,
    backendPreference: !supportsLocalApi ? 'invidious' : 'local',
    yatteeServerUrl: '',
    yatteeUsername: '',
    yatteePassword: '',
    yatteeProxyVideos: true,
    checkForUpdates: true,
    internetConnectivityChecks: true,
    capacitorLayoutMode: 'auto',
    // Large focusable rows, a navigation rail and fullscreen playback for a TV and its remote
    tvLayout: isTelevision,
    // TVs may crop the edges of the picture, so the interface keeps clear of them.
    tvScreenMargin: true,
    alwaysShowMobileSearchBar: false,
    commentTranslationIgnoredLanguages: [],
    confirmCloseApp: true,
    confirmCloseMultipleTabs: true,
    confirmCloseWindowWithMultipleTabs: true,
    confirmQuitWithRunningDownloads: true,
    confirmLoadMultipleTabs: true,
    confirmUnloadMultipleTabs: true,
    autoUnloadTabs: true,
    autoUnloadMemoryThreshold: 50,
    autoUnloadTabPercentage: 50,
    appFont: DEFAULT_APP_FONT,
    baseTheme: 'system',
    materialSeedColor: DEFAULT_MATERIAL_SEED_COLOR,
    signalAccentColor: DEFAULT_SIGNAL_ACCENT_COLOR,
    systemLightTheme: DEFAULT_SYSTEM_THEMES.light,
    systemDarkTheme: DEFAULT_SYSTEM_THEMES.dark,
    iconPack: 'material',
    mainColor: 'Red',
    secColor: 'Blue',
    defaultAutoplayInterruptionIntervalHours: 3,
    defaultCaptionSettings: '{}',
    enableCommentTranslations: true,
    enableDescriptionTranslations: true,
    enablePostTranslations: true,
    enableLiveChatTranslations: true,
    autoTranslateComments: false,
    autoTranslateDescriptions: false,
    autoTranslatePosts: false,
    // YouTube's service needs no downloads, and the web build without the local API only has the device.
    translationService: 'youtube',
    // When translating on the device downloads its engine and models: `always`, `manual` only for
    // translations the user starts, or `ask` before each download, which also skips their updates
    translationModelDownloads: 'manual',
    // The directions of the downloaded on-device models, such as `de-en`, that load at startup and stay in memory
    translationModelsKeptLoaded: [],
    enableCaptionTranslations: false,
    preferredCaptionLocale: '',
    autoTranslatedCaptionLocale: '',
    secondaryCaptionLocale: '',
    defaultInterval: 5,
    defaultPlayback: 1,
    defaultProfile: MAIN_PROFILE_ID,
    preferredVideoCodec: 'auto',
    // Used for videos, and higher resolutions, that the preferred codec isn't available in
    fallbackVideoCodec: 'auto',
    // LG's TVs with webOS mostly have 4K screens, unlike the other devices that
    // settings sync with.
    defaultQuality: isWebos ? '2160' : '1080',
    meteredNetworkQualityLimit: 'none',
    roamingQualityLimit: 'none',
    // Seconds the skip controls move forward and back
    defaultSkipInterval: 5,
    defaultRewindInterval: 5,
    // Percentage points the volume shortcuts and scrolling over the player change the volume by
    videoVolumeInterval: 5,
    // Seconds to rewind when playback resumes after a pause, 0 turns it off
    rewindOnResume: 0,
    // Shorter pauses resume without rewinding
    rewindOnResumeMinimumPause: 0,
    seekIntervalMultiplyByPlaybackRate: false,
    // How many segments per stream shaka-player downloads in parallel ahead of the playhead
    segmentPrefetchLimit: DEFAULT_SEGMENT_PREFETCH_LIMIT,
    // Seconds of video shaka-player keeps loaded around the playhead
    bufferAhead: BUFFER_PRESETS.default.bufferAhead,
    bufferBehind: BUFFER_PRESETS.default.bufferBehind,
    bufferBeforePlaying: BUFFER_PRESETS.default.bufferBeforePlaying,
    showPlaybackRateAdjustedTimestamp: false,
    useCustomShortsPlayer: true,
    loopShorts: true,
    autoplayNextShort: false,
    defaultViewingMode: 'default',
    defaultVideoFormat: 'dash',
    disableSmoothScrolling: false,
    disableChannelLinks: false,
    displayVideoPlayButton: false,
    displayCenterSkipButtons: true,
    ambientMode: false,
    // How bright the ambient glow is, in percent; 50 is the standard glow and 100 doubles it
    ambientModeStrength: 50,
    // Lets the ambient glow fill the window behind the navigation and the cards around the player
    expandedAmbientMode: false,
    musicVisualizer: true,
    showMusicModeToggle: false,
    enableVideoMetadataCache: false,
    // Needs the metadata history, which keeps what the removed videos looked like
    trackRemovedVideos: false,
    removedVideoNotifications: true,
    // 0 keeps them until they are dismissed
    removedVideoRetentionDays: 90,
    // How often videos that left the latest uploads and channel view counts are checked, 0 for never
    removedVideoCheckIntervalHours: 24,
    enableWatchStats: true,
    statsWeekStartsOn: '1',
    enableSearchSuggestions: true,
    contextMenuSearchEngines: DEFAULT_SEARCH_ENGINES_SETTING,
    enableSubtitlesByDefault: false,
    enterFullscreenOnDisplayRotate: true,
    fullscreenRotationIgnoresSystemLock: false,
    keepStatusBarHiddenInFullscreen: false,
    // When fullscreen turns wide videos to landscape: 'always', 'button' (only when
    // entered with the fullscreen button, not by swiping up) or 'never'
    fullscreenLandscapeRotation: 'always',
    enableMobileFullscreenSwipe: true,
    enableMobileFullscreenSeek: false,
    enableDoubleTapSeek: true,
    showMobileSeekPreview: true,
    enableMobileChapterTaps: true,
    showSeekBarFilmstrip: true,
    mobileLeftSwipeAction: 'disabled',
    mobileRightSwipeAction: 'disabled',
    mobileFullscreenBrightness: false,
    continuePlaybackWhenScreenIsLocked: true,
    switchToAudioInBackground: false,
    ignoreHeadphoneControls: false,
    seekWithHeadphoneControls: false,
    pauseWhenHeadphonesDisconnect: true,
    externalLinkHandling: '',
    externalPlayer: '',
    externalPlayerExecutable: '',
    externalPlayerIgnoreWarnings: false,
    externalPlayerIgnoreDefaultArgs: false,
    externalPlayerCustomArgs: '[]',
    showAddedExternalPlayerCustomArgs: true,
    videoPlaybackEngine: 'built-in',
    playbackEngineFallback: true,
    builtInStreams: 'auto',
    alwaysUseBackupMediaServer: false,
    ytDlpSource: 'system',
    ytDlpChannel: 'stable',
    ytDlpPath: '',
    // Credentials and details of the YouTube account signed in through the TV
    // device-code flow, or null.
    youTubeAccount: null,
    youTubeAccountSyncSubscriptions: false,
    youTubeAccountSyncPlaylists: false,
    youTubeAccountSyncState: null,
    youTubeAccountWatchHistory: false,
    // Loading a video's rating tells YouTube which videos are opened.
    youTubeAccountLoadRatings: false,
    // Watches the comments posted with the account for replies.
    youTubeAccountReplyNotifications: true,
    // Plays every video with the account that YouTube asks signed-out viewers to sign in for.
    // Otherwise, the error offers it for one video.
    youTubeAccountPlayback: false,
    // The Twitch account signed in through the TV device-code flow, or null.
    twitchAccount: null,
    twitchAccountSyncFollows: false,
    twitchAccountEarnChannelPoints: false,
    twitchAccountSyncState: null,
    // The Odysee account signed in through the TV device-code flow, or null.
    odyseeAccount: null,
    odyseeAccountSyncFollows: false,
    odyseeAccountSyncState: null,
    ytDlpPlaybackAuthMode: 'none',
    ytDlpPlaybackCookiesPath: '',
    ytDlpPlaybackCookiesBrowser: '',
    ytDlpPlaybackCookiesBrowserProfile: '',
    // What yt-dlp uses the configured cookies for besides restricted videos
    ytDlpCookieUses: [...DEFAULT_YT_DLP_COOKIE_USES],
    ytDlpPlaybackCacheMaxEntrySize: DEFAULT_YT_DLP_PLAYBACK_CACHE_MAX_ENTRY_SIZE_MB,
    // 0 turns preloading upcoming videos off.
    ytDlpPreloadCount: 0,
    ytDlpPreloadConcurrency: DEFAULT_YT_DLP_PRELOAD_CONCURRENCY,
    confirmLargePlaylistPreload: true,
    // 0 turns preloading upcoming RSS episodes off.
    rssPreloadCount: 0,
    // Only Android reports metered networks.
    pausePreloadingOnMeteredNetworks: false,
    ytDlpFfmpegSource: 'system',
    ytDlpFfmpegPath: '',
    // F-Droid only allows downloading executable code after the user opts in.
    externalSoftwareUpdateMode: isElectron ? 'automatic' : 'ask',
    enableDownloads: true,
    moveDownloadsToAppHeader: false,
    moveSettingsToAppHeader: true,
    // Shows the Sync now button, which only shows while automatic sync is off, in the header
    moveSyncToAppHeader: false,
    ytDlpDownloadFolderPath: '',
    ytDlpDownloadCustomArgs: '',
    ytDlpMaxConcurrentDownloads: 2,
    ytDlpDownloadBandwidthLimit: '0',
    // Only the Android and iOS apps can tell metered networks for downloads.
    ytDlpDownloadOnlyOnUnmeteredNetworks: false,
    // Removes the downloads of RSS and podcast episodes once they were listened to
    deleteListenedEpisodeDownloads: false,
    // Removes the downloads of other videos and media once they were watched
    deleteWatchedVideoDownloads: false,
    ytDlpDownloadTemplates: '[]',
    ytDlpSelectedTemplate: 'video:best',
    ytDlpAutomaticDownloadRules: '{}',
    // When automatic downloads may run: 'unmetered' | 'charging'
    ytDlpAutomaticDownloadConditions: [],
    enableThumbnailSaving: false,
    thumbnailFolderPath: '',
    thumbnailFilenamePattern: '%c - %v [%i]',
    disableAbRepeat: false,
    hideRepeatStats: false,
    expandSideBar: false,
    hideActiveSubscriptions: false,
    hideChannelAvatars: false,
    hideChannelCommunity: false,
    hideChannelHome: false,
    hideChannelPlaylists: false,
    hideChannelReleases: false,
    hideChannelPodcasts: false,
    hideChannelCourses: false,
    hideChannelShows: false,
    hideChannelShorts: false,
    hideChannelSubscriptions: false,
    hideCommentLikes: false,
    hideCommentPhotos: false,
    hideComments: false,
    hideEndScreenAnnotations: false,
    hideEndScreenRecommendations: false,
    hidePaidPromotion: false,
    hidePlaylistStats: false,
    hideRecommendationDetails: false,
    hideFeaturedChannels: false,
    channelsHidden: '[]',
    // Videos hidden from their menu: [{ videoId, title, author, hiddenAt }]
    videosHidden: '[]',
    forbiddenTitles: '[]',
    // What the block lists do with matching items: 'hide' | 'blur' | 'show'
    blockedItemsMode: 'hide',
    showAddedChannelsHidden: true,
    showAddedVideosHidden: true,
    showAddedForbiddenTitles: true,
    videoDescriptionMode: 'collapsed',
    aiVideoSummaryMode: 'hide',
    // Where video cards offer YouTube's AI summary: 'menu' and 'hover'
    videoCardAiSummaries: [],
    hideLiveChat: false,
    hideLiveChatReplay: false,
    hideLiveStreams: false,
    hideHeaderLogo: false,
    hideHeaderSyncIndicator: false,
    hideStartupSplash: false,
    // Digital wellbeing. Limits and intervals are in minutes; 0 turns them off.
    // 'off' | 'always' | 'bedtime' | 'limit'
    grayscaleMode: 'off',
    // 'app' | 'content' | 'notDownloaded'
    grayscaleScope: 'app',
    dailyWatchTimeLimit: 0,
    // Devices whose watch time counts toward the daily limit: 'all' | 'local'
    dailyWatchTimeLimitDevices: 'all',
    dailyShortsLimit: 0,
    // 'remind' | 'pause' | 'fit' (only start videos that fit in the time left and let them finish)
    dailyLimitAction: 'pause',
    breakReminderInterval: 0,
    // 'remind' | 'pause'
    breakReminderAction: 'pause',
    bedtimeReminder: false,
    bedtimeStart: '22:00',
    bedtimeEnd: '06:00',
    bedtimeWaitForVideoEnd: true,
    bedtimeSilenceNotifications: false,
    stopAutoplayAtBedtimeAndLimit: false,
    // This also controls playlist actions outside navigation.
    hidePlaylists: false,
    hideRecommendedVideos: false,
    hideSearchBar: false,
    hideSearchShorts: false,
    hideSideBarOnWatchPages: true,
    hideSharingActions: false,
    hideSubscriptionsVideos: false,
    hideSubscriptionsShorts: false,
    hideSubscriptionsLive: false,
    hideSubscriptionsCommunity: false,
    subscriptionTabs: [...DEFAULT_SUBSCRIPTION_TABS],
    hideUnsubscribeButton: false,
    hideUpcomingPremieres: false,
    hideVideoLikesAndDislikes: false,
    hideVideoViews: false,
    shortenViewCounts: true,
    showWatchDates: false,
    // Video lengths as they take at the speed the video starts at
    showDurationsAtPlaybackSpeed: false,
    hideWatchedSubs: false,
    hideWatchedInSearchAndRecommendations: false,
    hideSubscribedInUpNext: false,
    hideSavedInUpNext: 'off',
    searchMinimumViews: 0,
    recommendationMinimumViews: 0,
    hideUploader: false,
    unsubscriptionPopupStatus: false,
    hideLabelsSideBar: false,
    uiDensity: 'default',
    alwaysShowNavigationBar: false,
    navigationBarLabels: 'all',
    floatingNavigationBar: false,
    phoneHistoryButtons: 'none',
    hideChapters: false,
    hidePopularityGraph: false,
    homeSectionLayout: DEFAULT_HOME_SECTION_LAYOUT.map(section => ({ ...section })),
    watchPageLayout: normalizeWatchPageLayout(null),
    enableHomeRecommendations: false,
    recommendationExploration: 0.2,
    hideSavedRecommendations: 'off',
    hideMusicInRecommendations: false,
    hideMusicInYouTubeRecommendations: false,
    hideSubscribedInRecommendations: false,
    hideSubscribedInYouTubeRecommendations: false,
    showDistractionFreeTitles: false,
    showPlayerControlsWhenPaused: true,
    showVideoTitleWhenPaused: true,
    hideFullscreenVideoTitle: false,
    showFullscreenActionsWhenPaused: true,
    pausedInterfaceHideDelay: 2.5,
    playingInterfaceHideDelay: 2.5,
    showLiveChatTimestamps: false,
    autoTranslateLiveChat: false,
    // Each service learns the channel and the user's IP address, so all are opt-in.
    showTwitchChatEmotes: false,
    showBttvChatEmotes: false,
    showFfzChatEmotes: false,
    show7tvChatEmotes: false,
    // Like Twitch's emotes, badges load from Twitch's image servers.
    showTwitchChatBadges: false,
    liveChatFilter: 'TOP_CHAT',
    landingPage: DEFAULT_LANDING_PAGE,
    enableMobileTabs: true,
    newTabPosition: 'afterCurrentInOrder',
    // Like in browsers, "Open in a New Tab" keeps the current tab in front on desktop.
    switchToNewTabs: false,
    tabCloseFocus: 'lastActiveTab',
    closeWindowWithLastTab: true,
    startupBehavior: 'loadLastActiveTab',
    showTabIcons: true,
    showTabPreviews: !isTelevision,
    toggleTabPlaybackWithIcon: false,
    // Like Sidebery: a drag never switches to the tab it moves.
    switchTabsOnMouseRelease: false,
    // Like most browsers, the wheel scrolls the tab bar unless users opt in.
    switchTabsWithMouseWheel: false,
    newTabButtonNextToTabs: true,
    tabLoadingIndicator: 'bar',
    tabBarPosition: 'top',
    customTitleBar: false,
    verticalTabBarWidth: 220,
    verticalTabHeight: DEFAULT_VERTICAL_TAB_HEIGHT,
    // 0 sizes tabs to their titles.
    fixedTabWidth: 0,
    listType: 'grid',
    // An empty view type follows listType.
    ...Object.fromEntries(Object.values(PAGE_LIST_TYPE_SETTINGS).map(settingId => [settingId, ''])),
    playlistViewType: 'grid',
    // 0 derives the column count from the window width and thumbnail size.
    gridColumns: 0,
    playlistGridColumns: 0,
    openProfileListFirst: false,
    // Vimium-style keys that scroll, open links from hints, and switch tabs
    vimNavigation: false,
    vimNavigationScrollStep: DEFAULT_VIM_SCROLL_STEP,
    quickSettings: [...DEFAULT_QUICK_SETTINGS],
    fullscreenActions: [...DEFAULT_FULLSCREEN_ACTIONS],
    // The Android media notification's buttons besides play or pause
    mediaNotificationControls: [...DEFAULT_MEDIA_NOTIFICATION_BUTTONS],
    // 0 keeps the dock column's automatic width.
    fullscreenDockWidth: 0,
    controlBarButtons: [...DEFAULT_CONTROL_BAR_BUTTONS],
    playerMenuControls: getDefaultPlayerMenuControls(),
    hiddenPlayerMenuControls: [],
    navigationItems: [...DEFAULT_NAVIGATION_ITEMS],
    maxVideoPlaybackRate: 3,
    onlyShowLatestFromChannel: false,
    onlyShowLatestFromChannelNumber: 1,
    openDeepLinksInNewWindow: false,
    playNextVideo: false,
    playlistReverseStates: {},
    proxyHostname: '127.0.0.1',
    proxyPort: '9050',
    proxyUsername: '',
    proxyPassword: '',
    proxyProtocol: 'socks5',
    videoIpBlockScriptPath: '',
    proxyVideos: !supportsLocalApi,
    region: 'US',
    // `app` follows the app's display language
    contentLanguage: 'app',
    rememberHistory: true,
    // Empty means history is retained indefinitely.
    historyRetentionDays: '',
    rememberSearchHistory: true,
    // Empty means search history is retained indefinitely.
    searchHistoryRetentionDays: '',
    rememberTabNavigationHistory: false,
    // 'auto', 'semi-auto', 'never'
    watchedProgressSavingMode: 'auto',
    watchedPercentageThreshold: DEFAULT_WATCHED_PERCENTAGE_THRESHOLD,
    saveVideoHistoryWithLastViewedPlaylist: true,
    showFamilyFriendlyOnly: false,
    sponsorBlockShowSkippedToast: true,
    sponsorBlockSkippedToastDuration: 6,
    sponsorBlockEnableSubmission: false,
    sponsorBlockUserId: '',
    sponsorBlockGeneratedUserId: '',
    sponsorBlockDraftSegmentsByVideoId: {},
    sponsorBlockChannelWhitelist: [],
    sponsorBlockUrl: 'https://sponsor.ajay.app',
    sponsorBlockSponsor: {
      color: 'Green',
      skip: 'autoSkip'
    },
    sponsorBlockSelfPromo: {
      color: 'Yellow',
      skip: 'promptToSkip'
    },
    sponsorBlockInteraction: {
      color: 'Pink',
      skip: 'promptToSkip'
    },
    sponsorBlockIntro: {
      color: 'Cyan',
      skip: 'promptToSkip'
    },
    sponsorBlockOutro: {
      color: 'Blue',
      skip: 'promptToSkip'
    },
    sponsorBlockRecap: {
      color: 'Indigo',
      skip: 'promptToSkip'
    },
    sponsorBlockHook: {
      color: 'Blue',
      skip: 'promptToSkip'
    },
    sponsorBlockMusicOffTopic: {
      color: 'Orange',
      skip: 'promptToSkip'
    },
    sponsorBlockFiller: {
      color: 'Purple',
      skip: 'promptToSkip'
    },
    sponsorBlockHighlight: {
      color: 'Red',
      skip: 'promptToSkip'
    },
    thumbnailPreference: '',
    thumbnailDataSaverMode: 'off',
    // 0 shows titles in full.
    titleLineLimit: 2,
    linkUnderline: 'hover',
    modalBackdrop: isTelevision ? 'dim' : 'blur',
    thumbnailPreviewMode: 'animated',
    showVideoMenuButton: false,
    showQueueMenuButtons: true,
    showWatchPlaylistMenuButtons: true,
    thumbnailSize: DEFAULT_THUMBNAIL_SIZE,
    playlistThumbnailSize: DEFAULT_THUMBNAIL_SIZE,
    uiRoundness: 100,
    fontSize: 100,
    animationSpeed: 100,
    showToastTimeoutIndicator: true,
    onlyShowImportantToasts: false,
    usePlayerMenuGrid: true,
    useFrostedGlassPlayerUi: !isTelevision,
    toastPosition: 'bottom-center',
    extraThumbnailAction: '',
    thumbnailLeftSwipeAction: 'disabled',
    thumbnailRightSwipeAction: 'disabled',
    blurThumbnails: false,
    syncServerEnabled: false,
    syncServerUrl: 'https://sync.opentubex.org',
    syncServerUsername: '',
    syncServerToken: '',
    syncServerDeviceId: '',
    syncServerDeviceName: '',
    syncServerWatchStatsReset: null,
    // The resets of separate profiles' statistics, by profile ID
    syncServerScopedWatchStatsResets: {},
    syncServerPrivacyMode: 'unknown',
    syncServerPrivacyKey: '',
    syncServerPrivacySalt: '',
    syncServerAutoSync: true,
    syncServerResumeAutoSync: false,
    syncServerSyncSubscriptions: true,
    syncServerSyncPlaylists: true,
    syncServerSyncHistory: true,
    syncServerSyncWatchStats: true,
    syncServerSyncLiveReminders: true,
    syncServerSyncNotifications: true,
    // Searches are sensitive, so they only sync when chosen.
    syncServerSyncSearchHistory: false,
    syncServerSyncCommentPins: true,
    syncServerSyncProfiles: true,
    syncServerSyncSessions: true,
    syncServerSharedTabs: false,
    syncServerSyncSettings: true,
    syncServerSettingsExcluded: isWebos ? ['defaultQuality'] : [],
    syncServerSettingUpdatedAt: {},
    syncServerLastSyncAt: 0,
    // The account whose session the server ended, as JSON [url, username]
    syncServerExpiredSession: '',
    // The password changes that led to the saved token, as JSON [[digest of a replaced token, digest of its replacement], ...]
    syncServerTokenRotation: '',
    syncServerSnapshot: '{}',
    syncServerActivityClearedThrough: {},
    subscriptionSeenVideos: '[]',
    subscriptionSeenPosts: '[]',
    rssFeedSeenItems: '[]',
    playlistBookmarks: [],
    useProxy: false,
    userPlaylistSortOrder: 'date_added_descending',
    useRssFeeds: false,
    fastSubscriptionRefresh: false,
    // Whether channel pages, playlists, and feed refreshes save what they load to the channel index
    saveChannelData: false,
    indexSubscribedChannels: false,
    // Days without uploads after which channels and feeds count as inactive and get a notification, 0 for none
    inactiveChannelNotificationDays: 0,
    includeSubscriptionCollaborations: true,
    useReturnYouTubeDislikes: false,
    returnYouTubeDislikesUrl: 'https://ryd-proxy.kavin.rocks',
    useAiSlopList: false,
    labelAiSlopInsteadOfHiding: false,
    useSponsorBlock: false,
    videoVolumeMouseScroll: false,
    videoPlaybackRateMouseScroll: false,
    videoSkipMouseScroll: false,
    // Whether navigation keys, such as the arrow keys, act on the page after a click outside the player
    navigationKeysFollowFocus: false,
    videoPlaybackRateInterval: 0.25,
    rememberVolume: true,
    rememberPlaybackSpeed: false,
    enableVideoZoom: true,
    enableSeekHistory: false,
    showLightsOffToggle: false,
    showHideVideoToggle: false,
    showVolumeBoostToggle: false,
    normalizeLoudness: true,
    // Play a dub in a language the user reads when the original audio is in another language
    autoSelectDubs: false,
    // Play YouTube's Stable Volume version of the audio when a video has one
    preferStableVolume: false,
    showMonoAudioToggle: false,
    showMirrorVideoToggle: false,
    showRotateVideoMenu: false,
    showRotateScreenButton: false,
    showSkipSilenceButton: false,
    // Casting protocols that look for receivers: 'googleCast' | 'fcast' | 'dlna'
    castProtocols: [],
    enableSkipSilenceByDefault: false,
    useVoiceOverTranslation: false,
    voiceOverTranslationPrepareInBackground: false,
    voiceOverTranslationLanguage: 'en',
    voiceOverTranslationVolume: 100,
    voiceOverTranslationOriginalVolume: 10,
    holdPlaybackRateMultiplier: 2,
    keyboardShortcuts: '{}',
    enableChannelSettings: true,
    autoUpdateChannelPlaybackSpeeds: false,
    channelPlaybackSpeeds: '{}',
    useQuickPlaybackSpeedBar: false,
    quickPlaybackSpeedBarOptions: JSON.stringify(DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS),
    autoUpdateChannelVideoQualities: false,
    channelVideoQualities: '{}',
    autoUpdateChannelAudioTracks: false,
    channelAudioTracks: '{}',
    autoUpdateChannelSubtitlesStates: false,
    channelSubtitlesStates: '{}',
    autoUpdateChannelVolumes: false,
    channelVolumes: '{}',
    autoUpdateChannelVolumeBoosts: false,
    channelVolumeBoosts: '{}',
    enableScreenshot: false,
    screenshotMode: 'prompt_folder',
    screenshotFormat: 'png',
    screenshotQuality: 95,
    screenshotFolderPath: '',
    screenshotFilenamePattern: '%Y%M%D-%H%N%S',
    enableTimestampNotes: false,
    // { id, videoId, externalUrl, title, channelName, thumbnail, seconds, text, createdAt, updatedAt }
    timestampNotes: [],
    obsidianVault: '',
    highlightChangedSettings: true,
    showPerformanceImpactIndicators: false,
    // Marks settings that a new version added until the user has seen them
    showNewSettingIndicators: true,
    // New settings that the user interacted with or marked as seen
    seenNewSettings: [],
    fetchSubscriptionsAutomatically: true,
    showScheduledLiveStreamsFirst: true,
    showNewSubscriptionFeed: true,
    enableRssFeeds: false,
    followedRssFeeds: [],
    followedChannels: [],
    // Excluded rather than included platforms, so platforms added later are on
    disabledPlatforms: [],
    twitchLiveNotifications: true,
    // The IDs of the followed Twitch channels whose live streams the desktop app plays on its own
    twitchAutoplayLiveChannels: [],
    enableTwitchPage: true,
    // Empty searches SepiaSearch
    peerTubeSearchServer: '',
    // What a search of all platforms leaves out, so platforms added later are
    // searched. Podcast searches go to Apple, which the user turns on.
    searchExcludedSources: ['podcasts'],
    rssHubInstance: '',
    showNewSubscriptionFeedIndicators: false,
    pinSubscriptionsHeader: true,
    newSubscriptionFeedView: 'tabbed',
    newSubscriptionFeedSortBy: 'newest',
    // Excluded rather than included types, so the New feed shows new types by default
    newSubscriptionFeedExcludedTypes: [],
    subscriptionFeedAutoRefreshInterval: '0',
    subscriptionShortsAutoRefreshInterval: '0',
    subscriptionLiveAutoRefreshInterval: '0',
    subscriptionPostsAutoRefreshInterval: '0',
    subscriptionFeedsRefreshedTogether: [],
    rssFeedsAutoRefreshInterval: '0',
    rssFeedsSortBy: 'custom',
    platformFeedAutoRefreshInterval: '0',
    platformFeedView: 'tabbed',
    enableClosedAppSubscriptionRefresh: !isElectron,
    enableUploadNotifications: true,
    notificationMode: 'both',
    showProgressBarToast: true,
    settingsPassword: '',
    useDeArrowTitles: false,
    useDeArrowThumbnails: false,
    showDeArrowBadge: false,
    deArrowThumbnailGeneratorUrl: 'https://dearrow-thumb.ajay.app',
    // This makes the `favorites` playlist uses as quick bookmark target
    // If the playlist is removed quick bookmark is disabled
    quickBookmarkTargetPlaylistId: 'favorites',
    // The playlist that the system share menu's "Save to playlist" entry saves to
    sharePlaylistId: 'watchLater',
    // User playlists shown in the side navigation
    pinnedPlaylistIds: [],
    pinnedChannels: [],
    pinnedChannelMetadata: {},
    // Subscription groups shown in the side navigation
    pinnedSubscriptionGroupIds: [],
    // Groups are independent of profiles: { id, name, channelIds, icon?, showInAll? }
    subscriptionGroups: [],
    subscribedChannelsSortBy: 'name_ascending',
    subscribedChannelsCustomOrder: [],
    generalAutoLoadMorePaginatedItemsEnabled: true,
    autoLoadComments: true,
    // 'video' (the order the video's channel chose), 'top' or 'newest'
    defaultCommentOrder: 'video',
    // Plays animated comment images without hovering over them.
    autoplayCommentAnimations: false,
    // Watching comments for replies, with the bell on comments.
    commentReplyNotifications: true,
    enablePullToRefresh: true,
    hapticFeedback: true,
    hapticFeedbackIgnoresSystemSetting: false,
    useTrayIcon: true,
    trayIconPreset: 'default',
    appIconPreset: 'default',
    hideToTrayOnClose: false,
    hideToTrayOnMinimize: false,
    showTaskbarMediaButtons: true,
    dateFormat: 'locale',
    timeFormat: 'locale',
    // Dates instead of relative times like "2 weeks ago", where they are known
    showExactPublishDates: false,

    // The settings below have side effects
    // Times past 24 hours as 1:10:04:50 instead of 34:04:50
    showDaysInDurations: false,
    useAITranslationCompletions: true,
    currentLocale: 'system',
    reducedMotion: 'system',
    defaultInvidiousInstance: '',
    // The username and password of one Invidious instance, with its address.
    invidiousInstanceCredentials: null,
    defaultVolume: 1,
    uiScale: 100,
    userPlaylistsSortBy: 'latest_played_first',
    userPlaylistsCustomOrder: [],
    // Playlist keys shown first on the Playlists page
    userPlaylistsPinnedIds: [],
    // Groups on the Playlists page: { id, name, playlistIds, icon? }, with playlist keys
    playlistGroups: [],
    userHistorySortBy: 'latest_played_first',
  }
}
