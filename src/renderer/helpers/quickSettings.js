import { normalizeToastPosition, TOAST_POSITION_ICONS, TOAST_POSITION_VALUES } from '../constants/toastPosition.js'
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from './appFont.js'
import {
  getHoldPlaybackRateMultiplierNames,
  HOLD_PLAYBACK_RATE_MULTIPLIERS,
  normalizeHoldPlaybackRateMultiplier,
} from './holdPlaybackRate.js'
import { isMobileWeb } from './mobilePlayer.js'
import { BLOCKED_ITEMS_MODE_ICONS, MEDIA_FORMAT_ICONS, VISIBILITY_MODE_ICONS } from './settingOptionIcons.js'
import { THUMBNAIL_PREVIEW_LABELS } from './thumbnailPreview.js'

const CORE_QUICK_SETTINGS = [
  ['baseTheme', 'appearance', 'Settings.Theme Settings.Base Theme.Base Theme', { control: 'select', icon: ['fas', 'palette'] }],
  ['systemLightTheme', 'appearance', 'Settings.Theme Settings.Light Theme', { control: 'select', icon: ['fas', 'sun'] }],
  ['systemDarkTheme', 'appearance', 'Settings.Theme Settings.Dark Theme', { control: 'select', icon: ['fas', 'moon'] }],
  ['mainColor', 'appearance', 'Settings.Theme Settings.Main Color Theme.Main Color Theme', { control: 'select', icon: ['fas', 'palette'] }],
  ['secColor', 'appearance', 'Settings.Theme Settings.Secondary Color Theme', { control: 'select', icon: ['fas', 'palette'] }],
  ['uiScale', 'appearance', 'Settings.Theme Settings.UI Scale', { control: 'slider', electronOnly: true, capacitorSupported: true, icon: ['fas', 'sliders'] }],
  ['thumbnailSize', 'appearance', 'Settings.Theme Settings.Thumbnail Size', { control: 'slider', icon: ['fas', 'photo-film'] }],
  ['playlistThumbnailSize', 'appearance', 'Settings.Theme Settings.Playlist Thumbnail Size', { control: 'slider', icon: ['fas', 'photo-film'] }],
  ['defaultQuality', 'playback', 'Settings.Player Settings.Default Quality.Default Quality', { control: 'select', icon: ['fas', 'photo-film'] }],
  ['defaultPlayback', 'playback', 'Settings.Player Settings.Default Playback Rate', { control: 'slider', icon: ['fas', 'gauge-high'] }],
  ['playNextVideo', 'playback', 'Settings.Player Settings.Play Next Video', { control: 'toggle', icon: ['fas', 'forward-step'] }],
  ['enableSubtitlesByDefault', 'playback', 'Settings.Player Settings.Turn on Subtitles by Default', { control: 'toggle', icon: ['fas', 'closed-captioning'] }],
  ['listType', 'content', 'Settings.General Settings.Video View Type.Video View Type', { control: 'select', icon: ['fas', 'border-all'] }],
  ['playlistViewType', 'content', 'Settings.General Settings.Playlist View Type.Playlist View Type', { control: 'select', icon: ['fas', 'list'] }],
  ['hideRecommendedVideos', 'content', 'Settings.Distraction Free Settings.Hide Recommended Videos', { control: 'toggle', icon: ['fas', 'eye-slash'] }],
  ['hideComments', 'content', 'Settings.Distraction Free Settings.Hide Comments', { control: 'toggle', icon: ['fas', 'comment'] }],
  ['currentLocale', 'language', 'Settings.General Settings.Locale Preference', { control: 'select', icon: ['fas', 'language'] }],
  ['region', 'language', 'Settings.General Settings.Region for Trending', { control: 'select', icon: ['fas', 'globe'] }],
  ['useProxy', 'advanced', 'Settings.Proxy Settings.Enable Tor / Proxy', { control: 'toggle', electronOnly: true, capacitorSupported: true, iosUnsupported: true, icon: ['fas', 'globe'] }],
]

