// @ts-check
// What the rows of the settings show besides their own value: whether they are
// available, the texts that depend on other settings, options that only the
// core knows, and the marks of sync and profiles.
import { shallowRef } from 'vue'
import allLocales from '../../../static/locales/activeLocales.json'
import { hasCompleteChannelIndexVideos } from '../../channelIndex.js'
import { PLAYLIST_PRELOAD_CONFIRM_THRESHOLD } from '../../constants.js'
import { filterAvailableNavigationItems } from '../../navigationAvailability.js'
import { NAVIGATION_ITEM_DEFINITIONS } from '../../navigationItems.js'
import { VIEW_TYPE_VALUES } from '../../pageListTypes.js'
import { peerTubeSearchServer } from '../../platforms/peertube.js'
import { findPlatformMetadata, PLATFORM_ICONS, PLATFORM_METADATA } from '../../platforms/routes.js'
import { useWatchPageLayoutEditor } from '../../renderer/composables/useWatchPageLayout.js'
import { displayAndroidPath } from '../../renderer/helpers/androidStorage.js'
import { parseAutomaticDownloadRules } from '../../renderer/helpers/automaticDownloadRules.js'
import { parseChannelPreferences, savesChannelPreferenceAutomatically } from '../../renderer/helpers/channel-preferences.js'
import { getIndexedChannels, onChannelIndexCleared, onIndexedChannelSaved } from '../../renderer/helpers/channelIndex'
import { indexedSubscriptionIds } from '../../renderer/helpers/channelIndexCrawler'
import { colors } from '../../renderer/helpers/colors.js'
import { COMMENT_TRANSLATION_LANGUAGE_CODES, normalizeCommentTranslationLanguageCode } from '../../renderer/helpers/comment-translations'
import { getContentLanguageTag, resolveContentLanguage, YOUTUBE_CONTENT_LANGUAGES } from '../../renderer/helpers/content-language'
import { DATE_FORMAT_OPTIONS, formatDate, formatTime, getLocalesWithFallback, normalizeDateFormat, normalizeTimeFormat } from '../../renderer/helpers/dateFormat.js'
import { BREAK_INTERVAL_MINUTES, DAILY_LIMIT_MINUTES, formatWholeMinutes, SHORTS_LIMIT_MINUTES } from '../../renderer/helpers/digitalWellbeing.js'
import { parseCustomDownloadTemplates } from '../../renderer/helpers/downloadTemplates.js'
import { enabledPlatforms, setEnabledPlatforms } from '../../renderer/helpers/enabledPlatforms'
import { getUnavailableOtherFeeds, OTHER_FEEDS_REFRESHED_TOGETHER } from '../../renderer/helpers/feedsRefreshedTogether'
import { formatInactivityPeriod, INACTIVITY_PERIODS } from '../../renderer/helpers/lastUploads'
import { supportsNotificationHistory } from '../../renderer/helpers/notificationHistory.js'
import {
  getHiddenSubscriptionFeeds, isNewSubscriptionFeedContentType, NEW_SUBSCRIPTION_FEED_CONTENT_TYPES, SUBSCRIPTION_FEED_CATEGORIES,
} from '../../renderer/helpers/newSubscriptionFeed.js'
import { remembersPlaybackSpeed } from '../../renderer/helpers/player/rememberedPlaybackSpeed'
import { normalizeYouTubeCaptionLanguageCode, YOUTUBE_CAPTION_LANGUAGE_FALLBACK_NAMES } from '../../renderer/helpers/player/youtubeCaptionLanguages'
import { getFollowedChannels, requestCapacitorNotificationPermission } from '../../renderer/helpers/platformFeed'
import { normalizeRemoveWatchedVideosThreshold } from '../../renderer/helpers/playlist-preferences-sync.js'
import { profileMenuDescription } from '../../renderer/helpers/profileSwitching.js'
import { MINIMUM_VIEWS_VALUES } from '../../renderer/helpers/minimum-views.js'
import { getSharePlaylistId } from '../../renderer/helpers/sharePlaylist'
import { SUBSCRIPTION_CHANNEL_SETTINGS_SYNC_KEY } from '../../renderer/helpers/subscription-settings-sync.js'
import { SYNC_SETTING_VALUE_LABELS } from '../../renderer/helpers/sync-setting-labels.js'
import { TRANSLATION_ATTACHMENTS_HOST } from '../../translationDownloads.js'
import { formatNumber, getLocalizedShortcut } from '../../renderer/helpers/utils'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import { localeTranslationPercentages } from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import {
  DEFAULT_SETTINGS, isSettingSyncable, isSettingSyncEnabled, settingSyncOption, settingSyncReason,
} from '../../renderer/store/modules/settings'
import { PREFERENCES } from './settingsLists.js'
import { currentDefaultQuality, supportsAutoQuality } from './settingsPresets.js'
import { ROW_RULES, SECTION_RULES, TAB_RULES } from './settingsRules.js'
import { locate, placeOf, related, resolve, search } from './settingsSearch.js'
import { saveSetting as update } from './settingsSave.js'
import { iconName, locale, t } from './settingsText.js'

/** @type {any} */
const getters = store.getters

const watchPageLayoutEditor = useWatchPageLayoutEditor()

/** @param {string} key */
const setting = key => store.state.settings[key]

/** How much of each language of the interface is translated. */
const translationPercentages = () => /** @type {number[]} */ (/** @type {any} */ (localeTranslationPercentages.value))

// --- Availability

