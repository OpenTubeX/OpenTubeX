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
  'Settings.General Settings.Check for Updates': () => !process.env.IS_SELF_HOSTED,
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
  'Settings.Privacy Settings.Watched Progress Saving Mode': watchHistoryShown,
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
  'Settings.Subscription Settings.To': getters => getters.getOnlyShowLatestFromChannel,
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

// The tab of each category that shows its extra values in createSettingsSearchIndex
const EXTRA_VALUE_TABS = {
  subscriptions: 'channels'
}

/**
 * Builds the localized setting labels used by both Settings search and the
 * command palette. Visibility follows the controls currently rendered by the
 * active settings state.
 * @param {object} options
 * @param {Record<string, string[]>} [options.icons] the icon of each setting by the message key of its label
 * @returns {Map<string, Array<{label: string, icon?: string[], tab?: string, subpage?: string, subpageTab?: string, subpagePreviewMode?: string, targetsSubpageTab?: boolean, targetsSubpage?: boolean}>>}
 */
export function createSettingsSearchIndex(options) {
  const {
    sections,
    tm,
    icons = {},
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
        ...(EXTRA_VALUE_TABS[section.type] === undefined ? {} : { tab: EXTRA_VALUE_TABS[section.type] })
      }))
    ]
    return [section.type, matches.filter((match, index) => (
      matches.findIndex(candidate => candidate.label === match.label) === index
    ))]
  }))
}

export function findSettingsSearchTab(match) {
  return match.tab
}

function getSettingsSearchSettingKeys(source, tm) {
  return new Map(Object.entries(SETTINGS_SEARCH_SETTING_KEYS[source.type] ?? {})
    .flatMap(([key, settingKey]) => flattenSettingsSearchMessageValues(tm(key)).map(label => [label, settingKey])))
}