export const BASIC_QUICK_SETTING_DEFINITIONS = Object.freeze([
  {
    id: 'defaultVideoFormat',
    section: 'playback',
    labelKey: 'Settings.Player Settings.Default Media Format.Default Media Format',
    control: 'select',
    values: ['dash', 'legacy', 'audio'],
    optionLabelKeys: [
      'Settings.Player Settings.Default Media Format.Dash Formats',
      'Settings.Player Settings.Default Media Format.Legacy Formats',
      'Settings.Player Settings.Default Media Format.Audio Formats',
    ],
    optionIcons: MEDIA_FORMAT_ICONS,
    icon: ['fas', 'file-video'],
  },
  {
    id: 'iconPack',
    section: 'appearance',
    labelKey: 'Settings.Theme Settings.Icon Pack.Icon Pack',
    control: 'select',
    values: ['material', 'remix'],
    optionLabelKeys: [
      'Settings.Theme Settings.Icon Pack.Material Symbols',
      'Settings.Theme Settings.Icon Pack.Remix Icon',
    ],
    icon: ['fas', 'icons'],
  },
  {
    id: 'fontSize',
    section: 'appearance',
    labelKey: 'Settings.Theme Settings.Font Size',
    control: 'slider',
    min: MIN_FONT_SIZE,
    max: MAX_FONT_SIZE,
    step: 5,
    extension: '%',
    icon: ['fas', 'font'],
  },
  {
    id: 'uiRoundness',
    section: 'appearance',
    labelKey: 'Settings.Theme Settings.UI Roundness',
    control: 'slider',
    min: 0,
    max: 200,
    step: 5,
    extension: '%',
    icon: ['fas', 'palette'],
  },
  {
    id: 'animationSpeed',
    section: 'appearance',
    labelKey: 'Settings.Theme Settings.Animation Speed',
    control: 'slider',
    min: 25,
    max: 200,
    step: 5,
    extension: '%',
    icon: ['fas', 'gauge-high'],
  },
  {
    id: 'reducedMotion',
    section: 'appearance',
    labelKey: 'Settings.General Settings.Reduced Motion.Reduced Motion',
    control: 'select',
    values: ['system', 'on', 'off'],
    optionLabelKeys: [
      'Settings.General Settings.Reduced Motion.System',
      'Settings.General Settings.Reduced Motion.Force On',
      'Settings.General Settings.Reduced Motion.Force Off',
    ],
    // The app follows the system preference for any unsupported value
    effectiveValue: settings => ['on', 'off'].includes(settings.reducedMotion) ? settings.reducedMotion : 'system',
    icon: ['fas', 'gauge'],
  },
  {
    id: 'toastPosition',
    section: 'appearance',
    labelKey: 'Settings.Theme Settings.Toast Position.Toast Position',
    control: 'select',
    values: TOAST_POSITION_VALUES,
    optionLabelKeys: [
      'Settings.Theme Settings.Toast Position.Bottom Left',
      'Settings.Theme Settings.Toast Position.Bottom Center',
      'Settings.Theme Settings.Toast Position.Bottom Right',
      'Settings.Theme Settings.Toast Position.Top Left',
      'Settings.Theme Settings.Toast Position.Top Center',
      'Settings.Theme Settings.Toast Position.Top Right',
    ],
    optionIcons: TOAST_POSITION_ICONS,
    effectiveValue: settings => normalizeToastPosition(settings.toastPosition),
    icon: ['fas', 'message'],
  },
  {
    id: 'aiVideoSummaryMode',
    section: 'content',
    labelKey: 'Settings.Distraction Free Settings.AI Video Summaries',
    control: 'select',
    values: ['hide', 'collapsed', 'expanded'],
    optionLabelKeys: [
      'Settings.Distraction Free Settings.Hide',
      'Settings.Distraction Free Settings.Collapsed',
      'Settings.Distraction Free Settings.Expanded',
    ],
    optionIcons: VISIBILITY_MODE_ICONS,
    icon: ['fas', 'robot'],
  },
  {
    id: 'blockedItemsMode',
    section: 'content',
    labelKey: 'Settings.Distraction Free Settings.Blocked Items.Blocked Items',
    control: 'select',
    values: ['hide', 'blur', 'show'],
    optionLabelKeys: [
      'Settings.Distraction Free Settings.Blocked Items.Hide',
      'Settings.Distraction Free Settings.Blocked Items.Blur',
      'Settings.Distraction Free Settings.Blocked Items.Show',
    ],
    optionIcons: BLOCKED_ITEMS_MODE_ICONS,
    icon: ['fas', 'eye-slash'],
  },
  {
    id: 'videoDescriptionMode',
    section: 'content',
    labelKey: 'Settings.Distraction Free Settings.Video Descriptions',
    control: 'select',
    values: ['hide', 'collapsed', 'expanded'],
    optionLabelKeys: [
      'Settings.Distraction Free Settings.Video Description Modes.Hide',
      'Settings.Distraction Free Settings.Video Description Modes.Collapsed',
      'Settings.Distraction Free Settings.Video Description Modes.Expanded',
    ],
    optionIcons: VISIBILITY_MODE_ICONS,
    icon: ['fas', 'file-lines'],
  },
  ['hideSideBarOnWatchPages', 'Settings.Theme Settings.Hide Side Bar on Watch Pages', 'appearance', ['fas', 'eye-slash']],
  ['alwaysShowScrollbars', 'Settings.Theme Settings.Always Show Scrollbars', 'appearance', ['fas', 'sliders']],
  ['showToastTimeoutIndicator', 'Settings.Theme Settings.Show Toast Timeout Indicator', 'appearance', ['fas', 'message']],
  ['hideLabelsSideBar', 'Settings.Theme Settings.Hide Side Bar Labels', 'appearance', ['fas', 'bars']],
  ['useFrostedGlassPlayerUi', 'Settings.Theme Settings.Frosted Glass Player UI', 'appearance', ['fas', 'layer-group']],
  ['useSponsorBlock', 'Settings.SponsorBlock Settings.Enable SponsorBlock', 'add-ons', ['fas', 'forward']],
  ['useReturnYouTubeDislikes', 'Settings.Return YouTube Dislike Settings.Enable Return YouTube Dislike', 'add-ons', ['fas', 'thumbs-down']],
  ['rememberHistory', 'Settings.Privacy Settings.Remember History', 'privacy', ['fas', 'clock-rotate-left']],
  ['rememberSearchHistory', 'Settings.Privacy Settings.Remember Search History', 'privacy', ['fas', 'magnifying-glass']],
  ['rememberTabNavigationHistory', 'Settings.General Settings.Remember Tab Navigation History', 'privacy', ['fas', 'clock-rotate-left'], { electronOnly: true, capacitorSupported: true }],
  ['autoplayVideos', 'Settings.Player Settings.Autoplay Videos', 'playback', ['fas', 'play']],
  ['autoplayPlaylists', 'Settings.Player Settings.Autoplay Playlists', 'playback', ['fas', 'list']],
  ['skipUnavailablePlaylistVideos', 'Settings.Player Settings.Skip Unavailable Playlist Videos', 'playback', ['fas', 'forward-fast']],
  ['useCustomShortsPlayer', 'Settings.Player Settings.Use YouTube-style Shorts', 'playback', ['fas', 'smartphone']],
  ['loopShorts', 'Settings.Player Settings.Loop Shorts', 'playback', ['fas', 'replay'], { disabledWhen: settings => !settings.useCustomShortsPlayer }],
  ['autoplayNextShort', 'Settings.Player Settings.Autoplay Next Short', 'playback', ['fas', 'autoplay'], { disabledWhen: settings => !settings.useCustomShortsPlayer }],
  ['keepPlayerVisibleOnScroll', 'Settings.Player Settings.Keep Player Visible When Scrolling', 'playback', ['fas', 'compress']],
  ['rememberVolume', 'Settings.Player Settings.Remember Volume', 'playback', ['fas', 'volume-high'], { mobilePlayerUnsupported: true }],
  ['pauseWhenMuted', 'Settings.Player Settings.Pause When Muted', 'playback', ['fas', 'volume-xmark']],
  ['enableSkipSilenceByDefault', 'Settings.Player Settings.Enable Skip Silence by Default', 'playback', ['fas', 'volume-xmark'], { iosUnsupported: true, disabledWhen: settings => !settings.showSkipSilenceButton }],
  {
    id: 'holdPlaybackRateMultiplier',
    section: 'playback',
    labelKey: 'Settings.Player Settings.Hold to Speed Up.Hold to Speed Up',
    control: 'select',
    values: HOLD_PLAYBACK_RATE_MULTIPLIERS,
    optionLabels: getHoldPlaybackRateMultiplierNames,
    effectiveValue: settings => normalizeHoldPlaybackRateMultiplier(settings.holdPlaybackRateMultiplier),
    icon: ['fas', 'forward-fast'],
  },
  ['useQuickPlaybackSpeedBar', 'Settings.Player Settings.Use Quick Playback Speed Bar', 'playback', ['fas', 'sliders']],
  ['musicVisualizer', 'Settings.Player Settings.Music Visualizer', 'playback', ['fas', 'music']],
  ['useDeArrowTitles', 'Settings.SponsorBlock Settings.UseDeArrowTitles', 'add-ons', ['fas', 'pen']],
  ['useDeArrowThumbnails', 'Settings.SponsorBlock Settings.UseDeArrowThumbnails', 'add-ons', ['fas', 'photo-film']],
  ['ambientMode', 'Global.Ambient Mode', 'appearance', ['fas', 'palette']],
  ['expandedAmbientMode', 'Settings.Player Settings.Expanded Ambient Mode', 'appearance', ['fas', 'expand'], { disabledWhen: settings => !settings.ambientMode }],
  ['hideLiveChat', 'Settings.Distraction Free Settings.Hide Live Chat', 'content', ['fas', 'comment']],
  ['hideLiveChatReplay', 'Settings.Distraction Free Settings.Hide Live Chat Replay', 'content', ['fas', 'comment']],
  ['hideWatchedSubs', 'Settings.Distraction Free Settings.Hide Videos on Watch', 'content', ['fas', 'eye-slash']],
  ['hideWatchedInSearchAndRecommendations', 'Settings.Distraction Free Settings.Hide Watched in Search and Recommendations', 'content', ['fas', 'eye-slash']],
  ['hideSubscribedInUpNext', 'Settings.Distraction Free Settings.Hide Subscribed in Up Next', 'content', ['fas', 'subscriptions']],
  ['hideVideoViews', 'Settings.Distraction Free Settings.Hide Video Views', 'content', ['fas', 'eye']],
  ['hideVideoLikesAndDislikes', 'Settings.Distraction Free Settings.Hide Video Likes And Dislikes', 'content', ['fas', 'thumbs-up']],
  ['hideChannelAvatars', 'Settings.Distraction Free Settings.Hide Channel Avatars', 'content', ['fas', 'circle-user']],
  ['hideLiveStreams', 'Settings.Distraction Free Settings.Hide Live Streams', 'content', ['fas', 'tower-broadcast']],
  ['hideUpcomingPremieres', 'Settings.Distraction Free Settings.Hide Upcoming Premieres', 'content', ['fas', 'calendar-days']],
  ['hideChapters', 'Settings.Distraction Free Settings.Hide Chapters', 'content', ['fas', 'bars-progress']],
  ['showWatchDates', 'Settings.Distraction Free Settings.Show Watch Dates', 'content', ['fas', 'clock-rotate-left']],
  ['showDistractionFreeTitles', 'Settings.Distraction Free Settings.Display Titles Without Excessive Capitalisation', 'content', ['fas', 'font']],
  ['useAiSlopList', 'Settings.AiSList Settings.Hide AI Slop Channels', 'content', ['fas', 'users-slash']],
  ['showFamilyFriendlyOnly', 'Settings.Parental Control Settings.Show Family Friendly Only', 'content', ['fas', 'shield-halved'], { passwordProtected: true }],
  {
    id: 'thumbnailPreviewMode',
    section: 'content',
    labelKey: 'Settings.General Settings.Thumbnail Previews',
    control: 'select',
    values: Object.keys(THUMBNAIL_PREVIEW_LABELS),
    optionLabelKeys: Object.values(THUMBNAIL_PREVIEW_LABELS),
    icon: ['fas', 'film'],
  },
  {
    id: 'thumbnailDataSaverMode',
    section: 'content',
    labelKey: 'Settings.General Settings.Data Saver Thumbnails',
    control: 'select',
    values: ['off', 'metered', 'always'],
    optionLabelKeys: [
      'Settings.General Settings.Data Saver Thumbnail Modes.Off',
      'Settings.General Settings.Data Saver Thumbnail Modes.On Metered Networks',
      'Settings.General Settings.Data Saver Thumbnail Modes.Always',
    ],
    icon: ['fas', 'images'],
    // Only Android reports metered networks, elsewhere a switch toggles Always.
    withoutMeteredDetection: {
      control: 'toggle',
      effectiveValue: settings => settings.thumbnailDataSaverMode === 'always',
      toggleValues: ['off', 'always'],
    },
  },
  ['enableCaptionTranslations', 'Settings.Player Settings.Caption Appearance.Auto-select Translated Captions', 'language', ['fas', 'closed-captioning']],
  ['enableCommentTranslations', 'Settings.General Settings.Comment Translation.Enable', 'language', ['fas', 'language']],
  ['enableDescriptionTranslations', 'Settings.General Settings.Comment Translation.Enable Description Translations', 'language', ['fas', 'language']],
  ['enablePostTranslations', 'Settings.General Settings.Comment Translation.Enable Post Translations', 'language', ['fas', 'language']],
  ['autoTranslateComments', 'Settings.General Settings.Comment Translation.Auto-translate Comments', 'language', ['fas', 'language'], { disabledWhen: settings => !settings.enableCommentTranslations }],
  ['autoTranslateDescriptions', 'Settings.General Settings.Comment Translation.Auto-translate Descriptions', 'language', ['fas', 'language'], { disabledWhen: settings => !settings.enableDescriptionTranslations }],
  ['autoTranslatePosts', 'Settings.General Settings.Comment Translation.Auto-translate Posts', 'language', ['fas', 'language'], { disabledWhen: settings => !settings.enablePostTranslations }],
  ['enableLiveChatTranslations', 'Settings.General Settings.Comment Translation.Enable Live Chat Translations', 'language', ['fas', 'language']],
  ['autoTranslateLiveChat', 'Settings.General Settings.Comment Translation.Auto-translate Live Chat', 'language', ['fas', 'language'], { disabledWhen: settings => !settings.enableLiveChatTranslations }],
  ['useVoiceOverTranslation', 'Settings.Player Settings.Voice-over Translation.Enable', 'language', ['fas', 'headphones'], { electronOnly: true, capacitorSupported: true, iosUnsupported: true }],
  ['hideSubscriptionsShorts', 'Settings.Distraction Free Settings.Hide Subscriptions Shorts', 'content', ['fas', 'eye-slash']],
  ['hideSubscriptionsLive', 'Settings.Distraction Free Settings.Hide Subscriptions Live', 'content', ['fas', 'satellite-dish'], {
    disabledWhen: settings => settings.hideLiveStreams,
    // Hide Live Streams also hides live videos in Subscriptions
    effectiveValue: settings => settings.hideLiveStreams || settings.hideSubscriptionsLive,
  }],
  ['hideSubscriptionsCommunity', 'Settings.Distraction Free Settings.Hide Subscriptions Posts', 'content', ['fas', 'bullhorn']],
  ['fetchSubscriptionsAutomatically', 'Settings.Subscription Settings.Fetch Feed on Startup', 'content', ['fas', 'rss']],
  ['blurThumbnails', 'Settings.General Settings.Blur Thumbnails', 'content', ['fas', 'eye-slash']],
  ['backendFallback', 'Settings.General Settings.Fallback to Non-Preferred Backend on Failure', 'advanced', ['fas', 'server'], { electronOnly: true, capacitorSupported: true }],
].map(definition => Object.freeze(Array.isArray(definition)
  ? {
      id: definition[0],
      labelKey: definition[1],
      section: definition[2] ?? 'appearance',
      icon: definition[3],
      control: 'toggle',
      ...definition[4],
    }
  : definition)))