/** @param {{ tabletLayout?: boolean, systemReducedMotion?: boolean }} input what only the interface knows */
function ruleFlags({ tabletLayout = false, systemReducedMotion = false }) {
  return {
    platforms: enabledPlatforms.value.map(({ id }) => id),
    hasLivePlatforms: enabledPlatforms.value.some(platform => platform.liveNotifications),
    supportsYtDlp,
    television: getters.getTelevision === true,
    supportsNotificationHistory,
    systemReducedMotion,
    tabletLayout,
    watchPageLayoutEditor: watchPageLayoutEditor.available.value,
  }
}

/** @type {Record<string, () => boolean>} conditions that need more than settings */
const EXTRA_VISIBILITY = {
  watchedPercentageThreshold: () => getters.getRememberHistory || getters.getAllPlaylists.some((/** @type {any} */ playlist) => (
    playlist.removeWatchedVideos === true && normalizeRemoveWatchedVideosThreshold(playlist.removeWatchedVideosThreshold) === null
  )),
}

/** @param {any} input */
function rowStates(input) {
  const flags = ruleFlags(input)
  /** @type {{ hidden: string[], disabled: string[], undescribed: string[], untipped: string[], unnoticed: string[], hiddenSections: string[], hiddenTabs: string[] }} */
  const states = { hidden: [], disabled: [], undescribed: [], untipped: [], unnoticed: [], hiddenSections: [], hiddenTabs: [] }
  for (const [id, rule] of Object.entries(ROW_RULES)) {
    if (rule.visibleWhen && !rule.visibleWhen(getters, flags)) states.hidden.push(id)
    if (rule.enabledWhen && !rule.enabledWhen(getters, flags)) states.disabled.push(id)
    if (rule.descriptionWhen && !rule.descriptionWhen(getters, flags)) states.undescribed.push(id)
    if (rule.tooltipWhen && !rule.tooltipWhen(getters, flags)) states.untipped.push(id)
  }
  for (const [id, isVisible] of Object.entries(EXTRA_VISIBILITY)) if (!isVisible()) states.hidden.push(id)
  for (const [id, rule] of Object.entries(SECTION_RULES)) {
    if (rule.visibleWhen && !rule.visibleWhen(getters, flags)) states.hiddenSections.push(id)
    if (rule.noticeWhen && !rule.noticeWhen(getters, flags)) states.unnoticed.push(id)
  }
  for (const [id, rule] of Object.entries(TAB_RULES)) {
    if (rule.visibleWhen && !rule.visibleWhen(getters, flags)) states.hiddenTabs.push(id)
  }
  // The app's language is complete, so no machine translations fill it.
  const selectedLocale = setting('currentLocale') === 'system' ? locale() : setting('currentLocale')
  if (translationPercentages()[allLocales.indexOf(selectedLocale)] === 100) states.disabled.push('useAITranslationCompletions')
  return states
}

// --- Texts

/** How many subscribed channels have all their videos saved, null until read. */
const completeIndexedChannels = shallowRef(/** @type {number | null} */ (null))
let stopIndexProgress = () => {}
/** @type {(() => void) | null} */
let stopWatchingIndex = null

/** Counts the indexed channels while the settings show, like SubscriptionAdvancedSettings.vue. */
function watchIndexProgress() {
  const stopWatch = store.watch(() => getters.getSaveChannelData && getters.getIndexSubscribedChannels
    ? indexedSubscriptionIds(getters.getAllRootSubscriptions)
    : null, channelIds => {
    stopIndexProgress()
    stopIndexProgress = () => {}
    completeIndexedChannels.value = null
    if (channelIds === null) return
    let stopped = false
    const subscribed = new Set(channelIds)
    const complete = new Set()
    let clears = 0
    // One after another, so an earlier read can't undo a later one, and none
    // from before the index was cleared.
    let reads = Promise.resolve()
    /** @param {string[]} ids */
    const read = ids => {
      const cleared = clears
      reads = reads.then(() => getIndexedChannels(ids)).then((/** @type {any[]} */ docs) => {
        if (stopped || cleared !== clears) return
        for (const doc of docs) {
          if (hasCompleteChannelIndexVideos(doc)) complete.add(doc.channelId)
          else complete.delete(doc.channelId)
        }
        completeIndexedChannels.value = complete.size
      }).catch(error => console.error(error))
    }
    const stopSaves = onIndexedChannelSaved((/** @type {string} */ channelId) => {
      if (subscribed.has(channelId)) read([channelId])
    })
    const stopClears = onChannelIndexCleared(() => {
      clears++
      complete.clear()
      completeIndexedChannels.value = 0
    })
    stopIndexProgress = () => {
      stopped = true
      stopSaves()
      stopClears()
    }
    read(channelIds)
  }, { immediate: true })
  return () => {
    stopWatch()
    stopIndexProgress()
    stopIndexProgress = () => {}
  }
}

/** How many channels the page of saved ones lists. */
function savedChannelCount() {
  return new Set(PREFERENCES.flatMap(({ valuesKey }) => Object.keys(parseChannelPreferences(setting(valuesKey), valuesKey)))).size
}

/** How many subscribed channels have a rule, as those of others wait until the user subscribes again. */
function automaticDownloadCount() {
  const rules = parseAutomaticDownloadRules(setting('ytDlpAutomaticDownloadRules'))
  return (getters.getSubscriptionRootProfile?.subscriptions ?? []).filter((/** @type {any} */ { id }) => rules[id] !== undefined).length
}

