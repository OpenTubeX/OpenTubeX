// General Settings strings, by the tab of General that shows them
const GENERAL_BEHAVIOR_TAB_KEYS = new Set([
  'Auto Load Comments',
  'Auto Load Next Page',
  'Autoplay Comment Animations',
  'Check for Updates',
  'Confirm Before',
  'Confirmation Options',
  'Default Comment Order',
  'Default Landing Page',
  'Haptic Feedback',
  'Ignore System Haptics Setting',
  'Open Profile List First',
  'Platforms You Use',
  'Share Menu Playlist',
  'Startup Behavior',
  'Swipe to refresh',
  'System Tray',
  'Taskbar Media Buttons',
  'Vim Navigation'
])
const GENERAL_TABS_TAB_KEYS = new Set([
  'Close Window With Last Tab',
  'Enable Tabs',
  'New Tab Position',
  'Open Deep Links In New Window',
  'Switch to New Tabs',
  'Tab Close Focus'
])
const GENERAL_NOTIFICATIONS_TAB_KEYS = new Set(['Notifications', 'Reply Notifications', 'Watched Comments'])
const GENERAL_LANGUAGE_TAB_KEYS = new Set([
  'Avoid translation',
  'Comment Translation',
  'Content Language',
  'Date Format',
  'Days in Durations',
  'Exact Publish Dates',
  'Time Format',
  'Locale Preference',
  'Region for Trending',
  'Use AI Translation Completions'
])
// The headings of the sections on each tab of General
const GENERAL_SECTION_TABS = {
  behavior: new Set(['Startup', 'Browsing', 'System']),
  notifications: new Set(['System Notifications', 'In-App Notifications', 'Notify About']),
  language: new Set(['Language and Region'])
}

const GENERAL_APPEARANCE_KEYS = new Set([
  'Data Saver Thumbnails',
  'Extra Thumbnail Action Button',
  'Grid Columns',
  'Link Underlines',
  'Mobile Layout',
  'Navigation',
  'Playlist View Type',
  'Reduced Motion',
  'Thumbnail Previews',
  'Show Video Menu Button',
  'Show Queue Menu Buttons',
  'Show Watch Playlist Menu Buttons',
  'Thumbnail Preference',
  'Thumbnail Swipe Gestures',
  'Title Lines',
  'Video View Type'
])

const GENERAL_PRIVACY_KEYS = new Set([
  'Enable Search Suggestions',
  'External Link Handling',
  'Remember Tab Navigation History'
])

const GENERAL_PROVIDER_KEYS = new Set([
  'Always Use Backup Media Server',
  'Automatically switch stream extraction methods',
  'Built-in Streams',
  'Clear Default Instance',
  'Current instance will be randomized on startup',
  'Current Invidious Instance',
  'Fallback to Non-Preferred Backend on Failure',
  'Fallback Video Codec',
  'Invidious Instance Password',
  'Invidious Instance Username',
  'No default instance has been set',
  'Preferred API Backend',
  'Preferred Video Codec',
  'Set Current Instance as Default',
  'Stream Extraction Method',
  'The currently set default instance is {instance}',
  'View all Invidious instance information',
  'Yattee Server'
])

const SCHEDULED_BACKUP_KEYS = new Set([
  'Scheduled backups', 'Choose backup folder', 'Enable scheduled backups', 'Backup frequency', 'Backups to keep'
])

const PRIVACY_STORAGE_KEYS = new Set([
  'Cache Video Metadata',
  'Cache Video Metadata Tooltip',
  'Clear Search History and Cache',
  'Clear Video Metadata Cache',
  'Remove Watch History',
  'Remove All Subscriptions / Profiles',
  'Remove All Playlists'
])

const DATA_STORAGE_KEYS = new Set(['Open Profile Directory'])

// Theme settings shown on the theme gallery subpage instead of the Appearance page.
const THEME_GALLERY_KEYS = new Set([
  'Base Theme',
  'Light Theme',
  'Dark Theme',
  'Main Color Theme',
  'Secondary Color Theme',
  'Material Accent Color',
  'Tally Accent Color',
  'Material Wallpaper Colors',
  'Material System Accent Color',
  'Custom Theme'
])