export const QUICK_SETTING_DEFINITIONS = Object.freeze([
  ...CORE_QUICK_SETTINGS.map(([id, section, labelKey, options = {}]) => Object.freeze({
    id,
    section,
    labelKey,
    ...options,
  })),
  ...BASIC_QUICK_SETTING_DEFINITIONS,
])

const SECTION_DEFINITIONS = Object.freeze({
  appearance: Object.freeze({
    labelKey: 'Settings.Quick Settings.Appearance',
    icon: Object.freeze(['fas', 'display']),
  }),
  playback: Object.freeze({
    labelKey: 'Settings.Quick Settings.Playback',
    icon: Object.freeze(['fas', 'circle-play']),
  }),
  content: Object.freeze({
    labelKey: 'Settings.Quick Settings.Content',
    icon: Object.freeze(['fas', 'eye-slash']),
  }),
  language: Object.freeze({
    labelKey: 'Settings.Quick Settings.Language and Region',
    icon: Object.freeze(['fas', 'globe']),
  }),
  'add-ons': Object.freeze({
    labelKey: 'Settings.Categories.Add-ons',
    icon: Object.freeze(['fas', 'puzzle-piece']),
  }),
  advanced: Object.freeze({
    labelKey: 'Settings.Categories.Advanced',
    icon: Object.freeze(['fas', 'flask']),
  }),
  privacy: Object.freeze({
    labelKey: 'Settings.Privacy Settings.Privacy Settings',
    icon: Object.freeze(['fas', 'lock']),
  }),
})

