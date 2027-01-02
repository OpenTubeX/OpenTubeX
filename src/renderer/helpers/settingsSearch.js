import { getThemeClassification, hasFixedThemeColors } from '../../appearanceSettings.js'
import { usesInvidiousInstance } from '../../apiBackends.js'
import { MATERIAL_THEME_VALUES } from '../../materialThemeConstants.js'
import { SIGNAL_THEME_VALUES } from '../../signalTheme.js'
import { androidDynamicColors, desktopSystemAccentColor } from './dynamicColors.js'

import {
  SETTINGS_SEARCH_EXCLUDED_MESSAGE_PATHS,
  SETTINGS_SEARCH_EXTRA_DETAILS,
  SETTINGS_SEARCH_SELECT_GROUP_LABELS,
  SETTINGS_SEARCH_SETTING_KEYS,
  SETTINGS_SEARCH_SOURCES,
} from './settings-search-config.js'
import { isLiteBuild } from './ytDlpCapabilities.js'
import { isSignedInToYouTube } from './youtube-account-state.js'
import { isVerticalTabBarPosition, normalizeTabBarPosition } from '../constants/tabBarPosition.js'
import { normalizeRemoveWatchedVideosThreshold } from './playlist-preferences-sync.js'
import { PLATFORM_METADATA } from '../../platforms/routes.js'
import { normalizeDisabledPlatforms } from '../../disabledPlatforms.js'
import { hasTouchScreen } from './touchScreen.js'
import { isMobileWeb } from './mobilePlayer.js'

// The Android app lock settings in the Privacy category; the rest of the group is the lock screen.
const APP_LOCK_SEARCH_KEYS = new Set(['Title', 'Enable', 'Lock After'])

export const settingsSearchNavigationKey = Symbol('settingsSearchNavigation')

// Sentences, questions and parenthesized notes, such as confirmations,
// explanations and attributions, describe settings without naming one.
const NON_SETTING_MESSAGE_VALUE_PATTERN = /(?:[.?!。？！]|^\(.*\))$/u

const NON_SETTING_MESSAGE_KEY_PATTERN = /(?:^Are you sure\b|^Failed to\b|^Invalid\b|^No\b|^How\b|^Checking\b|^Downloading\b|^Loading\b|^Loaded\b|^Current .+\b(?:has|is|will)\b|\b(?:has|have) been (?:cleared|removed|saved|updated)\b|^Operation in Progress$|(?:Description|Hint|Tooltip|Placeholder|Template|Warning|Error|Status|Message|Not Downloaded|Unavailable|Connected|Connecting|Success|Failed|Invalid|Saved|Copied|Already Exists)$)/i

const watchHistoryShown = getters => getters.getRememberHistory
const tabsShown = getters => getters.getTabsEnabled
const voiceOverShown = getters => getters.getUseVoiceOverTranslation
const shortsPlayerShown = getters => getters.getUseCustomShortsPlayer && !getters.getTvLayout
const bedtimeHoursShown = getters => getters.getBedtimeReminder || getters.getGrayscaleMode === 'bedtime'
const unloadingShown = getters => getters.getAutoUnloadTabs
const externalPlayerShown = getters => getters.getExternalPlayer !== ''
const ambientModeShown = getters => getters.getAmbientMode
// See checkForNewUpdates() in useAppUpdates.js
const checksForUpdates = () => !process.env.IS_SELF_HOSTED && !process.env.IS_WEBOS

/**
 * Settings that only show while the setting they depend on in the same
 * section allows them, by message key. Search leaves them out until then.
 * @type {Record<string, (getters: Record<string, any>) => boolean>}
 */