// Theme Settings strings shown on the Theme, Navigation and Video lists tabs
// of Appearance, and on the Controls tab of Player; the others are on the
// Layout tab of Appearance.
const THEME_TAB_KEYS = new Set(['Theme Settings', 'Theme and Colors', 'Icon Pack', 'Font', 'Font Size'])
const NAVIGATION_TAB_THEME_KEYS = new Set([
  'Hide Side Bar Labels',
  'Hide Side Bar on Watch Pages',
  'Hide OpenTubeX Header Logo',
  'Move Downloads to App Header',
  'Move Settings to App Header',
  'Always Show Mobile Search Bar',
  'Visible Search Suggestions'
])
const VIDEO_LISTS_TAB_THEME_KEYS = new Set(['Thumbnail Size', 'Playlist Thumbnail Size'])
const PLAYER_CONTROLS_TAB_THEME_KEYS = new Set(['Use Grid Player Menu', 'Frosted Glass Player UI'])
const LAYOUT_TAB_GENERAL_KEYS = new Set(['Link Underlines', 'Mobile Layout', 'Reduced Motion'])
// Theme Settings strings shown on the Tabs and Notifications tabs of General
const GENERAL_TABS_TAB_THEME_KEYS = new Set([
  'Load Missing Tab Icons',
  'Show New Tab Button Next to Tabs',
  'Show Tab Icons',
  'Show Tab Previews',
  'Switch Tabs on Mouse Release',
  'Switch Tabs With Mouse Wheel',
  'Tab Layout',
  'Tab Loading Indicator',
  'Tab Width',
  'Toggle Playback With Tab Icon',
  'Vertical Tab Height'
])
const GENERAL_NOTIFICATIONS_TAB_THEME_KEYS = new Set([
  'Only Show Important Notifications',
  'Show Progress as Notification',
  'Show Toast Timeout Indicator',
  'Toast Position'
])
// Subscription Settings strings shown on the Notifications tab of General
const GENERAL_NOTIFICATIONS_TAB_SUBSCRIPTION_PATHS = new Set([
  'Notify About New Uploads',
  'Notify About Inactive Channels',
  'Platforms.Notify When Live'
])

// Player Settings strings shown on the Controls and Viewing tabs of Player;
// the others are on its Playback tab.
const PLAYER_CONTROLS_TAB_KEYS = new Set([
  'Display Play Button In Video Player',
  'Double-Tap the Sides to Skip',
  'Double-Tap With Two Fingers to Skip Chapters',
  'Enable DLNA Casting',
  'Enable FCast',
  'Enable Google Cast',
  'Enable Skip Silence by Default',
  'Enable Video Zoom',
  'Lights Off',
  'Mirror Video',
  'Mono Audio',
  'Navigation Keys Follow Focus',
  'Scroll Playback Rate Over Video Player',
  'Scroll Volume Over Video Player',
  'Show Swipe to Seek Preview',
  'Skip by Scrolling Over Video Player',
  'Skip Silence',
  'Swipe Gestures',
  'Swipe Left or Right to Seek in Fullscreen',
  'Swipe Up or Down to Enter or Exit Fullscreen'
])
const PLAYER_VIEWING_TAB_KEYS = new Set([
  'Auto Picture in Picture',
  'Default Viewing Mode',
  'Enter Fullscreen on Display Rotate',
  'Ignore System Rotation Lock for Fullscreen',
  'Keep Player Visible When Scrolling',
  'Keep Player Visible When Scrolling Tooltip',
  'Keep Playing After Leaving Video',
  'Keep Status Bar Hidden in Fullscreen',
  'Picture in Picture Buttons',
  'Rotate Wide Videos to Landscape in Fullscreen',
  'Screenshot',
  'Timestamp Notes'
])

// Distraction Free strings for the player's interface, shown on the Viewing tab of Player.
const PLAYER_INTERFACE_KEYS = new Set([
  'Playing Interface Hide Delay',
  'Paused Interface Hide Delay',
  'Show Player Controls',
  'Show Video Title',
  'Show Bottom Right Actions Dock'
])

// Distraction Free strings for how video lists show titles, counts and dates,
// shown on the Video lists tab of Appearance.
const VIDEO_LISTS_TAB_DISTRACTION_KEYS = new Set([
  'Display Titles Without Excessive Capitalisation',
  'Shorten View Counts',
  'Show Watch Dates'
])

const QUICK_PLAYBACK_SPEED_SUBPAGE_KEYS = new Set([
  'Quick Playback Speed Bar Manager',
  'Add Playback Speed',
  'Reset Quick Playback Speed Bar'
])
// Labels of each speed in the quick playback speed bar manager, which name no setting.
const QUICK_PLAYBACK_SPEED_ITEM_KEYS = new Set([
  'Edit Playback Speed Name',
  'Reorder Playback Speed',
  'Playback Speed'
])

// SponsorBlock strings shown on its segment categories subpage.
const SPONSORBLOCK_CATEGORY_KEYS = new Set([
  'Segment Categories', 'Skip Options', 'Category Color', 'Custom Color', 'Color Palette', 'Color Palettes', 'Category Descriptions'
])

const YT_DLP_STREAMING_KEYS = new Set([
  'yt-dlp Streaming',
  'Parallel Segment Loading',
  'Upcoming Videos to Preload',
  'Upcoming RSS Episodes to Preload',
  'Concurrent Preloads',
  'Ask Before Preloading Large Playlists',
  'Pause Preloading on Metered Networks'
])