/** Texts with values, by row. The interface shows the plain message where there is none. */
function rowTexts() {
  /** @type {Record<string, { label?: string, description?: string, tooltip?: string }>} */
  const texts = {
    openProfileListFirst: { description: profileMenuDescription(store, t, { compact: true }) },
    translationService: { tooltip: t('Settings.General Settings.Comment Translation.Device Tooltip', { host: TRANSLATION_ATTACHMENTS_HOST }) },
    externalSoftwareUpdateMode: {
      tooltip: [t('Tooltips.External Software Settings.Managed Tool Updates'), t('Settings.Download Settings.Managed Tools Update Source Notice')].join('\n'),
    },
    castProtocols: {
      tooltip: ['Google Cast', 'FCast', 'DLNA'].map(name => (
        // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- each protocol has both messages
        `${t(`Settings.Player Settings.Player Controls.${name}`)}: ${t(`Settings.Player Settings.Player Controls.${name} Description`)}`
      )).join('\n'),
    },
    videoPlaybackRateMouseScroll: { tooltip: t('Tooltips.Player Settings.Scroll Playback Rate Over Video Player', { modifier: getLocalizedShortcut('ctrl') }) },
    confirmLargePlaylistPreload: { description: t('Tooltips.Player Settings.Ask Before Preloading Large Playlists', { count: PLAYLIST_PRELOAD_CONFIRM_THRESHOLD }) },
    manageSavedChannels: { label: t('Settings.Channel Settings.Manage Saved Channels', { channelCount: savedChannelCount() }) },
    manageDownloadTemplates: { label: t('Settings.Download Settings.Manage Download Templates', { templateCount: parseCustomDownloadTemplates(setting('ytDlpDownloadTemplates')).length }) },
    manageAutomaticDownloads: { label: t('Settings.Download Settings.Manage Automatic Downloads', { channelCount: automaticDownloadCount() }) },
    screenshotFolderPath: { description: displayAndroidPath(setting('screenshotFolderPath')) },
  }
  for (const key of ['bufferAhead', 'bufferBehind', 'bufferBeforePlaying']) {
    texts[key] = { tooltip: bufferTooltip(key) }
  }
  if (!getters.getTabsEnabled) {
    const description = getters.getTvLayout
      ? t('Settings.Turn Off Elsewhere', { setting: t('Settings.Theme Settings.TV Layout'), location: t('Settings.Categories.Appearance') })
      : t('Settings.Turn On Above', { setting: t('Settings.General Settings.Enable Tabs') })
    for (const id of ['showTabIcons', 'showTabPreviews', 'fixedTabWidth']) texts[id] = { description }
  }
  if (!getters.getRememberHistory || !getters.getEnableWatchStats) {
    // Time that watch statistics don't record is never saved.
    const suffix = t('Tooltips.Distraction Free Settings.Limits Without Watch Statistics')
    texts.dailyWatchTimeLimit = { description: `${t('Tooltips.Distraction Free Settings.Daily Watch Time Limit')} ${suffix}` }
    texts.dailyShortsLimit = { description: `${t('Tooltips.Distraction Free Settings.Daily Shorts Limit')} ${suffix}` }
  }
  const focus = t('Settings.Categories.Focus')
  if (getters.getHideRecommendedVideos) {
    texts.playNextVideo = { description: t('Settings.Turn Off Elsewhere', { setting: t('Settings.Distraction Free Settings.Hide Recommended Videos'), location: focus }) }
  }
  if (savesChannelPreferenceAutomatically(store, 'playbackSpeed')) {
    texts.rememberPlaybackSpeed = { description: t('Settings.Turn Off Elsewhere', { setting: t('Settings.Channel Settings.Auto Save Playback Speed'), location: t('Settings.Channel Settings.Channel Settings') }) }
  }
  if (remembersPlaybackSpeed(store)) {
    texts.videoPlaybackRateMouseScroll.tooltip += ` ${t('Tooltips.Player Settings.Scroll Playback Rate While Remembering Speed', { setting: t('Settings.Player Settings.Remember Playback Speed') })}`
  }
  if (getters.getHideFullscreenVideoTitle) {
    texts.showVideoTitleWhenPaused = { description: t('Settings.Turn Off Elsewhere', { setting: t('Settings.Distraction Free Settings.Hide Full Screen Video Title'), location: focus }) }
  }
  if (getters.getHideLiveStreams) {
    texts.hideSubscriptionsLive = {
      tooltip: t('Tooltips.Distraction Free Settings.Hide Subscriptions Live', {
        appWideSetting: t('Settings.Distraction Free Settings.Hide Live Streams'),
        subsection: t('Settings.Distraction Free Settings.Sections.General'),
        settingsSection: t('Settings.Distraction Free Settings.Distraction Free Settings'),
      }),
    }
  }
  if (completeIndexedChannels.value !== null) {
    texts['indexSubscribedChannels:info'] = {
      label: t('Settings.Subscription Settings.Index Subscribed Channels Progress', {
        saved: formatNumber(completeIndexedChannels.value),
        total: formatNumber(indexedSubscriptionIds(getters.getAllRootSubscriptions).length),
      }),
    }
  }
  return texts
}

/** @param {string} key */
function bufferTooltip(key) {
  const value = `${DEFAULT_SETTINGS[key]}s`
  switch (key) {
    case 'bufferAhead': return t('Settings.Player Settings.Buffering.Buffer Ahead Tooltip', { value })
    case 'bufferBehind': return t('Settings.Player Settings.Buffering.Rewind Buffer Tooltip', { value })
    default: return t('Settings.Player Settings.Buffering.Buffer Before Playing Tooltip', { value })
  }
}