const DEPENDENT_SETTINGS = {
  'Settings.SponsorBlock Settings.Skip notification timeout': getters => getters.getSponsorBlockShowSkippedToast,
  'Settings.Player Settings.Voice-over Translation.Prepare in Background': voiceOverShown,
  'Settings.Player Settings.Voice-over Translation.Language': voiceOverShown,
  'Settings.Player Settings.Voice-over Translation.Voice Volume': voiceOverShown,
  'Settings.Player Settings.Voice-over Translation.Original Volume': voiceOverShown,
  'Settings.Player Settings.Proxy Videos Through Invidious': getters => usesInvidiousInstance(getters.getBackendPreference, getters.getBackendFallback),
  'Settings.External Player Settings.Ignore Unsupported Action Warnings': externalPlayerShown,
  'Settings.External Player Settings.Ignore Default Arguments': externalPlayerShown,
  'Settings.Tab Unloading.Memory threshold': unloadingShown,
  'Settings.Tab Unloading.Tabs to unload': unloadingShown,
  'Settings.Theme Settings.Vertical Tab Height': getters => isVerticalTabBarPosition(normalizeTabBarPosition(getters.getTabBarPosition)),
  // Only the Android app keeps a margin for TVs (androidTelevision.css).
  'Settings.Theme Settings.TV Screen Margin': getters => !!process.env.IS_ANDROID && getters.getTelevision,
  'Settings.Theme Settings.Show Progress as Notification': getters => !getters.getOnlyShowImportantToasts,
  'Settings.Distraction Free Settings.Digital Wellbeing.Apply Grayscale To': getters => getters.getGrayscaleMode !== 'off',
  'Settings.Distraction Free Settings.Digital Wellbeing.Count Watch Time From': getters => getters.getDailyWatchTimeLimit !== 0,
  'Settings.Distraction Free Settings.Digital Wellbeing.When a Limit Is Reached': getters => (
    getters.getDailyWatchTimeLimit !== 0 || getters.getDailyShortsLimit !== 0
  ),
  'Settings.Distraction Free Settings.Digital Wellbeing.Break Reminder Action': getters => getters.getBreakReminderInterval !== 0,
  'Settings.Distraction Free Settings.Digital Wellbeing.Bedtime Start': bedtimeHoursShown,
  'Settings.Distraction Free Settings.Digital Wellbeing.Bedtime End': bedtimeHoursShown,
  'Settings.Distraction Free Settings.Digital Wellbeing.Wait Until the Video Ends': getters => getters.getBedtimeReminder,
  'Settings.Distraction Free Settings.Paused Interface Hide Delay': getters => !(
    getters.getShowPlayerControlsWhenPaused &&
    (getters.getShowVideoTitleWhenPaused || getters.getHideFullscreenVideoTitle) &&
    getters.getShowFullscreenActionsWhenPaused
  ),
  'Settings.General Settings.Check for Updates': checksForUpdates,
  'Settings.General Settings.Sections.System': () => process.env.IS_ELECTRON || process.env.IS_CAPACITOR || checksForUpdates(),
  'Settings.General Settings.Fallback Video Codec': getters => getters.getPreferredVideoCodec !== 'auto',
  'Settings.General Settings.New Tab Position': tabsShown,
  'Settings.General Settings.Tab Close Focus': tabsShown,
  'Settings.General Settings.Switch to New Tabs': tabsShown,
  'Settings.General Settings.Ignore System Haptics Setting': getters => getters.getHapticFeedback,
  'Settings.General Settings.Vim Navigation.Scroll Step': getters => getters.getVimNavigation,
  'Settings.General Settings.Avoid translation.Untranslated Languages': getters => getters.getAvoidTranslation !== 'disabled',
  // The web build without the local API translates on the device only.
  'Settings.General Settings.Comment Translation.Translation Service': () => !!process.env.SUPPORTS_LOCAL_API,
  'Settings.General Settings.Comment Translation.Language Models': getters => getters.getTranslationService === 'device',
  'Settings.General Settings.Comment Translation.Download Language': getters => getters.getTranslationService === 'device',
  'Settings.General Settings.Comment Translation.Download Models': getters => getters.getTranslationService === 'device',
  'Settings.Download Settings.Remove Listened Episodes': getters => getters.getEnableRssFeeds,
  'Settings.Player Settings.Upcoming RSS Episodes to Preload': getters => getters.getEnableRssFeeds,
  'Settings.Player Settings.Switch to Audio in Background': getters => getters.getContinuePlaybackWhenScreenIsLocked,
  'Settings.Player Settings.Ambient Mode Strength': ambientModeShown,
  'Settings.Player Settings.Expanded Ambient Mode': ambientModeShown,
  'Settings.Player Settings.Default Volume': getters => !getters.getRememberVolume,
  'Settings.Player Settings.Minimum Pause Before Rewinding': getters => getters.getRewindOnResume !== 0,
  'Settings.Player Settings.Customize Quick Playback Speed Bar': getters => getters.getUseQuickPlaybackSpeedBar,
  'Settings.Player Settings.Loop Shorts': shortsPlayerShown,
  'Settings.Player Settings.Autoplay Next Short': shortsPlayerShown,
  'Settings.Player Settings.Enable Skip Silence by Default': getters => getters.getShowSkipSilenceButton,
  'Settings.Player Settings.Show Swipe to Seek Preview': getters => getters.getEnableMobileFullscreenSeek,
  'Settings.Player Settings.Ignore System Rotation Lock for Fullscreen': getters => getters.getEnterFullscreenOnDisplayRotate,
  'Settings.Privacy Settings.Save Watched Progress': watchHistoryShown,
  'Settings.Privacy Settings.Save Watched Videos With Last Viewed Playlist': watchHistoryShown,
  'Settings.Privacy Settings.Enable Watch Statistics': watchHistoryShown,
  'Settings.Privacy Settings.Week Starts On': getters => getters.getRememberHistory && getters.getEnableWatchStats,
  'Settings.Privacy Settings.Automatic History Deletion': getters => getters.getRememberHistory || getters.getRememberSearchHistory,
  'Settings.Privacy Settings.Watch History Retention': watchHistoryShown,
  'Settings.Privacy Settings.Search History Retention': getters => getters.getRememberSearchHistory,
  'Settings.Privacy Settings.Watched Percentage Threshold': getters => getters.getRememberHistory ||
    (Array.isArray(getters.getAllPlaylists) && getters.getAllPlaylists.some(playlist => (
      playlist.removeWatchedVideos === true &&
      normalizeRemoveWatchedVideosThreshold(playlist.removeWatchedVideosThreshold) === null
    ))),
  'Settings.Subscription Settings.Pin Header While Scrolling': getters => !getters.getTvLayout,
  'Settings.Subscription Settings.Index Subscribed Channels': getters => getters.getSaveChannelData,
  'Settings.Distraction Free Settings.Hide Comment Likes': getters => !getters.getHideComments,
  'Settings.Distraction Free Settings.Hide Profile Pictures in Comments': getters => !getters.getHideComments,
  'Settings.Distraction Free Settings.Hide End-Screen Recommendations': getters => !getters.getHideRecommendedVideos,
  'Settings.Distraction Free Settings.Hide Subscribed in Up Next': getters => !getters.getHideRecommendedVideos,
  // The list only shows once a video is hidden from its menu.
  'Settings.Distraction Free Settings.Hide Videos': getters => getters.getVideosHiddenParsed.length > 0,
}

/**
 * @param {string} key
 * @param {Record<string, any>} getters
 */
function isDependentSettingShown(key, getters) {
  for (let end = key.length; end > 0; end = key.lastIndexOf('.', end - 1)) {
    const isShown = DEPENDENT_SETTINGS[key.slice(0, end)]
    if (isShown) return !!isShown(getters)
  }
  return true
}

/** @typedef {'performance' | 'new'} SettingsSearchTag what `#` followed by the tag's name filters by */

/**
 * The tags of settings by the message key of their label.
 * @param {Set<string>} unseenNewSettings the new settings that still have their dot
 * @returns {Record<string, SettingsSearchTag[]>}
 */
export function getSettingsSearchTags(unseenNewSettings) {
  /** @type {Record<string, SettingsSearchTag[]>} */
  const tags = { ...process.env.SETTINGS_SEARCH_TAGS }
  for (const [settingKey, messageKeys] of Object.entries(process.env.NEW_SETTINGS)) {
    if (!unseenNewSettings.has(settingKey)) continue
    for (const key of messageKeys) tags[key] = [...(tags[key] ?? []), 'new']
  }
  return tags
}

/**
 * Builds the localized setting labels used by both Settings search and the
 * command palette. Visibility follows the controls currently rendered by the
 * active settings state.
 * @param {object} options
 * @param {Record<string, string[]>} [options.icons] the icon of each setting by the message key of its label
 * @param {Record<string, SettingsSearchTag[]>} [options.tags] the tags of settings by the message key of their label
 * @returns {Map<string, Array<{label: string, icon?: string[], tags?: SettingsSearchTag[], tab?: string, subpage?: string, subpageTab?: string, subpagePreviewMode?: string, targetsSubpageTab?: boolean, targetsSubpage?: boolean}>>}
 */