export const SETTINGS_SEARCH_SOURCES = {
  general: [{
    type: 'general',
    key: 'Settings.General Settings',
    include: GENERAL_BEHAVIOR_TAB_KEYS,
    tab: 'behavior'
  }, {
    type: 'context-menu-search',
    key: 'Settings.Context Menu Search Settings',
    tab: 'behavior'
  }, {
    type: 'general',
    key: 'Settings.General Settings',
    include: GENERAL_TABS_TAB_KEYS,
    tab: 'tabs'
  }, {
    type: 'theme',
    key: 'Settings.Theme Settings',
    include: GENERAL_TABS_TAB_THEME_KEYS,
    tab: 'tabs'
  }, {
    type: 'tab-unloading',
    key: 'Settings.Tab Unloading',
    include: new Set(['Automatically unload tabs', 'Memory threshold', 'Tabs to unload']),
    electronOnly: true,
    capacitorSupported: true,
    tab: 'tabs'
  }, {
    type: 'general',
    key: 'Settings.General Settings',
    include: GENERAL_NOTIFICATIONS_TAB_KEYS,
    tab: 'notifications'
  }, {
    type: 'theme',
    key: 'Settings.Theme Settings',
    include: GENERAL_NOTIFICATIONS_TAB_THEME_KEYS,
    tab: 'notifications'
  }, {
    type: 'subscription',
    key: 'Settings.Subscription Settings',
    include: GENERAL_NOTIFICATIONS_TAB_SUBSCRIPTION_PATHS,
    tab: 'notifications'
  }, {
    type: 'general',
    key: 'Settings.General Settings',
    include: GENERAL_LANGUAGE_TAB_KEYS,
    tab: 'language'
  }, {
    type: 'general',
    key: 'Settings.General Settings',
    include: new Set(['General Settings'])
  }, ...Object.entries(GENERAL_SECTION_TABS).map(([tab, include]) => ({
    type: 'general-sections',
    key: 'Settings.General Settings.Sections',
    include,
    tab
  }))],
  appearance: [{
    type: 'theme',
    key: 'Settings.Theme Settings',
    include: THEME_TAB_KEYS,
    tab: 'theme'
  }, {
    type: 'theme',
    key: 'Settings.Theme Settings',
    exclude: new Set([
      'Sections',
      ...THEME_GALLERY_KEYS,
      ...THEME_TAB_KEYS,
      ...NAVIGATION_TAB_THEME_KEYS,
      ...VIDEO_LISTS_TAB_THEME_KEYS,
      ...PLAYER_CONTROLS_TAB_THEME_KEYS,
      ...GENERAL_TABS_TAB_THEME_KEYS,
      ...GENERAL_NOTIFICATIONS_TAB_THEME_KEYS
    ]),
    tab: 'layout'
  }, {
    type: 'theme',
    key: 'Settings.Theme Settings',
    include: NAVIGATION_TAB_THEME_KEYS,
    tab: 'navigation'
  }, {
    type: 'theme',
    key: 'Settings.Theme Settings',
    include: VIDEO_LISTS_TAB_THEME_KEYS,
    tab: 'video-lists'
  }, {
    type: 'theme',
    key: 'Settings.Theme Settings',
    include: THEME_GALLERY_KEYS,
    subpage: 'theme',
    tab: 'theme'
  }, {
    type: 'general',
    key: 'Settings.General Settings',
    include: LAYOUT_TAB_GENERAL_KEYS,
    tab: 'layout'
  }, {
    type: 'general',
    key: 'Settings.General Settings',
    include: GENERAL_APPEARANCE_KEYS,
    exclude: new Set(['Navigation', ...LAYOUT_TAB_GENERAL_KEYS]),
    tab: 'video-lists'
  }, {
    type: 'distraction',
    key: 'Settings.Distraction Free Settings',
    include: VIDEO_LISTS_TAB_DISTRACTION_KEYS,
    tab: 'video-lists'
  }, {
    type: 'page-view-types',
    key: 'Settings.General Settings.Video View Type',
    include: new Set(['Per-Page View Types']),
    subpage: 'page-view-types',
    tab: 'video-lists'
  }, {
    // The navigation and quick settings customizers have one tab each, so the
    // labels in subpageKeys, which name that tab, highlight the subpage.
    type: 'navigation',
    key: 'Settings.General Settings.Navigation',
    include: new Set(['Navigation', 'Customize Navigation', 'Show Active Subscriptions', 'Add Item', 'Hide Navigation Bar On Scroll', 'Navigation Bar Labels', 'Floating Navigation Bar', 'Phone History Buttons']),
    subpage: 'customize-navigation',
    subpageKeys: new Set(['Navigation']),
    // The options of one layout only show in its preview.
    subpagePreviewModes: {
      'Show Active Subscriptions': 'desktop',
      'Hide Navigation Bar On Scroll': 'mobile',
      'Navigation Bar Labels': 'mobile',
      'Floating Navigation Bar': 'mobile',
      'Phone History Buttons': 'mobile',
    },
    tab: 'navigation'
  }, {
    type: 'quick-settings',
    key: 'Settings.Quick Settings',
    include: new Set(['Quick Settings', 'Customize Quick Settings', 'Add Setting']),
    subpage: 'customize-quick-settings',
    subpageKeys: new Set(['Quick Settings']),
    tab: 'navigation'
  }],
  playback: [{
    // Section headings that no setting label repeats
    type: 'player-sections',
    key: 'Settings.Player Settings.Sections',
    include: new Set(['Player Controls']),
    tab: 'controls'
  }, {
    type: 'player',
    key: 'Settings.Player Settings',
    exclude: new Set([
      'Proxy Videos Through Invidious',
      'Sections',
      'Caption Appearance',
      // Short labels, descriptions, and group titles that read well only in
      // their group. Search lists the full labels below instead, which
      // contain the short ones, except for the Center Play Button.
      'Player Controls',
      'Display Play Button In Video Player',
      'Voice-over Translation',
      ...PLAYER_CONTROLS_TAB_KEYS,
      ...PLAYER_VIEWING_TAB_KEYS,
      ...QUICK_PLAYBACK_SPEED_SUBPAGE_KEYS,
      ...QUICK_PLAYBACK_SPEED_ITEM_KEYS,
      ...YT_DLP_STREAMING_KEYS
    ]),
    tab: 'playback'
  }, {
    // Switches that use a label the rest of the app shares
    type: 'global-labels',
    key: 'Global',
    include: new Set(['Ambient Mode']),
    tab: 'playback'
  }, {
    type: 'player',
    key: 'Settings.Player Settings',
    include: PLAYER_CONTROLS_TAB_KEYS,
    exclude: new Set(['Display Play Button In Video Player']),
    tab: 'controls'
  }, {
    type: 'player',
    key: 'Settings.Player Settings',
    include: PLAYER_VIEWING_TAB_KEYS,
    tab: 'viewing'
  }, {
    type: 'player-controls',
    key: 'Settings.Player Settings.Player Controls',
    include: new Set(['Seek Bar Filmstrip', 'Center Play Button', 'Cast To']),
    tab: 'controls'
  }, {
    // Player Controls switches that use their player control's own label
    type: 'player-control-labels',
    key: 'Video.Player',
    include: new Set(['Volume Boost', 'Music Mode', 'Hide Video', 'Rotate Video', 'Rotate Screen']),
    tab: 'controls'
  }, {
    type: 'theme',
    key: 'Settings.Theme Settings',
    include: PLAYER_CONTROLS_TAB_THEME_KEYS,
    tab: 'controls'
  }, {
    type: 'interface-customizer',
    key: 'Settings.Interface Customizer',
    include: new Set(['Customize Player']),
    subpage: 'customize-player',
    tab: 'controls'
  }, {
    // The labels in subpageTabKeys name the subpage's tab, which the result highlights.
    type: 'control-bar',
    key: 'Settings.Control Bar',
    include: new Set(['Title', 'Customize']),
    subpage: 'customize-player',
    subpageTab: 'controlBar',
    subpageTabKeys: new Set(['Title', 'Customize']),
    tab: 'controls'
  }, {
    type: 'fullscreen-actions',
    key: 'Settings.Fullscreen Actions',
    include: new Set(['Title', 'Customize', 'Add Action', 'Quick Bookmark']),
    subpage: 'customize-player',
    subpageTab: 'fullscreenActions',
    subpageTabKeys: new Set(['Title', 'Customize']),
    tab: 'controls'
  }, {
    type: 'mini-player-controls',
    key: 'Settings.Mini Player Controls',
    include: new Set(['Title', 'Customize', 'Add Button']),
    subpage: 'customize-player',
    subpageTab: 'miniPlayer',
    subpageTabKeys: new Set(['Title', 'Customize']),
    tab: 'controls'
  }, {
    type: 'media-notification',
    key: 'Settings.Media Notification',
    // Its Add button shares the mini player's label, whose result search keeps.
    include: new Set(['Title', 'Customize']),
    subpage: 'customize-player',
    subpageTab: 'mediaNotification',
    subpageTabKeys: new Set(['Title', 'Customize']),
    tab: 'controls'
  }, {
    type: 'player',
    key: 'Settings.Player Settings',
    include: QUICK_PLAYBACK_SPEED_SUBPAGE_KEYS,
    subpage: 'quick-playback-speed',
    tab: 'playback'
  }, {
    type: 'distraction',
    key: 'Settings.Distraction Free Settings',
    include: PLAYER_INTERFACE_KEYS,
    tab: 'viewing'
  }, {
    type: 'caption-appearance',
    key: 'Settings.Player Settings.Caption Appearance',
    tab: 'captions'
  }],
  subscriptions: [{
    type: 'subscription',
    key: 'Settings.Subscription Settings',
    exclude: GENERAL_NOTIFICATIONS_TAB_SUBSCRIPTION_PATHS,
    tab: 'feeds'
  }, {
    // The customizer has one tab, which its Title names.
    type: 'subscription-tabs',
    key: 'Settings.Subscription Tabs',
    include: new Set(['Title', 'Customize']),
    subpage: 'customize-subscription-tabs',
    subpageKeys: new Set(['Title']),
    tab: 'feeds'
  }, {
    type: 'channel',
    key: 'Settings.Channel Settings',
    tab: 'channels'
  }, {
    type: 'channel-speed-import',
    key: 'Settings.Data Settings',
    include: new Set(['Import channel playback speeds']),
    tab: 'channels'
  }],
  download: [{
    type: 'download',
    key: 'Settings.Download Settings'
  }, {
    type: 'automatic-downloads',
    key: 'Settings.Download Settings',
    include: new Set(['Automatic Downloads', 'Automatic Download Conditions', 'Automatic Downloads Require Charging']),
    subpage: 'automatic-downloads'
  }, {
    type: 'download-templates',
    key: 'Settings.Download Settings',
    include: new Set(['Download Templates']),
    subpage: 'download-templates'
  }, {
    type: 'thumbnail-saving',
    key: 'Settings.Thumbnail Saving'
  }],
  focus: [{
    type: 'distraction',
    key: 'Settings.Distraction Free Settings',
    exclude: new Set([
      'Hide Active Subscriptions',
      'Digital Wellbeing',
      // The chips' short names; search lists their switches' full labels.
      'Chips',
      ...PLAYER_INTERFACE_KEYS,
      ...VIDEO_LISTS_TAB_DISTRACTION_KEYS
    ]),
    tab: 'distraction'
  }, {
    type: 'digital-wellbeing',
    key: 'Settings.Distraction Free Settings.Digital Wellbeing',
    tab: 'wellbeing'
  }, {
    type: 'digital-wellbeing-heading',
    key: 'Settings.Distraction Free Settings.Sections',
    include: new Set(['Digital Wellbeing']),
    tab: 'wellbeing'
  }, {
    type: 'parental-control',
    key: 'Settings.Parental Control Settings',
    tab: 'parental'
  }],
  'add-ons': [{
    type: 'sponsor-block',
    key: 'Settings.SponsorBlock Settings',
    exclude: SPONSORBLOCK_CATEGORY_KEYS
  }, {
    type: 'sponsor-block',
    key: 'Settings.SponsorBlock Settings',
    include: SPONSORBLOCK_CATEGORY_KEYS,
    subpage: 'sponsorblock-categories'
  }, {
    type: 'return-youtube-dislike',
    key: 'Settings.Return YouTube Dislike Settings'
  }, {
    type: 'ai-slop-list',
    key: 'Settings.AiSList Settings'
  }, {
    type: 'player',
    key: 'Settings.Player Settings',
    include: new Set(['Voice-over Translation']),
    electronOnly: true,
    capacitorSupported: true
  }],
  privacy: [{
    type: 'privacy',
    key: 'Settings.Privacy Settings',
    exclude: PRIVACY_STORAGE_KEYS
  }, {
    type: 'general',
    key: 'Settings.General Settings',
    include: GENERAL_PRIVACY_KEYS
  }],
  data: [{
    type: 'data',
    key: 'Settings.Data Settings',
    exclude: new Set([...DATA_STORAGE_KEYS, ...SCHEDULED_BACKUP_KEYS]),
    tab: 'data'
  }, {
    type: 'data',
    key: 'Settings.Data Settings',
    include: SCHEDULED_BACKUP_KEYS,
    electronOnly: true,
    tab: 'data'
  }, {
    type: 'storage',
    key: 'Settings.Storage Settings',
    tab: 'storage'
  }, {
    type: 'privacy',
    key: 'Settings.Privacy Settings',
    include: PRIVACY_STORAGE_KEYS,
    tab: 'storage'
  }, {
    type: 'data',
    key: 'Settings.Data Settings',
    include: DATA_STORAGE_KEYS,
    electronOnly: true,
    tab: 'storage'
  }],
  sync: [{
    type: 'sync',
    key: 'Settings.Sync Settings',
    tab: 'sync'
  }, {
    type: 'youtube-account',
    key: 'Settings.YouTube Account Settings',
    include: new Set(['YouTube Account Settings', 'Sign In', 'Sign Out', 'Sync Subscriptions', 'Sync Playlists', 'YouTube Watch History', 'Add to YouTube Watch History', 'Import Watch History', 'Show Ratings From YouTube', 'Watch Posted Comments', 'Play With Account']),
    electronOnly: true,
    capacitorSupported: true,
    tab: 'youtube-account'
  }, {
    type: 'twitch-account',
    key: 'Settings.Twitch Account Settings',
    include: new Set(['Twitch Account Settings', 'Sign In', 'Sign Out', 'Sync Follows', 'Earn Channel Points']),
    electronOnly: true,
    capacitorSupported: true,
    tab: 'twitch-account'
  }, {
    type: 'odysee-account',
    key: 'Settings.Odysee Account Settings',
    include: new Set(['Odysee Account Settings', 'Sign In', 'Sign Out', 'Sync Follows']),
    electronOnly: true,
    capacitorSupported: true,
    tab: 'odysee-account'
  }],
  advanced: [{
    type: 'general',
    key: 'Settings.General Settings',
    include: GENERAL_PROVIDER_KEYS,
    tab: 'providers'
  }, {
    type: 'player',
    key: 'Settings.Player Settings',
    include: new Set(['Proxy Videos Through Invidious']),
    tab: 'providers'
  }, {
    type: 'external-player',
    key: 'Settings.External Player Settings',
    electronOnly: true,
    tab: 'external'
  }, {
    type: 'external-software',
    key: 'Settings.External Software Settings',
    exclude: new Set(['Managed Tool Errors']),
    electronOnly: true,
    tab: 'external'
  }, {
    type: 'yt-dlp-streaming',
    key: 'Settings.Player Settings',
    include: YT_DLP_STREAMING_KEYS,
    electronOnly: true,
    tab: 'providers'
  }, {
    type: 'proxy',
    key: 'Settings.Proxy Settings',
    capacitorSupported: true,
    electronOnly: true,
    tab: 'providers'
  }, {
    type: 'experimental',
    key: 'Settings.Experimental Settings',
    electronOnly: true,
    tab: 'troubleshooting'
  }, {
    type: 'diagnostics',
    key: 'Settings.Diagnostics',
    include: new Set(['Diagnostics', 'Enable Logging', 'Copy Report', 'Save Report', 'Clear Log']),
    tab: 'troubleshooting'
  }]
}