function getSettingsSearchSourceValues(source, options) {
  if (options.isIos && ['external-software', 'proxy', 'tab-unloading'].includes(source.type)) return []
  if (options.isCapacitor && source.type === 'context-menu-search') return []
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

function isSettingsSearchMessageVisible(sectionType, path, options) {
  const {
    store,
    usingElectron,
    isCapacitor = false,
    phoneLayout = false,
    capacitorTabletLayout = false,
    isIos = false,
    supportsLocalApi,
    isLinuxWayland,
    supportsAutoPictureInPictureMinimize = !isLinuxWayland,
    touchScreen = hasTouchScreen(),
    mobilePlayer = isCapacitor || isMobileWeb,
  } = options
  const [group, item] = path

  if (isIos && (
    (sectionType === 'general' && ['Stream Extraction Method', 'Swipe to refresh', 'Ignore System Haptics Setting'].includes(group)) ||
    (sectionType === 'player' && group === 'Voice-over Translation')
  )) return false

  // The account settings only show once signed in, and Sign in only before.
  if (sectionType === 'youtube-account' && group !== 'YouTube Account Settings') {
    return (group === 'Sign In') !== isSignedInToYouTube(store.getters)
  }
  if (sectionType === 'twitch-account' && group !== 'Twitch Account Settings') {
    return (group === 'Sign In') !== (typeof store.getters.getTwitchAccount?.accessToken === 'string')
  }
  if (sectionType === 'odysee-account' && group !== 'Odysee Account Settings') {
    return (group === 'Sign In') !== (typeof store.getters.getOdyseeAccount?.accessToken === 'string')
  }

  // These need the desktop main process or the Android background worker.
  if (sectionType === 'subscription' && [
    'Refresh Subscriptions While App Is Closed',
    'Notify About New Uploads'
  ].includes(group)) {
    return (usingElectron || (isCapacitor && !isIos)) &&
      (group !== 'Notify About New Uploads' || store.getters.getNotificationMode !== 'off')
  }

  // Uses the local API's channel pages
  if (sectionType === 'subscription' && ['Faster Subscription Refresh', 'Show Collaborations From Other Channels'].includes(group)) {
    return supportsLocalApi
  }

  // Items from other platforms open through yt-dlp, and the settings for them
  // show while the user uses their platforms
  if (sectionType === 'subscription' && group === 'Platforms') {
    if (!(usingElectron || isCapacitor) || isLiteBuild) return false
    const disabledPlatforms = normalizeDisabledPlatforms(store.getters.getDisabledPlatforms)
    if (PLATFORM_METADATA.every(platform => disabledPlatforms.includes(platform.id))) return false
    if (item === 'Enable Twitch Page') return !disabledPlatforms.includes('twitch')
    if (item === 'Notify When Live') {
      return PLATFORM_METADATA.some(platform => platform.liveNotifications && !disabledPlatforms.includes(platform.id)) && store.getters.getNotificationMode !== 'off'
    }
    if (item === 'PeerTube Search Server') return !disabledPlatforms.includes('peertube')
    return true
  }

  // RSS feed items open through yt-dlp, and the manager and refresh interval need the feature enabled
  if (sectionType === 'subscription' && ['RSS Feeds', 'Enable RSS Feeds', 'Manage RSS Feeds', 'RSS Feeds Auto Refresh Interval'].includes(group)) {
    return (usingElectron || isCapacitor) && !isLiteBuild &&
      (['RSS Feeds', 'Enable RSS Feeds'].includes(group) || store.getters.getEnableRssFeeds === true)
  }

  // The desktop app finds removed videos in its video metadata cache.
  if (sectionType === 'subscription' && [
    'Track Removed Videos',
    'Show Removed Videos',
    'Keep Removed Videos For',
    'Check Older Videos',
    'Notify About Removed Videos'
  ].includes(group)) {
    if (!usingElectron) return false
    if (group === 'Track Removed Videos') return true
    return store.getters.getTrackRemovedVideos && store.getters.getEnableVideoMetadataCache &&
      (group !== 'Notify About Removed Videos' || store.getters.getNotificationMode !== 'off')
  }

  // The apps notify about inactive channels only while notifications are on.
  if (sectionType === 'subscription' && group === 'Notify About Inactive Channels') {
    return !(usingElectron || isCapacitor) || store.getters.getNotificationMode !== 'off'
  }

  // A TV remote moves the focus with its navigation keys, so TV hides this
  if (sectionType === 'player' && group === 'Navigation Keys Follow Focus') {
    return !store.getters.getTelevision
  }

  // The link to the Notes page shows while notes are on
  if (sectionType === 'player' && group === 'Timestamp Notes') {
    if (item === 'Enable') return true
    return store.getters.getEnableTimestampNotes === true
  }

  if (sectionType === 'thumbnail-saving') {
    if (group === 'Example') return false
    if (group === 'Thumbnail Saving' || group === 'Enable') return true
    if (!store.getters.getEnableThumbnailSaving) return false
    return group !== 'Folder' || !isIos
  }

  if (sectionType === 'player' && group === 'Screenshot') {
    if (item === 'Enable') return true
    if (!store.getters.getEnableScreenshot) return false
    if (item === 'Mode') return true
    if (['Format Label', 'Quality Label', 'File Name Label'].includes(item)) {
      return store.getters.getScreenshotMode !== 'clipboard'
    }
    if (['Folder Label', 'Folder Button'].includes(item)) {
      return (usingElectron || isCapacitor) && store.getters.getScreenshotMode === 'default_folder'
    }
    return false
  }

  // Servers with their own Invidious server always use it
  if (sectionType === 'general' && [
    'Current Invidious Instance',
    'Invidious Instance Username',
    'Invidious Instance Password',
    'View all Invidious instance information',
    'Set Current Instance as Default',
    'Clear Default Instance'
  ].includes(group)) {
    return !process.env.SELF_HOSTED_INVIDIOUS &&
      usesInvidiousInstance(store.getters.getBackendPreference, store.getters.getBackendFallback)
  }

  // Shown with media downloads, or with thumbnail saving when those are off
  if (sectionType === 'automatic-downloads') {
    const mediaDownloadsEnabled = !isLiteBuild && store.getters.getEnableDownloads
    // Android picks its conditions from a select, and the other apps only offer charging.
    if (group === 'Automatic Download Conditions') return mediaDownloadsEnabled && isCapacitor && !isIos
    if (group === 'Automatic Downloads Require Charging') return mediaDownloadsEnabled && !isCapacitor
    return !isIos && (mediaDownloadsEnabled || store.getters.getEnableThumbnailSaving)
  }
  if (sectionType === 'download-templates') return !isLiteBuild && store.getters.getEnableDownloads

  // The desktop and Android apps show system notifications
  if (sectionType === 'general' && group === 'Notifications') {
    return usingElectron || isCapacitor
  }
  if (sectionType === 'general-sections' && group === 'System Notifications') {
    return usingElectron || isCapacitor
  }
  // With notifications off, the apps have nothing to notify about.
  if (sectionType === 'general-sections' && group === 'Notify About') {
    return !(usingElectron || isCapacitor) || store.getters.getNotificationMode !== 'off'
  }

  if (sectionType === 'general' && group === 'Yattee Server') {
    return store.getters.getBackendPreference === 'yattee'
  }

  // Like NavigationCustomizer, only the phone layout offers the history buttons.
  if (sectionType === 'navigation' && group === 'Phone History Buttons') {
    return isCapacitor && !capacitorTabletLayout && !store.getters.getTvLayout
  }

  if (sectionType === 'general') {
    if (group === 'Grid Columns') {
      return store.getters[item === 'Playlist Grid Columns' ? 'getPlaylistViewType' : 'getListType'] === 'grid'
    }
    if (group === 'Thumbnail Swipe Gestures') return isCapacitor || phoneLayout || touchScreen
    if (group === 'Extra Thumbnail Action Button') return !isCapacitor && !phoneLayout
    // Other platforms play through yt-dlp
    if (group === 'Platforms You Use') return (usingElectron || isCapacitor) && !isLiteBuild
    if (['Stream Extraction Method', 'Automatically switch stream extraction methods'].includes(group)) return usingElectron || isCapacitor
    if (group === 'Enable Tabs') return usingElectron || isCapacitor
    if (['Mobile Layout', 'Swipe to refresh', 'Haptic Feedback', 'Ignore System Haptics Setting', 'Share Menu Playlist'].includes(group)) {
      return isCapacitor
    }
    if (group === 'Vim Navigation') return !store.getters.getTelevision
    if (group === 'Taskbar Media Buttons') return usingElectron && process.platform === 'win32'
    if (group === 'System Tray') {
      return usingElectron && (item !== 'Minimize to Tray' || supportsAutoPictureInPictureMinimize)
    }
    if (['New Tab Position', 'Tab Close Focus', 'Startup Behavior', 'Remember Tab Navigation History', 'Confirm Before'].includes(group)) {
      return usingElectron || isCapacitor
    }
    // Matches the options that the Confirm before list shows
    if (group === 'Confirmation Options') {
      if (['Closing App', 'Closing Tabs', 'Loading Tabs', 'Unloading Tabs'].includes(item)) return usingElectron || isCapacitor
      return usingElectron
    }
    if ([
      'Open Deep Links In New Window',
      'Close Window With Last Tab',
      'Switch to New Tabs',
      'Stream Extraction Method'
    ].includes(group)) {
      return usingElectron
    }
    if (['Fallback to Non-Preferred Backend on Failure', 'Always Use Backup Media Server', 'Built-in Streams'].includes(group)) {
      return supportsLocalApi
    }
    if (['Reply Notifications', 'Watched Comments'].includes(group)) {
      return (usingElectron || isCapacitor) && store.getters.getNotificationMode !== 'off' &&
        (group === 'Reply Notifications' || store.getters.getCommentReplyNotifications)
    }
    if (group === 'Avoid translation') {
      return supportsLocalApi && (
        store.getters.getBackendPreference === 'local' || store.getters.getBackendFallback
      )
    }
  }

  if (sectionType === 'sync') {
    if (['Sync Settings', 'Enable Sync'].includes(group)) return true
    if (!store.getters.getSyncServerEnabled) return false
    const connected = store.getters.getSyncServerToken !== ''
    if (['Password', 'Privacy Passphrase', 'Log In', 'Register'].includes(group)) {
      return !connected
    }
    if ([
      'Sync Automatically',
      'Profiles',
      'Settings',
      'Sync Now',
      'Disconnect',
      'Delete Account'
    ].includes(group)) {
      return connected
    }
    if (group === 'Move Sync Now to App Header') {
      return connected && !store.getters.getSyncServerAutoSync
    }
    if (['Open Tabs', 'Use Shared Tabs'].includes(group)) {
      return connected && (usingElectron || isCapacitor) &&
        store.getters.getSyncServerPrivacyMode === 'enhanced' &&
        (group === 'Open Tabs' || store.getters.getSyncServerSyncSessions)
    }
    return true
  }

  if (sectionType === 'external-player' && [
    'Custom External Player Executable',
    'Custom External Player Arguments'
  ].includes(group)) {
    return store.getters.getExternalPlayer !== ''
  }

  if (sectionType === 'sponsor-block') {
    const useSponsorBlock = store.getters.getUseSponsorBlock
    const useDeArrowTitles = store.getters.getUseDeArrowTitles
    const useDeArrowThumbnails = store.getters.getUseDeArrowThumbnails
    if (group === 'SponsorBlock API Url (Default is https://sponsor.ajay.app)') {
      return useSponsorBlock || useDeArrowTitles || useDeArrowThumbnails
    }
    if ([
      'Enable SponsorBlock Submission',
      'Excluded Channels',
      'Notify when sponsor segment is skipped',
      'Skip notification timeout',
      'Segment Categories',
      'Color Palette',
      'Skip Options',
      'Category Color',
      'Custom Color'
    ].includes(group)) {
      return useSponsorBlock
    }
    if (group === 'SponsorBlock Private User ID (optional)') {
      return useSponsorBlock && store.getters.getSponsorBlockEnableSubmission
    }
    if (group === 'Generated SponsorBlock User ID') return false
    if (group === 'Reveal Generated User ID') {
      return useSponsorBlock && store.getters.getSponsorBlockEnableSubmission &&
        store.getters.getSponsorBlockGeneratedUserId !== ''
    }
  }

  if (sectionType === 'return-youtube-dislike' && group === 'Return YouTube Dislike Url') {
    return store.getters.getUseReturnYouTubeDislikes
  }

  if (sectionType === 'proxy') {
    if (group === 'IP Block Recovery Script Path') return usingElectron
    if ([
      'Proxy Settings',
      'Enable Tor / Proxy',
      'IP Block Recovery Script Path'
    ].includes(group)) {
      return true
    }
    if (['Proxy Username', 'Proxy Password'].includes(group)) {
      return store.getters.getUseProxy &&
        (['http', 'https'].includes(store.getters.getProxyProtocol) ||
          (isCapacitor && store.getters.getProxyProtocol === 'socks5'))
    }
    return store.getters.getUseProxy && [
      'Proxy Protocol',
      'Proxy Host',
      'Proxy Port Number',
      'Test Proxy'
    ].includes(group)
  }

  if (sectionType === 'download') {
    return ['Download Settings', 'Enable Downloads'].includes(group) ||
      store.getters.getEnableDownloads
  }

  // The files that each app keeps
  if (sectionType === 'storage') {
    if ([
      'Downloaded Media',
      'Download History Records',
      'Clear Download History Records',
      'HTTP Cache',
      'Clear HTTP Cache',
      'Playback Caches',
      'Playback URL Cache Entry Size',
      'Clear Playback Caches'
    ].includes(group)) {
      return usingElectron
    }
    // On desktop, the browser caches are only in the chart.
    if (['Unfinished Downloads', 'Browser Caches'].includes(group)) return isCapacitor
    if (group === 'Delete Partial Files') return isCapacitor && !isLiteBuild
    if (['Tab Image Cache', 'Clear Tab Image Cache'].includes(group)) return usingElectron || isCapacitor
  }

  // Only the desktop app caches video metadata.
  if (sectionType === 'privacy' && ['Cache Video Metadata', 'Clear Video Metadata Cache'].includes(group)) {
    return usingElectron
  }

  if (sectionType === 'external-software') {
    if (isCapacitor) {
      if (['yt-dlp Source', 'yt-dlp Executable Path', 'FFmpeg Source', 'FFmpeg Executable Path', 'Download FFmpeg and FFprobe', 'Update FFmpeg and FFprobe', 'Browser for Cookies', 'Browser Profile'].includes(group)) return false
      if (['yt-dlp Channel', 'Managed Tool Updates'].includes(group)) return true
    }
    if (group === 'yt-dlp Channel') return store.getters.getYtDlpSource === 'managed'
    if (group === 'Managed Tool Updates') {
      return store.getters.getYtDlpSource === 'managed' ||
        store.getters.getYtDlpFfmpegSource === 'managed'
    }
    if (group === 'yt-dlp Executable Path') return store.getters.getYtDlpSource === 'system'
    if (group === 'FFmpeg Executable Path') return store.getters.getYtDlpFfmpegSource === 'system'
    if (group === 'Create YouTube session') return isCapacitor
    if (group === 'Cookie File') return store.getters.getYtDlpPlaybackAuthMode === 'file'
    if (group === 'Cookie Uses') return store.getters.getYtDlpPlaybackAuthMode !== 'none'
    if (group === 'Browser for Cookies' || group === 'Browser Profile') {
      return store.getters.getYtDlpPlaybackAuthMode === 'browser'
    }
  }

  if (sectionType === 'channel') {
    if (mobilePlayer && group === 'Auto Save Volume') {
      return false
    }
    if (['Channel Settings', 'Enable Channel Playback Settings'].includes(group)) {
      return true
    }
    return store.getters.getEnableChannelSettings && [
      'Auto Save Changes',
      'Auto Save Playback Speed',
      'Auto Save Video Quality',
      'Auto Save Audio Track',
      'Auto Save Subtitles State',
      'Auto Save Volume'
    ].includes(group)
  }

  if (sectionType === 'digital-wellbeing' && group === 'Silence Upload Notifications at Bedtime') {
    return (usingElectron || (isCapacitor && !isIos)) && store.getters.getNotificationMode !== 'off'
  }

  if (sectionType === 'distraction') {
    if (group === 'Hide Startup Splash') return usingElectron
    if (group === 'Show Added Items') {
      return store.getters.getChannelsHiddenParsed.length > 0 ||
        store.getters.getVideosHiddenParsed.length > 0 ||
        store.getters.getForbiddenTitlesParsed.length > 0
    }
  }

  if (sectionType === 'theme') {
    if (group === 'Always Show Mobile Search Bar') return mobilePlayer
    // Mobile apps never blur behind dialogs and sheets, and have no scrollbar track to click.
    if (['Modal Backdrop', 'Click Scrollbar Track to Scroll'].includes(group)) return !isCapacitor
    if (isCapacitor && group === 'Show Progress as Notification') {
      return false
    }
    // Each custom theme in the theme gallery has an edit button.
    if (group === 'Custom Theme' && item === 'Edit Custom Theme') {
      return store.getters.getCustomThemes.length > 0
    }
    if (THEME_COLOR_KEYS.includes(group)) return isThemeColorSettingShown(group, store.getters, usingElectron)
    if (group === 'Light Theme' || group === 'Dark Theme') {
      // The theme gallery lists light and dark themes for its current mode.
      const baseTheme = store.getters.getBaseTheme
      const classification = getThemeClassification(baseTheme, store.getters.getCustomThemes)
      return classification === null || classification === (group === 'Light Theme' ? 'light' : 'dark')
    }
    if (['Move Downloads to App Header', 'Move Settings to App Header', 'UI Scale'].includes(group)) {
      return usingElectron || isCapacitor
    }
    if (['Show Tab Icons', 'Show Tab Previews', 'Tab Width'].includes(group)) {
      return usingElectron || isCapacitor
    }
    if ([
      'Use Custom Title Bar',
      'Disable Smooth Scrolling',
      'Toggle Playback With Tab Icon',
      'Switch Tabs on Mouse Release',
      'Switch Tabs With Mouse Wheel',
      'Show New Tab Button Next to Tabs',
      'Tab Layout',
      'Tab Loading Indicator',
      'Vertical Tab Height',
      'Load Missing Tab Icons'
    ].includes(group)) {
      return usingElectron && (
        group !== 'Load Missing Tab Icons' || store.getters.getShowTabIcons
      )
    }
  }

  // Player controls that iOS lacks, and casting, which needs the app.
  if (sectionType === 'player-control-labels' && isIos && group === 'Volume Boost') {
    return false
  }

  // Screen orientation only changes in the mobile apps.
  if (sectionType === 'player-control-labels' && !isCapacitor && group === 'Rotate Screen') {
    return false
  }

  if (sectionType === 'player' && isIos && [
    'Normalize Loudness',
    'Mono Audio',
    'Skip Silence',
    'Enable Skip Silence by Default',
    'Enable Google Cast',
    'Enable FCast',
  ].includes(group)) {
    return false
  }

  if (sectionType === 'player' && !usingElectron && !isCapacitor && [
    'Enable Google Cast',
    'Enable FCast',
    'Enable DLNA Casting',
    'Keep Playing After Leaving Video',
  ].includes(group)) {
    return false
  }

  if (sectionType === 'player' && isCapacitor && group === 'Automatically Open Chapters') {
    return false
  }

  if (sectionType === 'player-controls' && mobilePlayer && group === 'Center Play Button') {
    return false
  }

  if (sectionType === 'player-controls' && !usingElectron && !isCapacitor && group === 'Cast To') {
    return false
  }

  if (sectionType === 'player' && mobilePlayer && [
    'Default Volume',
    'Remember Volume',
    'Scroll Volume Over Video Player',
    'Video Volume Interval',
  ].includes(group)) {
    return false
  }

  if (sectionType === 'player' && [
    'Ignore System Rotation Lock for Fullscreen',
    'Keep Status Bar Hidden in Fullscreen',
    'Picture in Picture Buttons',
    'Quality Limit on Metered Networks',
    'Quality Limit While Roaming',
    'Ignore Headphone Controls',
  ].includes(group)) {
    return isCapacitor && !isIos
  }

  // Only Android reports metered networks, and iOS keeps no metadata of RSS episodes.
  if (sectionType === 'yt-dlp-streaming' && group === 'Pause Preloading on Metered Networks') {
    return isCapacitor && !isIos
  }
  if (sectionType === 'yt-dlp-streaming' && group === 'Upcoming RSS Episodes to Preload') {
    return !isIos
  }

  // Shaka offers side double taps wherever there is a touch screen.
  if (sectionType === 'player' && group === 'Double-Tap the Sides to Skip') {
    return isCapacitor || touchScreen
  }

  if (sectionType === 'player' && !mobilePlayer && [
    'Swipe Up or Down to Enter or Exit Fullscreen',
    'Swipe Left or Right to Seek in Fullscreen',
    'Show Swipe to Seek Preview',
    'Double-Tap With Two Fingers to Skip Chapters',
  ].includes(group)) {
    return false
  }

  if (sectionType === 'player' && !isCapacitor && [
    'Rotate Wide Videos to Landscape in Fullscreen',
    'Swipe Gestures',
    'Continue Playback When Screen Is Locked',
    'Switch to Audio in Background',
    'Pause When Headphones Disconnect',
  ].includes(group)) {
    return false
  }

  if (sectionType === 'password') {
    const hasStoredPassword = store.getters.getSettingsPassword !== ''
    if (group === 'Remove Password') return hasStoredPassword
    if (['Set Password To Prevent Access', 'Set Password'].includes(group)) {
      return !hasStoredPassword
    }
  }

  return true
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

export function flattenSettingsSearchMessageValues(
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
 * The settings that match a query, best matches first. Equally good matches
 * keep the order of their categories and of the settings in them.
 * @param {Map<string, object[]>} index from `createSettingsSearchIndex`
 * @param {{ type: string }[]} sections in the order of the settings menu
 * @param {string} query
 * @param {string} locale
 * @param {number} [limit] the most results to return
 */
export function searchSettings(index, sections, query, locale, limit = Infinity) {
  const normalizedQuery = normalizeSettingsSearchText(query, locale)
  if (normalizedQuery === '') return []
  const results = sections.flatMap(section => (index.get(section.type) ?? []).flatMap((match) => {
    const rank = rankSettingsSearchMatch(match, normalizedQuery, locale)
    return rank === null ? [] : [{ section, match, rank }]
  }))
  // Array.prototype.sort is stable, so equal ranks keep their order.
  return results.sort((a, b) => a.rank - b.rank).slice(0, limit)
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
  const normalizedQuery = normalizeSettingsSearchText(query, locale)
  if (normalizedQuery === '') return [{ text: label, match: false }]
  const ranges = (find(normalizedQuery) === -1 ? normalizedQuery.split(' ') : [normalizedQuery])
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