export function createSettingsSearchIndex(options) {
  const {
    sections,
    tm,
    icons = {},
    tags = {},
  } = options
  // The options of a select, which sit in a group with a label of the group's name, show the select's icon.
  const iconOf = (key) => {
    const group = key.slice(0, key.lastIndexOf('.'))
    const groupLabel = `${group}.${group.slice(group.lastIndexOf('.') + 1)}`
    const icon = Object.hasOwn(icons, key) ? icons[key] : Object.hasOwn(icons, groupLabel) ? icons[groupLabel] : undefined
    return icon ? { icon } : {}
  }
  /** @type {Map<string, ReturnType<typeof getSettingsSearchDetails> & { icon?: string[] }>} */
  const extraDetails = new Map()
  const extraValues = {
    // Resolve this label individually so partially translated Channel groups
    // still use the same fallback as the subscription settings button.
    subscriptions: flattenSettingsSearchMessageValues(tm('Channel.Subscription settings'), {}, [], (_path, value) => {
      extraDetails.set(value, iconOf('Channel.Subscription settings'))
      return true
    }),
    privacy: flattenSettingsSearchMessageValues(
      tm('Settings.Password Settings'),
      {},
      [],
      (path, value) => {
        const included = isSearchableSettingsMessage('password', path, value, options)
        if (included) {
          const key = `Settings.Password Settings.${path.join('.')}`
          extraDetails.set(value, { ...getSettingsSearchDetails(key, tm), ...iconOf(key) })
        }
        return included
      }
    ).concat(options.isCapacitor && !options.isIos
      ? flattenSettingsSearchMessageValues(tm('App Lock'), {}, [], (path, value) => {
          const included = APP_LOCK_SEARCH_KEYS.has(path[0])
          if (included) extraDetails.set(value, iconOf(`App Lock.${path.join('.')}`))
          return included
        })
      : [])
  }

  return new Map(sections.map((section) => {
    const sources = SETTINGS_SEARCH_SOURCES[section.type] ?? []
    const matches = [
      { label: section.title, ...(section.description ? { details: section.description } : {}) },
      ...sources.flatMap((source) => {
        const settingKeys = getSettingsSearchSettingKeys(source, tm)
        return getSettingsSearchSourceValues(source, options).map(({ label, path }) => ({
          label,
          ...getSettingsSearchDetails(`${source.key}.${path.join('.')}`, tm),
          ...iconOf(`${source.key}.${path.join('.')}`),
          ...(Object.hasOwn(tags, `${source.key}.${path.join('.')}`) ? { tags: tags[`${source.key}.${path.join('.')}`] } : {}),
          ...(source.tab === undefined ? {} : { tab: source.tab }),
          ...(source.subpage === undefined ? {} : { subpage: source.subpage }),
          ...(source.subpageTab === undefined ? {} : { subpageTab: source.subpageTab }),
          ...(source.subpagePreviewModes?.[path[0]] === undefined ? {} : { subpagePreviewMode: source.subpagePreviewModes[path[0]] }),
          ...(source.subpageTabKeys?.has(path[0]) ? { targetsSubpageTab: true } : {}),
          ...(source.subpageKeys?.has(path[0]) ? { targetsSubpage: true } : {}),
          ...(settingKeys.has(label) ? { settingKey: settingKeys.get(label) } : {})
        }))
      }),
      ...(extraValues[section.type] ?? []).map(label => ({
        label,
        ...extraDetails.get(label),
        ...(section.type === 'subscriptions' ? { tab: 'channels' } : {})
      }))
    ]
    return [section.type, matches.filter((match, index) => (
      matches.findIndex(candidate => candidate.label === match.label) === index
    ))]
  }))
}

function getSettingsSearchSettingKeys(source, tm) {
  return new Map(Object.entries(SETTINGS_SEARCH_SETTING_KEYS[source.type] ?? {})
    .flatMap(([key, settingKey]) => flattenSettingsSearchMessageValues(tm(key)).map(label => [label, settingKey])))
}

function getSettingsSearchSourceValues(source, options) {
  if (options.isIos && ['external-software', 'proxy', 'tab-unloading'].includes(source.type)) return []
  if (options.isCapacitor && source.type === 'context-menu-search') return []
  if (options.isCapacitor && source.type === 'watch-page-layout' && !options.watchPageLayoutEditor) return []
  if (isLiteBuild && ['external-software', 'download', 'yt-dlp-streaming', 'twitch-account', 'odysee-account'].includes(source.type)) return []
  const accountPlatform = { 'twitch-account': 'twitch', 'odysee-account': 'odysee' }[source.type]
  if (accountPlatform && normalizeDisabledPlatforms(options.store.getters.getDisabledPlatforms).includes(accountPlatform)) return []
  if (source.subpage === 'quick-playback-speed' && !options.store.getters.getUseQuickPlaybackSpeedBar) return []
  if (source.type === 'media-notification' && !(options.isCapacitor && !options.isIos)) return []
  if (source.electronOnly && !options.usingElectron && !(options.isCapacitor && (source.capacitorSupported || ['external-software', 'download', 'yt-dlp-streaming'].includes(source.type)))) return []
  /** @type {{ label: string, path: string[] }[]} */
  const values = []
  flattenSettingsSearchMessageValues(
    options.tm(source.key),
    SETTINGS_SEARCH_SELECT_GROUP_LABELS[source.type],
    [],
    (path, value) => {
      const included = (source.include === undefined || hasSourcePath(source.include, path)) &&
        (source.exclude === undefined || !hasSourcePath(source.exclude, path)) &&
        isSearchableSettingsMessage(source.type, path, value, options) &&
        isDependentSettingShown(`${source.key}.${path.join('.')}`, options.store.getters)
      if (included) values.push({ label: value, path })
      return included
    }
  )
  return values
}

/**
 * Whether a source's include or exclude set lists a message or a group that
 * contains it. Entries name a top-level key, or a nested one by its dotted path.
 * @param {Set<string>} paths
 * @param {string[]} path
 */
function hasSourcePath(paths, path) {
  return path.some((_key, index) => paths.has(path.slice(0, index + 1).join('.')))
}

/**
 * The description, tooltip and search keywords of the setting a label names,
 * which search matches too, so people find settings by what they do or by
 * other words for them. A select's label sits in a group of the same name
 * whose description and tooltip are named after the group.
 * @param {string} key
 * @param {(key: string) => unknown} tm
 * @returns {{ details?: string, keywords?: string[] }}
 */