// Search labels, by source type, whose control shows a shorter label, mapped to the control's
// setting key so a result can still highlight it.
export const SETTINGS_SEARCH_SETTING_KEYS = {
  // The switch shows the inverse of the setting, which sync names by its stored value.
  navigation: {
    'Settings.General Settings.Navigation.Hide Navigation Bar On Scroll': 'alwaysShowNavigationBar'
  },
  subscription: {
    'Settings.Subscription Settings.Platforms.Auto Refresh Interval': 'platformFeedAutoRefreshInterval',
    'Settings.Subscription Settings.RSS Feeds Auto Refresh Interval': 'rssFeedsAutoRefreshInterval',
    'Settings.Subscription Settings.Videos Auto Refresh Interval': 'subscriptionFeedAutoRefreshInterval',
    'Settings.Subscription Settings.Shorts Auto Refresh Interval': 'subscriptionShortsAutoRefreshInterval',
    'Settings.Subscription Settings.Live Auto Refresh Interval': 'subscriptionLiveAutoRefreshInterval',
    'Settings.Subscription Settings.Posts Auto Refresh Interval': 'subscriptionPostsAutoRefreshInterval'
  },
  // The Player Controls switches show the names of the player controls they
  // add, so these labels find them by setting.
  player: {
    'Settings.Player Settings.Mono Audio': 'showMonoAudioToggle',
    'Settings.Player Settings.Skip Silence': 'showSkipSilenceButton',
    'Settings.Player Settings.Enable Skip Silence by Default': 'enableSkipSilenceByDefault',
    'Settings.Player Settings.Enable Google Cast': 'castProtocols',
    'Settings.Player Settings.Enable FCast': 'castProtocols',
    'Settings.Player Settings.Enable DLNA Casting': 'castProtocols',
    'Settings.Player Settings.Lights Off': 'showLightsOffToggle',
    'Settings.Player Settings.Mirror Video': 'showMirrorVideoToggle'
  },
  'player-control-labels': {
    'Video.Player.Volume Boost.Volume Boost': 'showVolumeBoostToggle',
    'Video.Player.Music Mode': 'showMusicModeToggle',
    'Video.Player.Hide Video': 'showHideVideoToggle',
    'Video.Player.Rotate Video.Rotate Video': 'showRotateVideoMenu',
    'Video.Player.Rotate Screen': 'showRotateScreenButton'
  },
  'player-controls': {
    'Settings.Player Settings.Player Controls.Seek Bar Filmstrip': 'showSeekBarFilmstrip',
    'Settings.Player Settings.Player Controls.Center Play Button': 'displayVideoPlayButton'
  },
  // The System Tray options only show in its menu.
  general: {
    'Settings.General Settings.System Tray': 'useTrayIcon'
  },
  // Chips whose visible text their full label doesn't contain add it to their name.
  distraction: {
    'Settings.Distraction Free Settings.Hide Recommended Videos': 'hideRecommendedVideos',
    'Settings.Distraction Free Settings.Hide Videos on Watch': 'hideWatchedSubs'
  },
  channel: {
    'Settings.Channel Settings.Auto Save Playback Speed': 'autoUpdateChannelPlaybackSpeeds',
    'Settings.Channel Settings.Auto Save Video Quality': 'autoUpdateChannelVideoQualities',
    'Settings.Channel Settings.Auto Save Audio Track': 'autoUpdateChannelAudioTracks',
    'Settings.Channel Settings.Auto Save Subtitles State': 'autoUpdateChannelSubtitlesStates',
    'Settings.Channel Settings.Auto Save Volume': 'autoUpdateChannelVolumes'
  }
}