export function createQuickSettingCatalog(t, usingElectron, isCapacitor = false, isIos = false, mobilePlayer = isCapacitor || isMobileWeb) {
  return QUICK_SETTING_DEFINITIONS
    .filter(definition => (!definition.electronOnly || usingElectron || (isCapacitor && definition.capacitorSupported)) &&
      (!definition.iosUnsupported || !isIos) &&
      (!definition.mobilePlayerUnsupported || !mobilePlayer))
    .map(definition => ({
      ...definition,
      ...(!isCapacitor || isIos ? definition.withoutMeteredDetection : undefined),
      // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
      label: t(definition.labelKey),
    }))
}

export function createQuickSettingSections(t, usingElectron, isCapacitor = false, isIos = false) {
  const sections = new Map()

  for (const definition of createQuickSettingCatalog(t, usingElectron, isCapacitor, isIos)) {
    if (!sections.has(definition.section)) {
      const sectionDefinition = SECTION_DEFINITIONS[definition.section]
      sections.set(definition.section, {
        id: definition.section,
        // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
        label: t(sectionDefinition.labelKey),
        icon: sectionDefinition.icon,
        settings: [],
      })
    }
    sections.get(definition.section).settings.push({
      ...definition,
    })
  }

  return [...sections.values()]
}

/**
 * Pairs consecutive selects two at a time. An odd select at the end of a run
 * stays full-width instead of leaving an empty second column.
 *
 * @param {Array<{ control?: string }>} settings
 * @param {number} settingIndex
 */