function getSettingsSearchDetails(key, tm) {
  const segments = key.split('.')
  const keys = segments.length > 2 && segments.at(-1) === segments.at(-2)
    ? [key, segments.slice(0, -1).join('.')]
    : [key]
  const message = (messageKey) => {
    const value = tm(messageKey)
    return typeof value === 'string' && value !== messageKey ? value : ''
  }
  const settingPaths = keys.map(messageKey => messageKey.replace(/^Settings\./, ''))
  const keywords = settingPaths
    .flatMap(settingPath => message(`Settings.Search Keywords.${settingPath}`).split(','))
    .map(keyword => keyword.trim())
    .filter(keyword => keyword !== '')
  // A label's hint or tooltip can sit under a sibling key, a field's tooltip
  // beside its "Label" key, and the description of the controls in a group,
  // such as a select's, in that group.
  const parentKey = segments.slice(0, -1).join('.')
  const details = [
    ...keys.map(messageKey => message(SETTINGS_SEARCH_EXTRA_DETAILS[messageKey] ?? '')),
    ...keys.flatMap(messageKey => ['Description', 'Hint', 'Tooltip'].map(suffix => message(`${messageKey} ${suffix}`))),
    ...(key.endsWith(' Label') ? [message(`${key.slice(0, -' Label'.length)} Tooltip`)] : []),
    ...(segments.length > 3 ? ['Description', 'Hint', 'Tooltip'].map(name => message(`${parentKey}.${name}`)) : []),
    ...settingPaths.map(settingPath => message(`Tooltips.${settingPath}`)),
    ...keywords
  ].filter(value => value !== '')
  return {
    ...(details.length > 0 ? { details: details.join(' ') } : {}),
    ...(keywords.length > 0 ? { keywords } : {})
  }
}

const UNSPACED_SCRIPT_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u

/**
 * Whether a query starts one of the words of a setting's description,
 * tooltip or keywords. Unlike labels, these are long, so matching the middle
 * of words would find unrelated settings. Queries in scripts written
 * without spaces between words, such as Chinese or Japanese, match anywhere.
 * @param {string} normalizedDetails
 * @param {string} normalizedQuery
 */
export function settingsSearchDetailsMatch(normalizedDetails, normalizedQuery) {
  if (UNSPACED_SCRIPT_PATTERN.test(normalizedQuery)) return normalizedDetails.includes(normalizedQuery)
  const words = text => text.replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
  const query = words(normalizedQuery)
  return query !== '' && ` ${words(normalizedDetails)}`.includes(` ${query}`)
}

function isSearchableSettingsMessage(sectionType, path, value, options) {
  if (/\{[^{}]+\}/.test(value) || NON_SETTING_MESSAGE_VALUE_PATTERN.test(value.trim())) return false
  const messagePath = path.join('.')
  const messageKey = path.at(-1) ?? ''
  return !SETTINGS_SEARCH_EXCLUDED_MESSAGE_PATHS[sectionType]?.has(messagePath) &&
    // Confirmation options name actions, such as Loading Tabs, not statuses
    (path.at(-2) === 'Confirmation Options' || !NON_SETTING_MESSAGE_KEY_PATTERN.test(messageKey)) &&
    isSettingsSearchMessageVisible(sectionType, path, options)
}

// Color settings of the theme gallery, which only shows those of the themes in use
const THEME_COLOR_KEYS = [
  'Main Color Theme',
  'Secondary Color Theme',
  'Material Accent Color',
  'Tally Accent Color',
  'Material Wallpaper Colors',
  'Material System Accent Color'
]

/**
 * @typedef {object} SettingsSearchContext
 * @property {Record<string, any>} getters
 * @property {boolean} usingElectron
 * @property {boolean} isCapacitor
 * @property {boolean} isIos
 * @property {boolean} phoneLayout
 * @property {boolean} capacitorTabletLayout
 * @property {boolean} supportsLocalApi
 * @property {boolean} supportsAutoPictureInPictureMinimize
 * @property {boolean} touchScreen
 * @property {boolean} mobilePlayer
 */

/** @typedef {(context: SettingsSearchContext, item: string | undefined, group: string) => boolean} VisibilityRule */

const always = () => true
const never = () => false
const onDesktop = ({ usingElectron }) => usingElectron
const inMobileApp = ({ isCapacitor }) => isCapacitor
const outsideMobileApps = ({ isCapacitor }) => !isCapacitor
const inApp = ({ usingElectron, isCapacitor }) => usingElectron || isCapacitor
const onAndroid = ({ isCapacitor, isIos }) => isCapacitor && !isIos
const outsideIos = ({ isIos }) => !isIos
// The desktop main process or the Android background worker
const onDesktopOrAndroid = context => context.usingElectron || onAndroid(context)
const withLocalApi = ({ supportsLocalApi }) => supportsLocalApi
const withMobilePlayer = ({ mobilePlayer }) => mobilePlayer
const withDesktopPlayer = ({ mobilePlayer }) => !mobilePlayer
// Items from other platforms open through yt-dlp
const withOtherPlatforms = context => inApp(context) && !isLiteBuild
const withNotifications = ({ getters }) => getters.getNotificationMode !== 'off'
// The apps notify only while notifications are on
const withNotificationsInApp = context => !inApp(context) || withNotifications(context)
const withMediaDownloads = ({ getters }) => !isLiteBuild && getters.getEnableDownloads
const withThumbnailSaving = ({ getters }) => getters.getEnableThumbnailSaving
const withSponsorBlock = ({ getters }) => getters.getUseSponsorBlock
const withProxy = ({ getters }) => getters.getUseProxy
const withRemovedVideos = ({ usingElectron, getters }) => (
  usingElectron && getters.getTrackRemovedVideos && getters.getEnableVideoMetadataCache
)
const whileSyncEnabled = ({ getters }) => getters.getSyncServerEnabled
const whileSyncDisconnected = ({ getters }) => getters.getSyncServerEnabled && getters.getSyncServerToken === ''
const whileSyncConnected = ({ getters }) => getters.getSyncServerEnabled && getters.getSyncServerToken !== ''
const withEnhancedSync = context => whileSyncConnected(context) && inApp(context) && context.getters.getSyncServerPrivacyMode === 'enhanced'

/**
 * The account settings only show once signed in, and Sign In only before.
 * @param {string} title
 * @param {(getters: Record<string, any>) => boolean} isSignedIn
 */
const accountRules = (title, isSignedIn) => ({
  [title]: always,
  'Sign In': ({ getters }) => !isSignedIn(getters),
  '*': ({ getters }) => isSignedIn(getters)
})

/**
 * @param {string[]} groups
 * @param {VisibilityRule} rule
 * @returns {Record<string, VisibilityRule>}
 */
const each = (groups, rule) => Object.fromEntries(groups.map(group => [group, rule]))