// Messages that search matches as details of a setting, by the setting's message key
export const SETTINGS_SEARCH_EXTRA_DETAILS = {
  'Global.Ambient Mode': 'Tooltips.Player Settings.Ambient Mode',
  'Settings.Data Settings.Import Subscriptions': 'Settings.Data Settings.Import subscriptions formats',
  'Settings.Data Settings.Import History': 'Settings.Data Settings.Import history formats',
  'Settings.Data Settings.Import Playlists': 'Settings.Data Settings.Import playlists formats',
  'Settings.Data Settings.Import search history': 'Settings.Data Settings.Import search history formats'
}

// Titles of the subpages that search results open, for their location
export const SETTINGS_SEARCH_SUBPAGE_TITLES = {
  'quick-playback-speed': 'Settings.Player Settings.Quick Playback Speed Bar Manager',
  theme: 'Settings.Theme Settings.Theme and Colors',
  'page-view-types': 'Settings.General Settings.Video View Type.Per-Page View Types',
  'customize-navigation': 'Settings.General Settings.Navigation.Customize Navigation',
  'customize-quick-settings': 'Settings.Quick Settings.Customize Quick Settings',
  'customize-player': 'Settings.Interface Customizer.Customize Player',
  'customize-subscription-tabs': 'Settings.Subscription Tabs.Customize',
  'automatic-downloads': 'Settings.Download Settings.Automatic Downloads',
  'download-templates': 'Settings.Download Settings.Download Templates',
  'sponsorblock-categories': 'Settings.SponsorBlock Settings.Segment Categories'
}