// --- Options

/**
 * @typedef {object} Choice
 * @property {string | number | boolean} value
 * @property {string} label
 * @property {string} [icon]
 * @property {string} [swatch]
 * @property {boolean} [disabled]
 * @property {boolean} [locked] chosen, and stays so
 */

const languageNames = () => new Intl.DisplayNames([locale(), 'en'], { type: 'language', languageDisplay: 'standard' })

/** @param {Choice[]} entries */
function sortedByLabel(entries) {
  const collator = new Intl.Collator([locale(), 'en'])
  return entries.sort((a, b) => collator.compare(a.label, b.label))
}

const viewTypeName = (/** @type {string} */ value) => ({
  grid: t('Settings.General Settings.Video View Type.Grid'),
  fullWidth: t('Settings.General Settings.Video View Type.Full Width'),
  list: t('Settings.General Settings.Video View Type.List'),
})[value] ?? value

const VIEW_TYPE_ICONS = { grid: 'border-all', fullWidth: 'grip-lines', list: 'list' }

/** @param {string} key */
function pageViewType(key) {
  return {
    value: setting(key),
    options: [
      { value: '', label: t('Settings.General Settings.Video View Type.Global Setting', { viewType: viewTypeName(getters.getListType) }), icon: 'link' },
      ...VIEW_TYPE_VALUES.map(value => ({ value, label: viewTypeName(value), icon: VIEW_TYPE_ICONS[/** @type {keyof typeof VIEW_TYPE_ICONS} */ (value)] })),
    ],
  }
}

/** @param {string} key */
function swipeAction(key) {
  const options = [
    { value: 'disabled', label: t('Settings.Player Settings.Swipe Gestures.Disabled'), icon: 'xmark' },
    { value: 'addToPlaylist', label: t('User Playlists.Add to Playlist'), icon: 'playlist-add' },
    { value: 'history', label: t('Video.Mark As Watched'), icon: 'eye' },
    { value: 'markAsFullySeen', label: t('Video.Mark As Fully Watched'), icon: 'flag-checkered' },
    { value: 'quickBookmark', label: t('Tab Organizer.Icon Labels.Bookmark'), icon: 'bookmark' },
    { value: 'addToQueue', label: t('Video.Add to Queue'), icon: 'add-to-queue' },
    { value: 'playNext', label: t('Video.Play Next'), icon: 'play-next' },
    { value: 'copyYoutube', label: t('Video.Copy YouTube Link'), icon: 'link' },
    { value: 'share', label: t('Share.Share Link'), icon: 'share-nodes' },
    ...(supportsYtDlp && getters.getEnableDownloads ? [{ value: 'download', label: t('Downloads.Download'), icon: 'download' }] : []),
  ]
  const saved = setting(key)
  return { value: options.some(option => option.value === saved) ? saved : 'disabled', options }
}

/** @param {string} key */
function timeOfDay(key) {
  return {
    value: setting(key),
    options: Array.from({ length: 48 }, (_, index) => {
      const hours = Math.floor(index / 2)
      const minutes = index % 2 * 30
      return {
        value: `${String(hours).padStart(2, '0')}:${minutes === 0 ? '00' : '30'}`,
        label: formatTime(new Date(2000, 0, 1, hours, minutes), locale(), getters.getTimeFormat, { timeStyle: 'short' }),
      }
    }),
  }
}

/** @param {string} key */
function minimumViews(key) {
  return {
    value: setting(key),
    options: MINIMUM_VIEWS_VALUES.map(value => ({
      value, label: value === 0 ? t('Global.Off') : t('Global.Counts.View Count', { count: formatNumber(value) }, value),
    })),
  }
}

/**
 * @param {string} key
 * @param {readonly number[]} values
 * @param {(minutes: number) => string} name
 */
function minutes(key, values, name) {
  return {
    value: setting(key),
    options: values.map(value => ({ value, label: value === 0 ? t('Settings.Distraction Free Settings.Digital Wellbeing.Off') : name(value) })),
  }
}

const FEED_NAMES = () => /** @type {Record<string, string>} */ ({
  videos: t('Global.Videos'),
  shorts: t('Global.Shorts'),
  live: t('Global.Live'),
  posts: t('Global.Posts'),
  platforms: t('Subscriptions.Platforms.Tab'),
  feeds: t('Subscriptions.RSS Feeds.Tab'),
})

/** The types the New feed can show, with RSS feeds and other platforms once the user follows them. */
const newFeedTypes = () => [
  ...SUBSCRIPTION_FEED_CATEGORIES,
  ...(getFollowedChannels().length > 0 ? ['platforms'] : []),
  ...(supportsYtDlp && getters.getEnableRssFeeds ? ['feeds'] : []),
]

const TRANSLATED_TEXTS = {
  enableCommentTranslations: 'autoTranslateComments',
  enableDescriptionTranslations: 'autoTranslateDescriptions',
  enablePostTranslations: 'autoTranslatePosts',
  enableLiveChatTranslations: 'autoTranslateLiveChat',
}
const translatedTextName = (/** @type {string} */ key) => ({
  autoTranslateComments: t('Comments.Comments'),
  autoTranslateDescriptions: t('Settings.General Settings.Comment Translation.Descriptions'),
  autoTranslatePosts: t('Global.Posts'),
  autoTranslateLiveChat: t('Video.Live Chat'),
})[key] ?? key
const offeredAutomaticTranslations = () => Object.entries(TRANSLATED_TEXTS)
  .filter(([key]) => setting(key)).map(([, automaticKey]) => automaticKey)