/**
 * When a source's messages show, by source type and top-level message key.
 * `*` is the rule for the other messages of the source, which always show without one.
 * @type {Record<string, Record<string, VisibilityRule>>}
 */
const VISIBILITY_RULES = {
  'youtube-account': accountRules('YouTube Account Settings', isSignedInToYouTube),
  'twitch-account': accountRules('Twitch Account Settings', getters => typeof getters.getTwitchAccount?.accessToken === 'string'),
  'odysee-account': accountRules('Odysee Account Settings', getters => typeof getters.getOdyseeAccount?.accessToken === 'string'),
  subscription: {
    'Refresh Subscriptions While App Is Closed': onDesktopOrAndroid,
    'Notify About New Uploads': context => onDesktopOrAndroid(context) && withNotifications(context),
    'Notify About Inactive Channels': withNotificationsInApp,
    // Uses the local API's channel pages
    ...each(['Faster Subscription Refresh', 'Show Collaborations From Other Channels'], withLocalApi),
    // The settings for other platforms show while the user uses them
    Platforms: (context, item) => {
      const disabledPlatforms = normalizeDisabledPlatforms(context.getters.getDisabledPlatforms)
      const enabledPlatforms = PLATFORM_METADATA.filter(platform => !disabledPlatforms.includes(platform.id))
      if (!withOtherPlatforms(context) || enabledPlatforms.length === 0) return false
      if (item === 'Enable Twitch Page') return !disabledPlatforms.includes('twitch')
      if (item === 'Notify When Live') return enabledPlatforms.some(platform => platform.liveNotifications) && withNotifications(context)
      return item !== 'PeerTube Search Server' || !disabledPlatforms.includes('peertube')
    },
    ...each(['RSS Feeds', 'Enable RSS Feeds'], withOtherPlatforms),
    ...each(['Manage RSS Feeds', 'RSS Feeds Auto Refresh Interval'], context => withOtherPlatforms(context) && context.getters.getEnableRssFeeds === true),
    // The desktop app finds removed videos in its video metadata cache.
    'Track Removed Videos': onDesktop,
    ...each(['Show Removed Videos', 'Keep Removed Videos For', 'Check Older Videos'], withRemovedVideos),
    'Notify About Removed Videos': context => withRemovedVideos(context) && withNotifications(context)
  },
  player: {
    'Voice-over Translation': outsideIos,
    // A TV remote moves the focus with its navigation keys, so TV hides this
    'Navigation Keys Follow Focus': ({ getters }) => !getters.getTelevision,
    // The link to the Notes page shows while notes are on
    'Timestamp Notes': ({ getters }, item) => item === 'Enable' || getters.getEnableTimestampNotes === true,
    Screenshot: (context, item) => {
      if (item === 'Enable') return true
      if (!context.getters.getEnableScreenshot) return false
      const mode = context.getters.getScreenshotMode
      if (['Folder Label', 'Folder Button'].includes(item)) return inApp(context) && mode === 'default_folder'
      return item === 'Mode' || (['Format Label', 'Quality Label', 'File Name Label'].includes(item) && mode !== 'clipboard')
    },
    ...each(['Normalize Loudness', 'Mono Audio', 'Skip Silence', 'Enable Skip Silence by Default'], outsideIos),
    ...each(['Enable Google Cast', 'Enable FCast'], onDesktopOrAndroid),
    'Enable DLNA Casting': inApp,
    'Automatically Open Chapters': outsideMobileApps,
    ...each(['Default Volume', 'Remember Volume', 'Scroll Volume Over Video Player', 'Video Volume Interval'], withDesktopPlayer),
    ...each([
      'Ignore System Rotation Lock for Fullscreen',
      'Keep Status Bar Hidden in Fullscreen',
      'Picture in Picture Buttons',
      'Quality Limit on Metered Networks',
      'Quality Limit While Roaming',
      'Ignore Headphone Controls'
    ], onAndroid),
    'Unrestricted Battery Use': context => onAndroid(context) && !context.getters.getTelevisionDevice,
    'Seek With Headphone Controls': context => onAndroid(context) && !context.getters.getIgnoreHeadphoneControls,
    // Shaka offers side double taps wherever there is a touch screen.
    'Double-Tap the Sides to Skip': ({ isCapacitor, touchScreen }) => isCapacitor || touchScreen,
    ...each([
      'Swipe Up or Down to Enter or Exit Fullscreen',
      'Swipe Left or Right to Seek in Fullscreen',
      'Show Swipe to Seek Preview',
      'Double-Tap With Two Fingers to Skip Chapters'
    ], withMobilePlayer),
    ...each([
      'Rotate Wide Videos to Landscape in Fullscreen',
      'Swipe Gestures',
      'Continue Playback When Screen Is Locked',
      'Switch to Audio in Background',
      'Pause When Headphones Disconnect'
    ], inMobileApp)
  },
  'player-controls': {
    'Center Play Button': withDesktopPlayer,
    'Cast To': inApp
  },
  'player-control-labels': {
    'Volume Boost': outsideIos,
    // Screen orientation only changes in the mobile apps.
    'Rotate Screen': inMobileApp
  },
  // Only Android reports metered networks, and iOS keeps no metadata of RSS episodes.
  'yt-dlp-streaming': {
    'Pause Preloading on Metered Networks': onAndroid,
    'Upcoming RSS Episodes to Preload': outsideIos
  },
  'thumbnail-saving': {
    Example: never,
    ...each(['Thumbnail Saving', 'Enable'], always),
    Folder: context => withThumbnailSaving(context) && !context.isIos,
    '*': withThumbnailSaving
  },
  // Shown with media downloads, or with thumbnail saving when those are off
  'automatic-downloads': {
    // Android picks its conditions from a select, and the other apps only offer charging.
    'Automatic Download Conditions': context => withMediaDownloads(context) && onAndroid(context),
    'Automatic Downloads Require Charging': context => withMediaDownloads(context) && !context.isCapacitor,
    '*': context => !context.isIos && (withMediaDownloads(context) || withThumbnailSaving(context))
  },
  'download-templates': { '*': withMediaDownloads },
  download: {
    ...each(['Download Settings', 'Enable Downloads'], always),
    'Download Only on Unmetered Networks': context => context.isCapacitor && context.getters.getEnableDownloads,
    '*': ({ getters }) => getters.getEnableDownloads
  },
  'general-sections': {
    'System Notifications': inApp,
    'Notify About': withNotificationsInApp
  },
  // Like NavigationCustomizer, only the phone layout offers the history buttons.
  navigation: {
    'Phone History Buttons': ({ isCapacitor, capacitorTabletLayout, getters }) => isCapacitor && !capacitorTabletLayout && !getters.getTvLayout
  },
  general: {
    // Servers with their own Invidious server always use it
    ...each([
      'Current Invidious Instance',
      'Invidious Instance Username',
      'Invidious Instance Password',
      'View all Invidious instance information',
      'Set Current Instance as Default',
      'Clear Default Instance'
    ], ({ getters }) => !process.env.SELF_HOSTED_INVIDIOUS && usesInvidiousInstance(getters.getBackendPreference, getters.getBackendFallback)),
    'Yattee Server': ({ getters }) => getters.getBackendPreference === 'yattee',
    'Grid Columns': ({ getters }, item) => getters[item === 'Playlist Grid Columns' ? 'getPlaylistViewType' : 'getListType'] === 'grid',
    'Thumbnail Swipe Gestures': ({ isCapacitor, phoneLayout, touchScreen }) => isCapacitor || phoneLayout || touchScreen,
    'Extra Thumbnail Action Button': ({ isCapacitor, phoneLayout }) => !isCapacitor && !phoneLayout,
    'Platforms You Use': withOtherPlatforms,
    'Stream Extraction Method': onDesktopOrAndroid,
    ...each([
      'Notifications',
      'Automatically switch stream extraction methods',
      'Enable Tabs',
      'New Tab Position',
      'Tab Close Focus',
      'Startup Behavior',
      'Remember Tab Navigation History',
      'Confirm Before'
    ], inApp),
    ...each(['Swipe to refresh', 'Ignore System Haptics Setting'], onAndroid),
    ...each(['Mobile Layout', 'Haptic Feedback', 'Share Menu Playlist'], inMobileApp),
    'Google TV Videos': context => onAndroid(context) && context.getters.getTelevisionDevice,
    'Vim Navigation': ({ getters }) => !getters.getTelevision,
    'Taskbar Media Buttons': ({ usingElectron }) => usingElectron && process.platform === 'win32',
    'System Tray': ({ usingElectron, supportsAutoPictureInPictureMinimize }, item) => (
      usingElectron && (item !== 'Minimize to Tray' || supportsAutoPictureInPictureMinimize)
    ),
    // Matches the options that the Confirm before list shows
    'Confirmation Options': (context, item) => (
      ['Closing App', 'Closing Tabs', 'Loading Tabs', 'Unloading Tabs'].includes(item) ? inApp(context) : context.usingElectron
    ),
    ...each(['Open Deep Links In New Window', 'Close Window With Last Tab', 'Switch to New Tabs'], onDesktop),
    ...each(['Fallback to Non-Preferred Backend on Failure', 'Always Use Backup Media Server', 'Built-in Streams'], withLocalApi),
    'Reply Notifications': context => inApp(context) && withNotifications(context),
    'Watched Comments': context => inApp(context) && withNotifications(context) && context.getters.getCommentReplyNotifications,
    'Avoid translation': ({ supportsLocalApi, getters }) => supportsLocalApi && (getters.getBackendPreference === 'local' || getters.getBackendFallback)
  },
  sync: {
    ...each(['Sync Settings', 'Enable Sync'], always),
    ...each(['Privacy Passphrase', 'Log In', 'Register'], whileSyncDisconnected),
    ...each(['Sync Automatically', 'Profiles', 'Sync Now', 'Disconnect', 'Delete Account'], whileSyncConnected),
    'Move Sync Now to App Header': context => whileSyncConnected(context) && !context.getters.getSyncServerAutoSync,
    'Open Tabs': withEnhancedSync,
    'Use Shared Tabs': context => withEnhancedSync(context) && context.getters.getSyncServerSyncSessions,
    '*': whileSyncEnabled
  },
  'external-player': each(['Custom External Player Executable', 'Custom External Player Arguments'], ({ getters }) => externalPlayerShown(getters)),
  'sponsor-block': {
    'SponsorBlock API Url (Default is https://sponsor.ajay.app)': ({ getters }) => (
      getters.getUseSponsorBlock || getters.getUseDeArrowTitles || getters.getUseDeArrowThumbnails
    ),
    ...each([
      'Enable SponsorBlock Submission',
      'Excluded Channels',
      'Notify when sponsor segment is skipped',
      'Skip notification timeout',
      'Segment Categories',
      'Color Palette',
      'Skip Options',
      'Category Color',
      'Custom Color'
    ], withSponsorBlock),
    'SponsorBlock Private User ID (optional)': context => withSponsorBlock(context) && context.getters.getSponsorBlockEnableSubmission,
    'Generated SponsorBlock User ID': never,
    'Reveal Generated User ID': context => (
      withSponsorBlock(context) && context.getters.getSponsorBlockEnableSubmission && context.getters.getSponsorBlockGeneratedUserId !== ''
    )
  },
  'return-youtube-dislike': {
    'Return YouTube Dislike Url': ({ getters }) => getters.getUseReturnYouTubeDislikes
  },
  'ai-slop-list': {
    'Label AI Slop Channels': ({ getters }) => getters.getUseAiSlopList
  },
  proxy: {
    'IP Block Recovery Script Path': onDesktop,
    ...each(['Proxy Settings', 'Enable Tor / Proxy'], always),
    ...each(['Proxy Username', 'Proxy Password'], ({ isCapacitor, getters }) => (
      getters.getUseProxy && ['http', 'https', ...isCapacitor ? ['socks5'] : []].includes(getters.getProxyProtocol)
    )),
    ...each(['Proxy Protocol', 'Proxy Host', 'Proxy Port Number', 'Test Proxy'], withProxy),
    '*': never
  },
  // The files that each app keeps
  storage: {
    ...each([
      'Downloaded Media',
      'Download History Records',
      'Clear Download History Records',
      'HTTP Cache',
      'Clear HTTP Cache',
      'Playback Caches',
      'Playback URL Cache Entry Size',
      'Clear Playback Caches'
    ], onDesktop),
    // On desktop, the browser caches are only in the chart.
    ...each(['Unfinished Downloads', 'Browser Caches'], inMobileApp),
    'Delete Partial Files': ({ isCapacitor }) => isCapacitor && !isLiteBuild,
    ...each(['Tab Image Cache', 'Clear Tab Image Cache'], inApp)
  },
  // Only the desktop app caches video metadata.
  privacy: each(['Cache Video Metadata', 'Clear Video Metadata Cache'], onDesktop),
  'external-software': {
    'yt-dlp Channel': ({ isCapacitor, getters }) => isCapacitor || getters.getYtDlpSource === 'managed',
    'Managed Tool Updates': ({ isCapacitor, getters }) => (
      isCapacitor || getters.getYtDlpSource === 'managed' || getters.getYtDlpFfmpegSource === 'managed'
    ),
    ...each(['yt-dlp Source', 'FFmpeg Source'], outsideMobileApps),
    'yt-dlp Executable Path': ({ isCapacitor, getters }) => !isCapacitor && getters.getYtDlpSource === 'system',
    'FFmpeg Executable Path': ({ isCapacitor, getters }) => !isCapacitor && getters.getYtDlpFfmpegSource === 'system',
    'Create YouTube session': inMobileApp,
    'Cookie File': ({ getters }) => getters.getYtDlpPlaybackAuthMode === 'file',
    'Cookie Uses': ({ getters }) => getters.getYtDlpPlaybackAuthMode !== 'none',
    ...each(['Browser for Cookies', 'Browser Profile'], ({ isCapacitor, getters }) => !isCapacitor && getters.getYtDlpPlaybackAuthMode === 'browser')
  },
  channel: {
    ...each(['Channel Settings', 'Enable Channel Playback Settings'], always),
    ...each([
      'Auto Save Changes',
      'Auto Save Playback Speed',
      'Auto Save Video Quality',
      'Auto Save Audio Track',
      'Auto Save Subtitles State'
    ], ({ getters }) => getters.getEnableChannelSettings),
    'Auto Save Volume': ({ mobilePlayer, getters }) => !mobilePlayer && getters.getEnableChannelSettings,
    'Auto Save Volume Boost': context => outsideIos(context) && context.getters.getEnableChannelSettings && context.getters.getShowVolumeBoostToggle
  },
  'digital-wellbeing': {
    'Silence Upload Notifications at Bedtime': context => onDesktopOrAndroid(context) && withNotifications(context)
  },
  distraction: {
    'Hide Startup Splash': onDesktop,
    'Show Added Items': ({ getters }) => [getters.getChannelsHiddenParsed, getters.getVideosHiddenParsed, getters.getForbiddenTitlesParsed].some(items => items.length > 0)
  },
  theme: {
    'Always Show Mobile Search Bar': withMobilePlayer,
    // Mobile apps never blur behind dialogs and sheets, and have no scrollbar track to click.
    ...each(['Modal Backdrop', 'Click Scrollbar Track to Scroll', 'Show Progress as Notification'], outsideMobileApps),
    // Each custom theme in the theme gallery has an edit button.
    'Custom Theme': ({ getters }, item) => item !== 'Edit Custom Theme' || getters.getCustomThemes.length > 0,
    ...each(THEME_COLOR_KEYS, ({ getters, usingElectron }, _item, group) => isThemeColorSettingShown(group, getters, usingElectron)),
    // The theme gallery lists light and dark themes for its current mode.
    ...each(['Light Theme', 'Dark Theme'], ({ getters }, _item, group) => {
      const classification = getThemeClassification(getters.getBaseTheme, getters.getCustomThemes)
      return classification === null || classification === (group === 'Light Theme' ? 'light' : 'dark')
    }),
    ...each([
      'Move Downloads to App Header',
      'Move Settings to App Header',
      'UI Scale',
      'Show Tab Icons',
      'Show Tab Previews',
      'Tab Width'
    ], inApp),
    ...each([
      'Use Custom Title Bar',
      'Disable Smooth Scrolling',
      'Toggle Playback With Tab Icon',
      'Switch Tabs on Mouse Release',
      'Switch Tabs With Mouse Wheel',
      'Show New Tab Button Next to Tabs',
      'Tab Layout',
      'Tab Loading Indicator',
      'Vertical Tab Height'
    ], onDesktop),
    'Load Missing Tab Icons': ({ usingElectron, getters }) => usingElectron && getters.getShowTabIcons
  },
  password: {
    'Remove Password': ({ getters }) => getters.getSettingsPassword !== '',
    ...each(['Set Password To Prevent Access', 'Set Password'], ({ getters }) => getters.getSettingsPassword === '')
  }
}