export const SETTINGS_SEARCH_SELECT_GROUP_LABELS = {
  // Leaves out the conditions, such as While charging.
  'automatic-downloads': {
    'Automatic Download Conditions': ['Download Automatically Only']
  },
  // Leaves out the select's options, such as Hidden.
  navigation: {
    'Phone History Buttons': ['Phone History Buttons']
  },
  // Leaves out the menus' options, such as Off and 90° right.
  'player-control-labels': {
    'Volume Boost': ['Volume Boost'],
    'Rotate Video': ['Rotate Video']
  },
  // Leaves out select options such as Off and Always.
  'digital-wellbeing': {
    '': [
      'Grayscale',
      'Apply Grayscale To',
      'Daily Watch Time Limit',
      'Count Watch Time From',
      'Daily Shorts Limit',
      'When a Limit Is Reached',
      'Take a Break Reminder',
      'Break Reminder Action',
      'Bedtime Reminder',
      'Bedtime Start',
      'Bedtime End',
      'Wait Until the Video Ends',
      'Silence Upload Notifications at Bedtime',
      'Stop Autoplay at Bedtime and After the Daily Limit'
    ]
  },
  sync: {
    '': [
      'Sync Settings', 'Enable Sync', 'Server URL', 'Username', 'Privacy Passphrase',
      'Log In', 'Register', 'Privacy Policy',
      // The steps of pairing, and the buttons of each device, tab and dialog,
      // only show during those flows, so search lists where they start.
      'Pair Another Device', 'Pair With Existing Device',
      'Sync Automatically', 'Move Sync Now to App Header', 'Watch stats', 'Profiles', 'Open Tabs', 'Use Shared Tabs',
      'Open All Tabs', 'Sync Now', 'Disconnect', 'Delete Account',
      'Devices', 'Activity', 'Refresh Devices', 'Change Password', 'Enable Automatic Sync'
    ]
  },
  general: {
    'Stream Extraction Method': ['Stream Extraction Method'],
    'Built-in Streams': ['Built-in Streams'],
    'System Tray': ['System Tray', 'Show Icon', 'Close to Tray', 'Minimize to Tray'],
    'Mobile Layout': ['Mobile Layout'],
    'Default Comment Order': ['Default Comment Order'],
    'New Tab Position': ['New Tab Position'],
    'Tab Close Focus': ['Tab Close Focus'],
    'Startup Behavior': ['Startup Behavior'],
    Notifications: ['Notifications'],
    'Reduced Motion': ['Reduced Motion'],
    'Avoid translation': ['Avoid translation', 'Untranslated Languages'],
    'Content Language': ['Content Language'],
    'Comment Translation': ['Translation', 'Translation Service', 'Download Language', 'Download Models', 'Language Models', 'Offer Translations For', 'Translate Automatically', 'Never Translate'],
    'Preferred API Backend': ['Preferred API Backend'],
    'Yattee Server': ['Server URL', 'Username', 'Password', 'Proxy Videos', 'Test Connection'],
    'Playlist View Type': ['Playlist View Type'],
    'Video View Type': ['Video View Type'],
    'Grid Columns': ['Grid Columns', 'Playlist Grid Columns'],
    'Thumbnail Preference': ['Thumbnail Preference'],
    'Link Underlines': ['Link Underlines'],
    'Extra Thumbnail Action Button': ['Extra Thumbnail Action Button'],
    'External Link Handling': ['External Link Handling']
  },
  theme: {
    'Tab Layout': ['Tab Layout'],
    'Tab Loading Indicator': ['Tab Loading Indicator'],
    'Toast Position': ['Toast Position'],
    'Modal Backdrop': ['Modal Backdrop'],
    'Base Theme': ['Base Theme'],
    'Icon Pack': ['Icon Pack'],
    Font: ['App Font'],
    'Main Color Theme': ['Main Color Theme'],
    'Custom Theme': ['Create Custom Theme', 'Edit Custom Theme']
  },
  player: {
    'Caption Appearance': [],
    'Default Viewing Mode': ['Default Viewing Mode', 'Tooltip'],
    'Auto Picture in Picture': ['Auto Picture in Picture'],
    'Picture in Picture Buttons': ['Picture in Picture Buttons'],
    'Swipe Gestures': ['Left', 'Right', 'Fullscreen Brightness'],
    'Default Media Format': ['Default Media Format'],
    'Default Quality': ['Default Quality'],
    'Quality Limit on Metered Networks': ['Quality Limit on Metered Networks'],
    'Quality Limit While Roaming': ['Quality Limit While Roaming'],
    'Screenshot.Modes': [],
    'Landscape Rotation Modes': [],
    Buffering: ['Buffering', 'Preset', 'Buffer Ahead', 'Rewind Buffer', 'Buffer Before Playing'],
    'Data Saver': ['Data Saver'],
    // Leaves out the attribution and the language names.
    'Voice-over Translation': ['Title', 'Enable', 'Prepare in Background', 'Language', 'Voice Volume', 'Original Volume']
  },
  channel: {
    '': [
      'Channel Settings',
      'Enable Channel Playback Settings',
      'Auto Save Changes',
      'Auto Save Playback Speed',
      'Auto Save Video Quality',
      'Auto Save Audio Track',
      'Auto Save Subtitles State',
      'Auto Save Volume'
    ]
  },
  download: {
    '': [
      'Download Settings',
      'Enable Downloads',
      'Download Folder',
      'Concurrent Downloads',
      'Bandwidth Limit',
      'Global Additional yt-dlp Arguments',
      'Remove Watched Videos',
      'Remove Listened Episodes'
    ]
  },
  data: {
    '': [
      ...SCHEDULED_BACKUP_KEYS,
      ...DATA_STORAGE_KEYS,
      'Data Settings',
      'Export backup',
      'Import backup',
      'Import YouTube Takeout ZIP',
      'Import Subscriptions',
      'Export Subscriptions',
      'Import History',
      'Export History',
      'Import Playlists',
      'Export Playlists',
      'Search history',
      'Import search history',
      'Export search history',
      'Import Settings',
      'Export Settings'
    ]
  },
  'caption-appearance': {
    Anchor: ['Anchor'],
    Colors: [],
    'Edge Style': ['Edge Style'],
    'Font Family': ['Font Family']
  },
  'external-player': { Players: [] },
  'external-software': {
    Sources: [],
    'Update Modes': [],
    'Cookie Sources': [],
    'Cookie Uses': ['Use Cookies For']
  },
  distraction: { 'Blocked Items': ['Blocked Items'], Level: ['Level'], 'Video Description Modes': [] },
  privacy: { 'Watched Progress Saving Mode.Modes': [] },
  'sponsor-block': { 'Skip Options': ['Skip Option'], 'Color Palettes': [], 'Category Descriptions': [] }
}