const QUALITY_NAMES = () => /** @type {[string, string][]} */ ([
  ['2160', t('Settings.Player Settings.Default Quality.4k')],
  ['1440', t('Settings.Player Settings.Default Quality.1440p')],
  ['1080', t('Settings.Player Settings.Default Quality.1080p')],
  ['720', t('Settings.Player Settings.Default Quality.720p')],
  ['480', t('Settings.Player Settings.Default Quality.480p')],
  ['360', t('Settings.Player Settings.Default Quality.360p')],
  ['240', t('Settings.Player Settings.Default Quality.240p')],
  ['144', t('Settings.Player Settings.Default Quality.144p')],
])

const CODECS = [['auto', ''], ['av1', 'AV1'], ['vp9', 'VP9'], ['h264', 'H.264']]

/** @param {string} color such as `CatppuccinMochaSky` */
const colorWords = color => color.replaceAll(/([a-z])([A-Z])/g, '$1 $2')

/** @type {Record<string, () => { value: unknown, options: Choice[] }>} */
const CHOICES = {
  landingPage: () => ({
    value: getters.getLandingPage,
    options: filterAvailableNavigationItems(getters.getNavigationItems, getters.getNavigationAvailability).map((/** @type {string} */ id) => {
      const definition = /** @type {any[]} */ ([...NAVIGATION_ITEM_DEFINITIONS]).find(item => item.id === id)
      // The titles of the pages, which differ from their names in the navigation.
      // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the keys of sync-setting-labels.js
      return { value: id, label: t(/** @type {any} */ (SYNC_SETTING_VALUE_LABELS.landingPage)[id]), icon: iconName(definition?.icon) }
    }),
  }),
  sharePlaylistId: () => ({
    value: getSharePlaylistId() ?? '',
    options: sortedByLabel(getters.getAllPlaylists.filter((/** @type {any} */ { _id }) => _id !== 'favorites')
      .map((/** @type {any} */ { _id, playlistName }) => ({ value: _id, label: playlistName }))),
  }),
  disabledPlatforms: () => ({
    value: enabledPlatforms.value.map(({ id }) => id),
    options: PLATFORM_METADATA.map(({ id, name }) => ({ value: id, label: name, icon: iconName(PLATFORM_ICONS[id]) })),
  }),
  inactiveChannelNotificationDays: () => ({
    value: setting('inactiveChannelNotificationDays'),
    options: [
      { value: 0, label: t('Global.Off') },
      ...INACTIVITY_PERIODS.map(days => ({ value: days, label: t('Channels.Inactive For', { period: formatInactivityPeriod(days, locale()) }) })),
    ],
  }),
  currentLocale: () => ({
    value: setting('currentLocale'),
    options: [
      { value: 'system', label: t('Settings.General Settings.System Default') },
      ...allLocales.map((value, index) => ({ value, label: `${/** @type {any} */ (process.env.LOCALE_NAMES)[index]} (${translationPercentages()[index]}%)` })),
    ],
  }),
  contentLanguage: () => {
    const names = new Intl.DisplayNames([locale(), 'en'], { type: 'language' })
    const name = (/** @type {string} */ language) => names.of(getContentLanguageTag(language)) ?? language
    return {
      value: setting('contentLanguage'),
      options: [
        { value: 'app', label: `${t('Settings.General Settings.Content Language.App Language')} (${name(resolveContentLanguage('app', locale()))})` },
        ...sortedByLabel(YOUTUBE_CONTENT_LANGUAGES.map(language => ({ value: language, label: name(language) }))),
      ],
    }
  },
  region: () => ({
    value: setting('region'),
    options: getters.getRegionValues.map((/** @type {string} */ value, /** @type {number} */ index) => ({ value, label: getters.getRegionNames[index] })),
  }),
  dateFormat: () => ({
    value: normalizeDateFormat(setting('dateFormat')),
    options: DATE_FORMAT_OPTIONS.map((value, index) => ({
      value,
      label: index === 0 ? `${t('Settings.General Settings.Language Default')} (${formatDate(new Date(), locale(), 'locale')})` : value,
    })),
  }),
  timeFormat: () => {
    const example = (/** @type {string} */ format) => formatTime(new Date(), locale(), format, { hour: 'numeric', minute: '2-digit' })
    return {
      value: normalizeTimeFormat(setting('timeFormat')),
      options: [
        { value: 'locale', label: `${t('Settings.General Settings.Language Default')} (${example('locale')})` },
        { value: '12-hour', label: `12h (${example('12-hour')})` },
        { value: '24-hour', label: `24h (${example('24-hour')})` },
      ],
    }
  },
  commentTranslationIgnoredLanguages: () => {
    const names = languageNames()
    const chosen = ignoredLanguages()
    const appLanguage = normalizeCommentTranslationLanguageCode(locale())
    return {
      value: chosen,
      // The app's language never needs a translation, so it is neither offered nor listed.
      options: sortedByLabel(COMMENT_TRANSLATION_LANGUAGE_CODES.filter(code => code !== appLanguage)
        .map(code => ({ value: code, label: names.of(code) ?? code }))),
    }
  },
  translateAutomatically: () => ({
    value: offeredAutomaticTranslations().filter(key => setting(key)),
    options: offeredAutomaticTranslations().map(key => ({ value: key, label: translatedTextName(key) })),
  }),
  mainColor: () => ({
    value: setting('mainColor'),
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- every color has a name
    options: colors.map(({ name, value }) => ({ value: name, label: t(`Settings.Theme Settings.Main Color Theme.${colorWords(name)}`), swatch: value })),
  }),
  defaultQuality: () => ({
    value: currentDefaultQuality(),
    options: [
      ...QUALITY_NAMES().map(([value, label]) => ({ value, label })),
      ...(supportsAutoQuality() ? [{ value: 'auto', label: t('Settings.Player Settings.Default Quality.Auto') }] : []),
    ],
  }),
  fallbackVideoCodec: () => {
    const preferred = setting('preferredVideoCodec')
    const value = setting('fallbackVideoCodec')
    return {
      value: value === preferred ? 'auto' : value,
      options: CODECS.filter(([codec]) => codec !== preferred)
        .map(([codec, name]) => ({ value: codec, label: name || t('Settings.Player Settings.Default Quality.Auto') })),
    }
  },
  preferredCaptionLocale: () => {
    const names = languageNames()
    const codes = getters.getYouTubeCaptionLanguageCodes
    const canonical = normalizeYouTubeCaptionLanguageCode(setting('preferredCaptionLocale'))
    return {
      value: codes.includes(canonical) ? canonical : '',
      options: [
        { value: '', label: t('Settings.Player Settings.Caption Appearance.Application Language') },
        ...sortedByLabel(codes.map((/** @type {string} */ code) => {
          const name = names.of(code)
          return { value: code, label: name && name !== code ? name : /** @type {any} */ (YOUTUBE_CAPTION_LANGUAGE_FALLBACK_NAMES)[code] ?? code }
        })),
      ],
    }
  },
  newSubscriptionFeedExcludedTypes: () => {
    const hidden = getHiddenSubscriptionFeeds(getters)
    const chosen = newFeedTypes().filter(type => isNewSubscriptionFeedContentType(getters, type))
    const shown = chosen.filter(type => !hidden.includes(type))
    return {
      value: chosen,
      options: newFeedTypes().map(type => ({
        value: type, label: FEED_NAMES()[type], disabled: hidden.includes(type), locked: shown.length === 1 && shown[0] === type,
      })),
    }
  },
  subscriptionFeedsRefreshedTogether: () => {
    const unavailable = [...getHiddenSubscriptionFeeds(getters), ...getUnavailableOtherFeeds()]
    return {
      value: setting('subscriptionFeedsRefreshedTogether'),
      options: [...SUBSCRIPTION_FEED_CATEGORIES, ...OTHER_FEEDS_REFRESHED_TOGETHER]
        .map(feed => ({ value: feed, label: FEED_NAMES()[feed], disabled: /** @type {string[]} */ (unavailable).includes(feed) })),
    }
  },
  searchMinimumViews: () => minimumViews('searchMinimumViews'),
  recommendationMinimumViews: () => minimumViews('recommendationMinimumViews'),
  thumbnailPreference: () => {
    const preference = setting('thumbnailPreference')
    return {
      // Quick settings can turn blurring off independently of the thumbnail style.
      value: setting('blurThumbnails') ? 'blur' : preference === 'blur' ? '' : preference,
      options: [
        { value: '', label: t('Settings.General Settings.Thumbnail Preference.Default') },
        { value: 'start', label: t('Settings.General Settings.Thumbnail Preference.Beginning') },
        { value: 'middle', label: t('Settings.General Settings.Thumbnail Preference.Middle') },
        { value: 'end', label: t('Settings.General Settings.Thumbnail Preference.End') },
        { value: 'hidden', label: t('Settings.General Settings.Thumbnail Preference.Hidden') },
        { value: 'blur', label: t('Settings.General Settings.Thumbnail Preference.Blur') },
      ],
    }
  },
  dailyWatchTimeLimit: () => minutes('dailyWatchTimeLimit', DAILY_LIMIT_MINUTES, value => formatWholeMinutes(t, value)),
  dailyShortsLimit: () => minutes('dailyShortsLimit', SHORTS_LIMIT_MINUTES, value => formatWholeMinutes(t, value)),
  breakReminderInterval: () => minutes('breakReminderInterval', BREAK_INTERVAL_MINUTES,
    value => t('Settings.Distraction Free Settings.Digital Wellbeing.Every', { duration: formatWholeMinutes(t, value) })),
  statsWeekStartsOn: () => {
    const formatter = new Intl.DateTimeFormat(getLocalesWithFallback(locale()), { weekday: 'long' })
    return {
      value: setting('statsWeekStartsOn'),
      // January 7, 2024 was a Sunday.
      options: Array.from({ length: 7 }, (_, day) => ({ value: String(day), label: formatter.format(new Date(2024, 0, 7 + day, 12)) })),
    }
  },
  thumbnailLeftSwipeAction: () => swipeAction('thumbnailLeftSwipeAction'),
  thumbnailRightSwipeAction: () => swipeAction('thumbnailRightSwipeAction'),
  bedtimeStart: () => timeOfDay('bedtimeStart'),
  bedtimeEnd: () => timeOfDay('bedtimeEnd'),
  homeListType: () => pageViewType('homeListType'),
  subscriptionsListType: () => pageViewType('subscriptionsListType'),
  userPlaylistsListType: () => pageViewType('userPlaylistsListType'),
  historyListType: () => pageViewType('historyListType'),
  trendingListType: () => pageViewType('trendingListType'),
  popularListType: () => pageViewType('popularListType'),
  twitchListType: () => pageViewType('twitchListType'),
  searchListType: () => pageViewType('searchListType'),
}