function isSettingsSearchMessageVisible(sectionType, [group, item], options) {
  const { store, isCapacitor = false, isLinuxWayland } = options
  const rules = VISIBILITY_RULES[sectionType]
  const rule = rules?.[group] ?? rules?.['*'] ?? always
  return rule({
    isCapacitor,
    supportsAutoPictureInPictureMinimize: !isLinuxWayland,
    touchScreen: hasTouchScreen(),
    mobilePlayer: isCapacitor || isMobileWeb,
    ...options,
    getters: store.getters
  }, item, group)
}

/**
 * Like the theme gallery, shows the color settings that the light or dark
 * theme in use offers.
 * @param {string} group
 * @param {Record<string, any>} getters
 * @param {boolean} usingElectron
 */
function isThemeColorSettingShown(group, getters, usingElectron) {
  const baseTheme = getters.getBaseTheme
  const themes = baseTheme === 'system' ? [getters.getSystemLightTheme, getters.getSystemDarkTheme] : [baseTheme]
  // Dynamic colors follow the desktop's or the wallpaper's colors instead of a seed color.
  const materialAccent = themes.some(theme => MATERIAL_THEME_VALUES.includes(theme) &&
    !(theme === 'dynamic' && (usingElectron || androidDynamicColors.value.supported)))
  const signalAccent = themes.some(theme => SIGNAL_THEME_VALUES.includes(theme))
  switch (group) {
    case 'Main Color Theme':
    case 'Secondary Color Theme':
      return themes.some(theme => !hasFixedThemeColors(theme))
    case 'Material Accent Color':
      return materialAccent
    case 'Tally Accent Color':
      return signalAccent
    // The system colors swatch of either accent color, named after where its colors come from
    case 'Material Wallpaper Colors':
      return (materialAccent || signalAccent) && androidDynamicColors.value.supported
    case 'Material System Accent Color':
      return (materialAccent || signalAccent) && !androidDynamicColors.value.supported && !!desktopSystemAccentColor.value
    default:
      return true
  }
}