export function isQuickSettingPaired(settings, settingIndex) {
  if (settings[settingIndex]?.control !== 'select') return false

  let runStart = settingIndex
  while (settings[runStart - 1]?.control === 'select') runStart--

  const positionInRun = settingIndex - runStart
  return positionInRun % 2 === 1 || settings[settingIndex + 1]?.control === 'select'
}

export const DEFAULT_QUICK_SETTINGS = Object.freeze([
  'baseTheme',
  'uiScale',
  'defaultQuality',
  'defaultPlayback',
  'playNextVideo',
  'enableSubtitlesByDefault',
  'listType',
  'playlistViewType',
  'hideRecommendedVideos',
  'hideComments',
  'rememberHistory',
])

const QUICK_SETTING_SECTIONS = new Map(QUICK_SETTING_DEFINITIONS.map(({ id, section }) => [id, section]))

/**
 * Removes unknown and duplicate entries and keeps each category together.
 * Preserves first-seen category order and setting order within each category.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
export function normalizeQuickSettings(value) {
  if (!Array.isArray(value)) {
    return [...DEFAULT_QUICK_SETTINGS]
  }

  const sections = new Map()
  for (const id of new Set(value)) {
    const section = QUICK_SETTING_SECTIONS.get(id)
    if (section == null) continue
    if (!sections.has(section)) sections.set(section, [])
    sections.get(section).push(id)
  }
  return [...sections.values()].flat()
}