function ignoredLanguages() {
  const saved = getters.getCommentTranslationIgnoredLanguages
  if (!Array.isArray(saved)) return []
  return [...new Set(saved.map(normalizeCommentTranslationLanguageCode))]
    .filter(language => /** @type {readonly string[]} */ (COMMENT_TRANSLATION_LANGUAGE_CODES).includes(language))
}

// --- Changes that do more than save the value

/** What syncs, by its setting, and the sync that turning it on starts. */
const SYNC_REASONS = {
  syncServerSyncSubscriptions: 'subscriptions',
  syncServerSyncPlaylists: 'playlists',
  syncServerSyncHistory: 'history',
  syncServerSyncWatchStats: 'watchStats',
  syncServerSyncSearchHistory: 'searchHistory',
  syncServerSyncCommentPins: 'commentPins',
  syncServerSyncLiveReminders: 'liveReminders',
  syncServerSyncNotifications: 'notificationDismissals',
  syncServerSyncProfiles: 'profiles',
  syncServerSyncSessions: 'sessions',
  syncServerSyncSettings: 'settings',
}

/**
 * @param {string[]} keys
 * @param {string[]} chosen the keys to turn on
 */
async function updateToggles(keys, chosen) {
  await Promise.all(keys.filter(key => setting(key) !== chosen.includes(key)).map(key => update(key, chosen.includes(key))))
}