function flattenSettingsSearchMessageValues(
  value,
  selectGroups = {},
  path = [],
  include = () => true
) {
  if (typeof value === 'string') return include(path, value) ? [value] : []
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => flattenSettingsSearchMessageValues(
      item,
      selectGroups,
      [...path, index.toString()],
      include
    ))
  }
  if (value !== null && typeof value === 'object') {
    // A group with a child of its own name, such as a select's options, is
    // found by that label alone unless the config lists more of its labels.
    const retainedKeys = selectGroups[path.join('.')] ??
      (path.length > 0 && Object.hasOwn(value, path.at(-1)) ? [path.at(-1)] : undefined)
    return Object.entries(value)
      .filter(([key]) => retainedKeys === undefined || retainedKeys.includes(key))
      .flatMap(([key, childValue]) => flattenSettingsSearchMessageValues(
        childValue,
        selectGroups,
        [...path, key],
        include
      ))
  }
  return []
}

/**
 * How well a setting matches a normalized query, from 0 (its label) to 6
 * (only the middle of a word of its label), or null if it doesn't match.
 * Labels come before keywords and descriptions, and whole words before parts
 * of words, like "ads" in "downloads". Queries of several words also find
 * labels with each of them in another order.
 * @param {{ label: string, details?: string, keywords?: string[] }} match
 * @param {string} query
 * @param {string} locale
 */