export const SETTINGS_SEARCH_EXCLUDED_MESSAGE_PATHS = {
  // Options of the video description select, and the buttons of the blocked items list
  distraction: new Set([
    'Sections.Digital Wellbeing', 'Sections.Visible While Paused', 'Hide', 'Collapsed', 'Expanded', 'Add', 'Remove',
    // No section has this heading.
    'Sections.Side Bar'
  ]),
  'context-menu-search': new Set(['Engine Name', 'Search URL', 'Add Engine']),
  password: new Set(['Confirm Password']),
  // Statuses, the chart's description, and the buttons of each storage item, which name no setting
  storage: new Set([
    'Shown Total', 'Everything Else', 'Calculating', 'Not Available', 'In Memory', 'Managed By Electron',
    'Included In Category', 'Clear Records', 'Clear Cache', 'Storage Breakdown', 'Cleanup Complete',
    // Only in the chart, which hides them when empty and combines the smallest parts
    'Download Tools', 'Browser Runtime Data', 'Other Profile Files', 'Other App Files'
  ]),
  player: new Set(['Playback Speed Name', 'Use Automatic Playback Speed Name']),
  'sponsor-block': new Set(['Generated SponsorBlock User ID Copy Button']),
  // The end of the range limit, which only reads well beside its start
  subscription: new Set(['Auto Refresh Interval', 'To']),
  'caption-appearance': new Set(['Application Language', 'Default']),
  'external-software': new Set([
    'Download yt-dlp',
    'Update yt-dlp',
    'Downloading yt-dlp',
    'Download FFmpeg',
    'Update FFmpeg',
    'Downloading FFmpeg',
    'Download FFmpeg and FFprobe',
    'Update FFmpeg and FFprobe',
    'Downloading FFmpeg and FFprobe',
    'Select Browser'
  ])
}