/** @param {string} url */
const withoutApiPath = url => url.trim().replace(/\/+$/, '').replace(/\/api$/, '')

/**
 * Several settings are saved at once, as another profile can be active when the first one is saved.
 * @type {Record<string, (value: any) => unknown>}
 */
const CHANGES = {
  disabledPlatforms: ids => setEnabledPlatforms(ids),
  twitchLiveNotifications: async value => {
    await update('twitchLiveNotifications', value)
    if (value && getFollowedChannels().some(channel => findPlatformMetadata(channel.platform)?.liveNotifications)) requestCapacitorNotificationPermission()
  },
  commentReplyNotifications: async value => {
    await update('commentReplyNotifications', value)
    if (value) requestCapacitorNotificationPermission()
  },
  offerTranslationsFor: chosen => updateToggles(Object.keys(TRANSLATED_TEXTS), chosen),
  // Text that offers no translations keeps its choice for when it offers them again.
  translateAutomatically: chosen => updateToggles(offeredAutomaticTranslations(), chosen),
  confirmBefore: chosen => updateToggles(
    ['confirmCloseApp', 'confirmCloseMultipleTabs', 'confirmLoadMultipleTabs', 'confirmUnloadMultipleTabs'], chosen),
  thumbnailPreference: value => Promise.all([update('blurThumbnails', value === 'blur'), update('thumbnailPreference', value)]),
  preferredVideoCodec: value => Promise.all([
    update('preferredVideoCodec', value),
    // The fallback then shows Auto, so it must not return once another codec is preferred.
    setting('fallbackVideoCodec') === value && update('fallbackVideoCodec', 'auto'),
  ]),
  // Keeps protocols that this platform doesn't offer, which synced settings can hold for other devices.
  castProtocols: chosen => update('castProtocols', [
    ...chosen, ...getters.getCastProtocols.filter((/** @type {string} */ protocol) => !['googleCast', 'fcast', 'dlna'].includes(protocol)),
  ]),
  useRssFeeds: value => {
    // RSS feeds list fewer videos per channel.
    const max = value ? 15 : 30
    return Promise.all([
      update('useRssFeeds', value),
      getters.getOnlyShowLatestFromChannelNumber > max && update('onlyShowLatestFromChannelNumber', max),
    ])
  },
  // Types that aren't listed right now keep their choice.
  newSubscriptionFeedExcludedTypes: chosen => update('newSubscriptionFeedExcludedTypes', NEW_SUBSCRIPTION_FEED_CONTENT_TYPES.filter(type => (
    newFeedTypes().includes(type) ? !chosen.includes(type) : !isNewSubscriptionFeedContentType(getters, type)
  ))),
  syncServerEnabled: value => store.dispatch('setSyncServerEnabled', value),
  syncServerAutoSync: value => store.dispatch('setSyncServerAutoSync', value),
  syncServerSharedTabs: async value => {
    await update('syncServerSharedTabs', value)
    store.dispatch('scheduleSyncServer', 'sessions')
  },
  // These settings stay on this device and sync nothing by themselves, and live
  // sync only downloads on changes, so turning one on syncs its data right away.
  ...Object.fromEntries(Object.entries(SYNC_REASONS).map(([id, reason]) => [id, async (/** @type {boolean} */ value) => {
    await update(id, value)
    if (value) store.dispatch('scheduleSyncServer', reason)
  }])),
  sponsorBlockUrl: url => update('sponsorBlockUrl', withoutApiPath(url)),
  deArrowThumbnailGeneratorUrl: url => update('deArrowThumbnailGeneratorUrl', withoutApiPath(url)),
  returnYouTubeDislikesUrl: url => update('returnYouTubeDislikesUrl', url.replace(/\/$/, '').replace(/\/votes$/i, '')),
  sponsorBlockUserId: id => update('sponsorBlockUserId', id.trim()),
  yatteeServerUrl: url => update('yatteeServerUrl', url.trim()),
  // A proxy without an address could not be used.
  proxyHostname: host => update('proxyHostname', host.trim() || DEFAULT_SETTINGS.proxyHostname),
  proxyPort: port => update('proxyPort', port.trim() || DEFAULT_SETTINGS.proxyPort),
  peerTubeSearchServer: text => {
    const server = text.trim() === '' ? '' : peerTubeSearchServer(text)
    if (server === null) throw new Error(t('Settings.Subscription Settings.Platforms.Invalid PeerTube Search Server'))
    return update('peerTubeSearchServer', server)
  },
  // Hiding all recommendations also stops playing them next.
  hideRecommendedVideos: value => Promise.all([value && update('playNextVideo', false), update('hideRecommendedVideos', value)]),
}