function rankSettingsSearchMatch(match, query, locale) {
  const label = normalizeSettingsSearchText(match.label, locale)
  if (label === query) return 0
  if (label.startsWith(query)) return 1
  if (settingsSearchDetailsMatch(label, query)) return 2
  const words = query.split(' ')
  if (words.length > 1 && words.every(word => settingsSearchDetailsMatch(label, word))) return 3
  if (match.keywords?.some(keyword => settingsSearchDetailsMatch(normalizeSettingsSearchText(keyword, locale), query))) return 4
  if (match.details !== undefined && settingsSearchDetailsMatch(normalizeSettingsSearchText(match.details, locale), query)) return 5
  if (label.includes(query)) return 6
  return null
}

/**
 * Splits a query like "#new comments" into the names of its tags, without
 * the `#`, and the text beside them.
 * @param {string} query
 * @param {string} locale
 */
function parseSettingsSearchQuery(query, locale) {
  const words = normalizeSettingsSearchText(query, locale).split(' ')
  return {
    tags: words.filter(word => word.startsWith('#')).map(word => word.slice(1)),
    text: words.filter(word => !word.startsWith('#')).join(' ')
  }
}

/**
 * The settings that match a query, best matches first. Equally good matches
 * keep the order of their categories and of the settings in them. A tag in the
 * query, or the start of its name, leaves out the settings without the tag, and
 * `#` alone the settings without any.
 * @param {Map<string, object[]>} index from `createSettingsSearchIndex`
 * @param {{ type: string }[]} sections in the order of the settings menu
 * @param {string} query
 * @param {string} locale
 * @param {Partial<Record<SettingsSearchTag, string>>} [tagNames] the localized names of the tags, which also have their English ones
 */
export function searchSettings(index, sections, query, locale, tagNames = {}) {
  const { tags, text } = parseSettingsSearchQuery(query, locale)
  if (text === '' && tags.length === 0) return []
  const hasTag = (match, name) => match.tags?.some(tag => (
    tag.startsWith(name) || normalizeSettingsSearchText(tagNames[tag] ?? '', locale).replaceAll(' ', '').startsWith(name)
  ))
  const results = sections.flatMap(section => (index.get(section.type) ?? []).flatMap((match) => {
    if (!tags.every(name => hasTag(match, name))) return []
    const rank = text === '' ? 0 : rankSettingsSearchMatch(match, text, locale)
    return rank === null ? [] : [{ section, match, rank }]
  }))
  // Array.prototype.sort is stable, so equal ranks keep their order.
  return results.sort((a, b) => a.rank - b.rank)
}

/**
 * Splits a label into the parts that match a query and the rest, so results
 * can emphasize the match. Prefers a match at the start of a word, and
 * marks each word of the query when the whole query isn't in the label.
 * @param {string} label
 * @param {string} query
 * @param {string} locale
 * @returns {{ text: string, match: boolean }[]}
 */
export function splitSettingsSearchLabel(label, query, locale) {
  // Normalizing can change the length of characters, so remember the
  // characters of the label that each code unit comes from.
  let normalized = ''
  /** @type {number[]} */
  const starts = []
  /** @type {number[]} */
  const ends = []
  let offset = 0
  for (const character of label) {
    const normalizedCharacter = character.toLocaleLowerCase(locale).normalize('NFKD').replaceAll(/\s/g, ' ')
    normalized += normalizedCharacter
    for (let i = 0; i < normalizedCharacter.length; i++) {
      starts.push(offset)
      ends.push(offset + character.length)
    }
    offset += character.length
  }

  const isWordStart = index => index === 0 || !/[\p{L}\p{M}\p{N}]/u.test(normalized[index - 1])
  const find = (text) => {
    let first = -1
    for (let index = normalized.indexOf(text); index !== -1; index = normalized.indexOf(text, index + 1)) {
      if (isWordStart(index)) return index
      if (first === -1) first = index
    }
    return first
  }
  const { text: searchedText } = parseSettingsSearchQuery(query, locale)
  if (searchedText === '') return [{ text: label, match: false }]
  const ranges = (find(searchedText) === -1 ? searchedText.split(' ') : [searchedText])
    .flatMap((text) => {
      const index = find(text)
      return index === -1 ? [] : [[starts[index], ends[index + text.length - 1]]]
    })
    .sort((a, b) => a[0] - b[0])

  /** @type {{ text: string, match: boolean }[]} */
  const parts = []
  let position = 0
  for (const [start, end] of ranges) {
    if (end <= position) continue
    const from = Math.max(start, position)
    if (from > position) parts.push({ text: label.slice(position, from), match: false })
    parts.push({ text: label.slice(from, end), match: true })
    position = end
  }
  if (position < label.length) parts.push({ text: label.slice(position), match: false })
  return parts
}

export function normalizeSettingsSearchText(value, locale) {
  return value.toLocaleLowerCase(locale).normalize('NFKD').replaceAll(/\s+/g, ' ').trim()
}

// Use the descriptive parent label for navigation; settingKey identifies the exact control.
export function findSettingsSearchTarget(index, labels, settingKey) {
  for (const label of labels) {
    const targets = [...index].flatMap(([section, matches]) =>
      matches.filter(match => match.label === label).map(match => ({ section, match }))
    )
    if (targets.length === 1) {
      const { section, match } = targets[0]
      return { section, match: settingKey ? { ...match, settingKey } : match }
    }
  }
  // A label that names the stored value rather than the control, such as
  // sync's label for an inverted switch, still finds the control by its setting.
  const targets = settingKey
    ? [...index].flatMap(([section, matches]) =>
        matches.filter(match => match.settingKey === settingKey).map(match => ({ section, match }))
      )
    : []
  return targets.length === 1 ? targets[0] : null
}