/** Rows whose own value is made of several settings, or differs from the one they reset. */
const RESET_SETTINGS = {
  offerTranslationsFor: Object.keys(TRANSLATED_TEXTS),
  translateAutomatically: Object.values(TRANSLATED_TEXTS),
}

// --- Sync and profile marks

export const settingRowSlices = {
  /** Which rows show and can change, for every category at once. */
  'settings.states': (/** @type {any} */ input) => rowStates(input),
  'settings.texts': rowTexts,
  /** @param {{ row: string }} input */
  'settings.choices': ({ row }) => CHOICES[row]?.() ?? null,
  /**
   * The marks beside the names of settings. `synced` has the settings that can
   * sync right now, and whether they do.
   */
  'settings.marks': () => {
    const settings = store.state.settings
    const configurable = settings.syncServerEnabled && settings.syncServerToken !== '' && settings.syncServerPrivacyMode === 'enhanced'
    return {
      synced: configurable
        ? Object.fromEntries([...Object.keys(DEFAULT_SETTINGS), SUBSCRIPTION_CHANNEL_SETTINGS_SYNC_KEY].filter(key => isSettingSyncable(key) && settings[settingSyncOption(key)])
            .map(key => [key, isSettingSyncEnabled(settings, key)]))
        : {},
      ofProfile: Object.keys(DEFAULT_SETTINGS).filter(key => getters.isSettingProfileSpecificValue(key)),
      profile: getters.getActiveProfile?.name ?? '',
      hasOwnSettings: getters.getProfileSettingsTarget !== null,
      hasOwnData: getters.getActiveDataScope !== null,
    }
  },
  /** The settings that newer versions added and the user has not seen yet. */
  'settings.newSettings': () => [...getters.getUnseenNewSettings],
}

export const settingRowsApi = {
  /** @param {import('./settingsSearch.js').SearchOptions & { query: string, limit: number }} input */
  'settings.search': search,
  /** @param {import('./settingsSearch.js').SearchOptions & { topic: string }} input */
  'settings.related': related,
  'settings.placeOf': placeOf,
  /** @param {{ settings: string[] | null }} input all of them without a list */
  'settings.markNewSettingsSeen': ({ settings }) => store.dispatch('markNewSettingsSeen', settings ?? getters.getUnseenNewSettings),
  /** Where a setting is, such as one that the sync activity names. @param {{ setting: string }} input */
  'settings.locate': locate,
  /** Where an ID leads that links, notifications and older versions use. @param {{ section: string, subpage?: string }} input */
  'settings.resolveSection': resolve,
  /**
   * What only the open settings show is read while they are open.
   * @param {{ shown: boolean }} input
   */
  'settings.setShown': ({ shown }) => {
    if (shown) stopWatchingIndex ??= watchIndexProgress()
    else {
      stopWatchingIndex?.()
      stopWatchingIndex = null
    }
  },
  /**
   * Saves what the control of a row chose, together with what follows from it.
   * Resolves to the saved value, which can differ from what a text field holds.
   * @param {{ row: string, setting?: string, value: any }} input
   */
  'settings.change': async ({ row, setting: id, value }) => {
    const change = CHANGES[row] ?? CHANGES[id ?? '']
    const saved = await (change ? change(value) : update(id ?? row, value))
    if (saved === false) throw new Error(`${id ?? row} could not be saved`)
    return id !== undefined && typeof value === 'string' ? setting(id) : null
  },
  /** @param {{ settings: string[], row?: string }} input */
  'settings.resetAll': async ({ settings, row }) => {
    const keys = RESET_SETTINGS[/** @type {keyof typeof RESET_SETTINGS} */ (row)] ?? settings
    const results = await Promise.all(keys.filter(key => JSON.stringify(setting(key)) !== JSON.stringify(DEFAULT_SETTINGS[key]))
      .map(key => key.startsWith('syncServer') && CHANGES[key]
        ? CHANGES[key](DEFAULT_SETTINGS[key])
        : update(key, structuredClone(DEFAULT_SETTINGS[key]))))
    if (results.includes(false)) throw new Error(`${keys.join(', ')} could not be saved`)
  },
  /**
   * Turns syncing of settings on or off.
   * @param {{ settings: string[], synced: boolean }} input
   */
  'settings.setSynced': async ({ settings, synced }) => {
    const keys = settings.filter(isSettingSyncable)
    const excluded = Array.isArray(setting('syncServerSettingsExcluded')) ? setting('syncServerSettingsExcluded') : []
    await update('syncServerSettingsExcluded', synced
      ? excluded.filter((/** @type {string} */ key) => !keys.includes(key))
      : [...new Set([...excluded, ...keys])])
    if (synced) for (const reason of new Set(keys.map(settingSyncReason))) store.dispatch('scheduleSyncServer', reason)
  },
  /** Gives the active profile the shared values again. @param {{ settings: string[] }} input */
  'settings.useShared': async ({ settings }) => {
    const own = settings.filter(key => getters.isSettingProfileSpecificValue(key))
    if (own.length > 0 && !await store.dispatch('useSharedSettingValue', own)) throw new Error(`${own.join(', ')} could not be saved`)
  },
}
