import { splitInvidiousInstanceCredentials } from '../apiBackends.js'
import { navigationItemsFromLegacySettings } from '../navigationItems.js'
import { createDefaultSettings } from '../settingsDefaults.js'
import { NON_SYNCABLE_SETTINGS } from '../settingTraits.js'
import { isPlainObject } from '../sharedUtils.js'
import { ytDlpCookieUsesFromSwitches } from '../ytDlpCookieUses.js'
import { areJsonValuesEqual } from '../renderer/helpers/jsonValues.js'
import { COMPACT_PHONE_MINI_PLAYER_CONTROLS, DEFAULT_PHONE_MINI_PLAYER_CONTROLS } from '../renderer/helpers/miniPlayerControls.js'

// The settings that the migrations write have the same defaults everywhere.
const SETTING_DEFAULTS = createDefaultSettings({ supportsLocalApi: true, isElectron: true })

/** The former navigation switches that the navigation list replaced */
const FORMER_NAVIGATION_SWITCHES = Object.freeze(['hideHome', 'hidePopularVideos', 'hideTrendingVideos'])

/**
 * The removed per-channel Enable switches, each with the automatic saving
 * switch that only took effect while it was on.
 */
const FORMER_CHANNEL_SETTING_SWITCHES = Object.freeze([
  ['rememberPlaybackSpeedPerChannel', 'autoUpdateChannelPlaybackSpeeds'],
  ['rememberVideoQualityPerChannel', 'autoUpdateChannelVideoQualities'],
  ['rememberSubtitlesStatePerChannel', 'autoUpdateChannelSubtitlesStates'],
  ['rememberVolumePerChannel', 'autoUpdateChannelVolumes'],
])

/**
 * Lists of choices that replaced a switch for each choice, by list setting,
 * with the former switches and the choices they turned on.
 */
const SWITCH_LISTS = Object.freeze({
  castProtocols: Object.freeze({
    showChromecastButton: 'googleCast',
    showFcastButton: 'fcast',
    showDlnaCastButton: 'dlna',
  }),
  ytDlpAutomaticDownloadConditions: Object.freeze({
    ytDlpAutomaticDownloadsRequireUnmetered: 'unmetered',
    ytDlpAutomaticDownloadsRequireCharging: 'charging',
  }),
})

/** The Quick Settings defaults before they were reworked. */
const FORMER_DEFAULT_QUICK_SETTINGS = Object.freeze([
  'baseTheme',
  'mainColor',
  'uiScale',
  'thumbnailSize',
  'defaultQuality',
  'playNextVideo',
  'enableSubtitlesByDefault',
  'listType',
  'playlistViewType',
  'hideRecommendedVideos',
  'hideComments',
  'currentLocale',
  'region',
])

/**
 * Treats saved Quick Settings that exactly match the former defaults as never
 * customized, so they follow the current defaults. A list deliberately reset or
 * rearranged back to the former defaults also switches; that list is
 * indistinguishable from one that was never changed.
 * @param {unknown} value
 */
function isFormerDefaultQuickSettings(value) {
  return Array.isArray(value) &&
    value.length === FORMER_DEFAULT_QUICK_SETTINGS.length &&
    value.every((id, index) => id === FORMER_DEFAULT_QUICK_SETTINGS[index])
}

/**
 * The Keep the Player Visible switch that replaced the When Scrolling Down
 * select ('mini', 'pin' or 'off') and the mini player switch before it.
 * @param {unknown} value
 */
function keepPlayerVisibleOnScrollFromLegacy(value) {
  return value !== false && value !== 'off'
}

/**
 * The Blocked Items select that replaced the former Enable Block Lists and
 * Blur Blocked Items switches.
 * @param {unknown} enabled
 * @param {unknown} blur
 */
function blockedItemsModeFromSwitches(enabled, blur) {
  if (enabled === false) return 'show'
  return blur === true ? 'blur' : 'hide'
}

/**
 * The Tab Width that replaced the former Use Fixed Tab Width switch, 0 for
 * tabs sized to their titles.
 * @param {unknown} enabled
 * @param {unknown} width the saved width, which used to default to 180
 */
function fixedTabWidthFromSwitch(enabled, width) {
  if (enabled !== true) return 0
  return typeof width === 'number' && width > 0 ? width : 180
}

/**
 * The count of upcoming videos to preload that replaced the former Preload
 * Upcoming Videos switch, 0 to turn preloading off.
 * @param {unknown} enabled
 * @param {unknown} count the saved count, which used to default to 2
 */
function ytDlpPreloadCountFromSwitch(enabled, count) {
  if (enabled !== true) return 0
  // The count could already be 0, which turned preloading off too.
  return Number.isInteger(count) && count >= 0 ? count : 2
}

/**
 * The phone mini player controls that replaced the former Compact Mobile Mini
 * Player switch, which showed only the title and play/pause until expanded.
 * @param {unknown} enabled
 * @param {unknown} [controls] the saved controls
 */
function phoneMiniPlayerControlsFromCompactSwitch(enabled, controls) {
  if (enabled === true) return [...COMPACT_PHONE_MINI_PLAYER_CONTROLS]
  const compact = Array.isArray(controls) && controls.length === COMPACT_PHONE_MINI_PLAYER_CONTROLS.length &&
    controls.every((id, index) => id === COMPACT_PHONE_MINI_PLAYER_CONTROLS[index])
  return Array.isArray(controls) && !compact ? controls : [...DEFAULT_PHONE_MINI_PLAYER_CONTROLS]
}

/** Returned by a rule's `convert` to make a setting follow its default again. */
const DEFAULT_VALUE = Symbol('default value')

/**
 * A former setting that newer versions replaced or changed, and how to read it.
 * Stored settings, imports and backups, and synced entries all apply these.
 * @typedef {object} LegacySettingRule
 * @property {readonly string[]} from The former settings it reads. A former
 * setting equal to `to` converts the value of that setting itself.
 * @property {string | null} to The setting it writes, or null when the former
 * settings are only removed.
 * @property {(legacy: Record<string, unknown>, current: unknown) => unknown} [convert]
 * The value of `to` from the former settings, of which `legacy` holds those
 * that are saved, and from the saved value of `to`. Returns undefined to leave
 * `to` as it is, or `DEFAULT_VALUE` to make it follow its default.
 * @property {boolean} [firstSaved] Only the first saved former setting in
 * `from` decides, so `legacy` holds only that one.
 * @property {boolean} [override] Converts even when `to` is saved. Otherwise a
 * saved `to` wins. In sync, the former setting then wins unless `to` was edited
 * after it.
 * @property {boolean} [byEditTime] In sync, the former setting wins unless `to`
 * was edited after it, although a saved `to` wins elsewhere.
 * @property {readonly string[]} [keep] Former settings that are still settings,
 * which stay. Stored settings save the value they give `to` once at startup,
 * see `splitOutSettingValues`, instead of whenever they are saved.
 * @property {boolean} [renamesId] Lists of setting IDs, and sync edit times,
 * name `to` instead of the former settings.
 * @property {false} [sync] Leaves synced entries alone.
 */

/** @type {readonly LegacySettingRule[]} */
export const LEGACY_SETTING_RULES = Object.freeze([
  // In FreeTube 0.21.3 and earlier the locales 'en-GB', 'es-AR' and 'nb-NO'
  // had underscores instead of hyphens. Imported or synced values can have any
  // type, and a throw here would block every later settings read and write.
  {
    from: ['currentLocale'],
    to: 'currentLocale',
    convert: ({ currentLocale }) => typeof currentLocale === 'string' && currentLocale.includes('_')
      ? currentLocale.replace('_', '-')
      : undefined,
  },
  // In FreeTube 0.22.0 and earlier the external player arguments were entered
  // in a text box, separated by `;`. They are a JSON array now.
  {
    from: ['externalPlayerCustomArgs'],
    to: 'externalPlayerCustomArgs',
    convert: ({ externalPlayerCustomArgs: args }) => {
      if (typeof args !== 'string' || args.startsWith('[')) return undefined
      return args.length > 0 ? JSON.stringify(args.split(';')) : '[]'
    },
  },
  // In FreeTube 0.23.0, Enable Theatre Mode by Default became an option of Default Viewing Mode.
  {
    from: ['defaultTheatreMode'],
    to: 'defaultViewingMode',
    override: true,
    convert: ({ defaultTheatreMode }) => defaultTheatreMode ? 'theatre' : undefined,
  },
  {
    from: ['saveWatchedProgress'],
    to: 'watchedProgressSavingMode',
    convert: ({ saveWatchedProgress }) => saveWatchedProgress ? undefined : 'never',
  },
  // In FreeTube 0.24.0, the Ask Path switch became the Screenshot Mode select.
  {
    from: ['screenshotAskPath'],
    to: 'screenshotMode',
    override: true,
    convert: ({ screenshotAskPath }) => screenshotAskPath ? 'prompt_folder' : 'default_folder',
  },
  // The Settings page can no longer be the landing page.
  {
    from: ['landingPage'],
    to: 'landingPage',
    convert: ({ landingPage }) => landingPage === 'settings' ? 'subscriptions' : undefined,
  },
  // Saved channel settings no longer have their own Enable switches. Automatic
  // saving only ran while its switch was on, so it turns off where the switch was off.
  ...FORMER_CHANNEL_SETTING_SWITCHES.map(([rememberKey, autoUpdateKey]) => ({
    from: [rememberKey],
    to: autoUpdateKey,
    override: true,
    convert: (legacy, autoUpdate) => legacy[rememberKey] !== true && autoUpdate === true ? false : undefined,
  })),
  // Hide Video Description became the Video Descriptions select.
  {
    from: ['hideVideoDescription'],
    to: 'videoDescriptionMode',
    renamesId: true,
    convert: ({ hideVideoDescription }) => hideVideoDescription === true ? 'hide' : 'collapsed',
  },
  // Limit Titles to Two Lines became the Title Lines select, where 0 shows titles in full.
  {
    from: ['limitTitlesToTwoLines'],
    to: 'titleLineLimit',
    renamesId: true,
    convert: ({ limitTitlesToTwoLines }) => limitTitlesToTwoLines === false ? 0 : 2,
  },
  // Hold to Double Playback Speed became the Hold to Speed Up multiplier, where 0 turns holding off.
  {
    from: ['holdToDoublePlaybackSpeed'],
    to: 'holdPlaybackRateMultiplier',
    renamesId: true,
    convert: ({ holdToDoublePlaybackSpeed }) => holdToDoublePlaybackSpeed === false ? 0 : 2,
  },
  {
    from: ['showThumbnailPreviews'],
    to: 'thumbnailPreviewMode',
    renamesId: true,
    byEditTime: true,
    convert: ({ showThumbnailPreviews }) => showThumbnailPreviews === false ? 'off' : 'animated',
  },
  // The Data Saver Thumbnails switch became a select that can also follow metered networks.
  {
    from: ['thumbnailDataSaver'],
    to: 'thumbnailDataSaverMode',
    renamesId: true,
    convert: ({ thumbnailDataSaver }) => thumbnailDataSaver === true ? 'always' : 'off',
  },
  // The Rotate Wide Videos to Landscape in Fullscreen switch became a select
  // that can also rotate only when the fullscreen button entered fullscreen.
  {
    from: ['rotateFullscreenToLandscape'],
    to: 'fullscreenLandscapeRotation',
    renamesId: true,
    convert: ({ rotateFullscreenToLandscape }) => rotateFullscreenToLandscape === false ? 'never' : 'always',
  },
  // Compact Tab Labels, which hid every label, became the Navigation Bar
  // Labels select, which can also show only the current page's label.
  {
    from: ['compactNavigationLabels'],
    to: 'navigationBarLabels',
    renamesId: true,
    convert: ({ compactNavigationLabels }) => compactNavigationLabels === true ? 'none' : 'all',
  },
  // The When Scrolling Down select, the mini player switch before it, and the
  // automatic Picture-in-Picture mode before that became the Keep the Player
  // Visible switch.
  {
    from: ['scrollPlayerMode', 'scrollMiniPlayerEnabled', 'autoPictureInPictureMode'],
    to: 'keepPlayerVisibleOnScroll',
    renamesId: true,
    firstSaved: true,
    convert: ({ scrollPlayerMode, scrollMiniPlayerEnabled, autoPictureInPictureMode }) => {
      if (autoPictureInPictureMode !== undefined) return autoPictureInPictureMode !== 'never'
      return keepPlayerVisibleOnScrollFromLegacy(scrollPlayerMode ?? scrollMiniPlayerEnabled)
    },
  },
  // The automatic Picture-in-Picture mode became combinable triggers. It
  // entered Picture-in-Picture on both tab changes and minimizing.
  {
    from: ['autoPictureInPictureOnTabChange', 'autoPictureInPictureMode'],
    to: 'autoPictureInPictureTriggers',
    firstSaved: true,
    convert: ({ autoPictureInPictureOnTabChange, autoPictureInPictureMode }) => {
      const enabled = autoPictureInPictureMode === undefined
        ? autoPictureInPictureOnTabChange === true
        : ['tab', 'both'].includes(autoPictureInPictureMode)
      return enabled ? ['tab', 'minimize'] : []
    },
  },
  // The navigation list replaced the switches that hid Home, Most Popular and
  // Trending. Hide Playlists stays, as it also controls playlist actions.
  // Devices still sync it, so synced entries can't tell whether an older
  // version hid the page with it.
  {
    from: [...FORMER_NAVIGATION_SWITCHES, 'hidePlaylists'],
    to: 'navigationItems',
    keep: ['hidePlaylists'],
    sync: false,
    convert: legacy => navigationItemsFromLegacySettings(legacy),
  },
  // The Blocked Items select replaced Enable Block Lists and Blur Blocked Items.
  {
    from: ['enableBlockLists', 'blurBlockedItems'],
    to: 'blockedItemsMode',
    renamesId: true,
    convert: ({ enableBlockLists, blurBlockedItems }) => blockedItemsModeFromSwitches(enableBlockLists, blurBlockedItems),
  },
  // The phone mini player's list of controls replaced Compact Mobile Mini Player.
  {
    from: ['compactMobileMiniPlayer'],
    to: 'phoneMiniPlayerControls',
    renamesId: true,
    byEditTime: true,
    convert: ({ compactMobileMiniPlayer }, controls) => phoneMiniPlayerControlsFromCompactSwitch(compactMobileMiniPlayer, controls),
  },
  // Tab Width and Upcoming Videos to Preload turn off at 0 instead of with
  // their own switch. Exports from before hold both the switch and its value.
  {
    from: ['useFixedTabWidth'],
    to: 'fixedTabWidth',
    renamesId: true,
    override: true,
    convert: ({ useFixedTabWidth }, width) => fixedTabWidthFromSwitch(useFixedTabWidth, width),
  },
  {
    from: ['ytDlpPreloadEnabled'],
    to: 'ytDlpPreloadCount',
    renamesId: true,
    override: true,
    convert: ({ ytDlpPreloadEnabled }, count) => ytDlpPreloadCountFromSwitch(ytDlpPreloadEnabled, count),
  },
  // The Use Cookies For select replaced the switches for each use.
  {
    from: ['ytDlpPlaybackAlwaysUseCookies', 'ytDlpDownloadUseCookies', 'ytDlpSubtitleUseCookies'],
    to: 'ytDlpCookieUses',
    convert: legacy => ytDlpCookieUsesFromSwitches({
      always: legacy.ytDlpPlaybackAlwaysUseCookies,
      downloads: legacy.ytDlpDownloadUseCookies,
      subtitles: legacy.ytDlpSubtitleUseCookies,
    }),
  },
  // Lists of choices replaced a switch for each choice.
  ...Object.entries(SWITCH_LISTS).map(([listKey, switches]) => ({
    from: Object.keys(switches),
    to: listKey,
    renamesId: true,
    convert: legacy => Object.entries(switches).filter(([switchKey]) => legacy[switchKey] === true).map(([, choice]) => choice),
  })),
  // Former settings that are no longer configurable. Keep Playing When
  // Navigating Away now also decides whether switching tabs shows the mini player.
  { from: ['updateRelativeTimestamps', 'monoAudio', 'scrollMiniPlayerOnAllTabs'], to: null },
  // Rating videos and posts no longer needs an opt-in. The one that reads the
  // account's ratings from YouTube covers comments and posts too, so it asks again.
  { from: ['youTubeAccountVideoRatings'], to: null },
  {
    from: ['showSubscriptionRefreshToast'],
    to: 'showProgressBarToast',
    convert: ({ showSubscriptionRefreshToast }) => showSubscriptionRefreshToast === true,
  },
  // Hide Live Chat covered both active chats and replays before the replay
  // preference was split out. Devices still sync it, see the navigation list.
  {
    from: ['hideLiveChat'],
    to: 'hideLiveChatReplay',
    keep: ['hideLiveChat'],
    sync: false,
    convert: ({ hideLiveChat }) => hideLiveChat === true,
  },
  // Auto Load Next Page used to control comments too.
  {
    from: ['generalAutoLoadMorePaginatedItemsEnabled'],
    to: 'autoLoadComments',
    keep: ['generalAutoLoadMorePaginatedItemsEnabled'],
    convert: ({ generalAutoLoadMorePaginatedItemsEnabled }) => generalAutoLoadMorePaginatedItemsEnabled !== false,
  },
  {
    from: ['useVerticalTabBar'],
    to: 'tabBarPosition',
    convert: ({ useVerticalTabBar }) => useVerticalTabBar === true ? 'left' : 'top',
  },
  // Playlists used the global thumbnail size before they got their own. Devices
  // still sync it, see the navigation list.
  {
    from: ['thumbnailSize'],
    to: 'playlistThumbnailSize',
    keep: ['thumbnailSize'],
    sync: false,
    convert: ({ thumbnailSize }) => thumbnailSize ?? SETTING_DEFAULTS.thumbnailSize,
  },
  {
    from: ['moveDownloadsToQuickSettings'],
    to: 'moveDownloadsToAppHeader',
    convert: ({ moveDownloadsToQuickSettings }) => moveDownloadsToQuickSettings !== true,
  },
  {
    from: ['hideAiVideoSummaries'],
    to: 'aiVideoSummaryMode',
    convert: ({ hideAiVideoSummaries }) => hideAiVideoSummaries === true ? 'hide' : 'collapsed',
  },
  // Pinned Quick Settings and settings excluded from sync follow the IDs of
  // the settings that replaced others.
  {
    from: ['quickSettings'],
    to: 'quickSettings',
    convert: ({ quickSettings }) => isFormerDefaultQuickSettings(quickSettings)
      ? DEFAULT_VALUE
      : hasReplacedSettingId(quickSettings) ? migrateSettingIds(quickSettings) : undefined,
  },
  {
    from: ['syncServerSettingsExcluded'],
    to: 'syncServerSettingsExcluded',
    convert: ({ syncServerSettingsExcluded: ids }) => hasReplacedSettingId(ids) ? migrateSettingIds(ids) : undefined,
  },
].map(Object.freeze))

/** @param {LegacySettingRule} rule */
const convertsInPlace = rule => rule.from.includes(rule.to)

/**
 * The former settings that a rule removes once it applied.
 * @param {LegacySettingRule} rule
 */
const removedSettingsOf = rule => rule.from.filter(key => key !== rule.to && !rule.keep?.includes(key))

/**
 * The saved former settings that a rule reads: all of them, or for
 * `firstSaved` rules only the first one.
 * @param {LegacySettingRule} rule
 * @param {(key: string) => boolean} isSaved
 * @param {(key: string) => unknown} valueOf
 */
function legacyValuesOf(rule, isSaved, valueOf) {
  const saved = rule.from.filter(isSaved)
  return Object.fromEntries((rule.firstSaved ? saved.slice(0, 1) : saved).map(key => [key, valueOf(key)]))
}

/**
 * Rules that replace former settings in a profile's own settings too, with the
 * former settings they remove there. Settings that are still settings stay
 * and only add to a conversion that a removed one starts.
 * @type {ReadonlyArray<{ rule: LegacySettingRule, to: string, from: readonly string[] }>}
 */
export const PROFILE_SETTING_REPLACEMENTS = LEGACY_SETTING_RULES
  .filter(rule => rule.to !== null && !convertsInPlace(rule))
  .map(rule => ({ rule, to: /** @type {string} */ (rule.to), from: removedSettingsOf(rule) }))
  .filter(({ from }) => from.length > 0)

/**
 * Replaces former settings in a profile's own settings. Its own value of a
 * replacement wins, unless the rule says otherwise. A former value that meant
 * the default gives the profile the default, instead of the shared value.
 * @param {Record<string, unknown>} settings
 * @returns {Record<string, unknown>} `settings` itself when it holds no former settings
 */
export function migrateLegacyProfileSettings(settings) {
  let migrated = settings
  for (const { rule, to, from } of PROFILE_SETTING_REPLACEMENTS) {
    const saved = from.filter(key => Object.hasOwn(settings, key))
    if (saved.length === 0) continue
    if (migrated === settings) migrated = { ...settings }
    for (const key of saved) delete migrated[key]
    if (!rule.override && Object.hasOwn(settings, to)) continue
    const value = rule.convert(legacyValuesOf(rule, key => Object.hasOwn(settings, key), key => settings[key]), settings[to])
    // Rules that read the saved replacement leave it as it is.
    if (value === DEFAULT_VALUE || (value === undefined && !rule.override && !Object.hasOwn(settings, to))) {
      migrated[to] = structuredClone(SETTING_DEFAULTS[to])
    } else if (value !== undefined) {
      migrated[to] = value
    }
  }
  return migrated
}

/**
 * The edit times of a profile's own settings, where a replacement that
 * `migrateLegacyProfileSettings` converts, or whose former settings a device
 * reset, has the latest edit time of the former settings it came from, unless
 * it was edited after them.
 * @param {Record<string, unknown>} settings the profile's settings as saved
 * @param {Record<string, unknown>} times
 * @returns {Record<string, unknown>} `times` itself when no time changes
 */
export function withReplacedProfileSettingTimes(settings, times) {
  let result = times
  for (const { rule, to, from } of PROFILE_SETTING_REPLACEMENTS) {
    const isSaved = key => Object.hasOwn(settings, key)
    const converts = from.some(isSaved)
    if (Object.hasOwn(settings, to) && !(rule.override && converts &&
      // An override that leaves the profile's own value as it is didn't edit it.
      rule.convert(legacyValuesOf(rule, isSaved, key => settings[key]), settings[to]) !== undefined)) continue
    // A conversion reads only some former settings, and settings that are
    // still settings. Times alone carry those of every former setting.
    const sources = converts ? Object.keys(legacyValuesOf(rule, isSaved, () => undefined)) : from
    let formerEditedAt = -Infinity
    for (const key of sources) {
      const time = times[key]
      if (typeof time === 'number' && Number.isFinite(time)) formerEditedAt = Math.max(formerEditedAt, time)
    }
    const editedAt = times[to]
    if (!Number.isFinite(formerEditedAt) || (typeof editedAt === 'number' && editedAt >= formerEditedAt)) continue
    result = { ...result, [to]: formerEditedAt }
  }
  return result
}

/** Former settings and the ones that replaced them. */
const REPLACED_SETTING_IDS = new Map(LEGACY_SETTING_RULES
  .filter(rule => rule.renamesId)
  .flatMap(rule => rule.from.map(from => [from, rule.to])))

/**
 * Replaces former switches in lists of setting ids, such as Quick Settings,
 * with the selects that replaced them.
 * @param {unknown} ids
 */
export function migrateSettingIds(ids) {
  return Array.isArray(ids)
    ? [...new Set(ids.map(id => REPLACED_SETTING_IDS.get(id) ?? id))]
    : ids
}

/** @param {unknown} ids */
export function hasReplacedSettingId(ids) {
  return Array.isArray(ids) && ids.some(id => REPLACED_SETTING_IDS.has(id))
}

/**
 * Replaces former settings in a settings object, such as an import, a backup or
 * the saved settings a scheduled backup holds. A current setting in it wins
 * over a former one, unless the rule says otherwise.
 * @param {Record<string, unknown>} settings
 * @returns {Record<string, unknown>}
 */
export function migrateLegacySettings(settings) {
  const migrated = { ...settings }
  const removed = new Set()
  for (const rule of LEGACY_SETTING_RULES) {
    const saved = rule.from.filter(key => Object.hasOwn(settings, key))
    if (saved.length === 0) continue
    for (const key of removedSettingsOf(rule)) removed.add(key)
    if (rule.to === null) continue
    if (!convertsInPlace(rule) && !rule.override && Object.hasOwn(settings, rule.to)) continue
    const value = rule.convert(legacyValuesOf(rule, key => Object.hasOwn(settings, key), key => settings[key]), settings[rule.to])
    if (value === DEFAULT_VALUE) {
      migrated[rule.to] = structuredClone(SETTING_DEFAULTS[rule.to])
    } else if (value !== undefined) {
      migrated[rule.to] = value
    }
  }
  for (const key of removed) delete migrated[key]
  return migrated
}

/**
 * Older app versions sync settings that newer ones replaced, such as Hide Video
 * Description instead of the Video descriptions select. Until a device syncs
 * the replacement, read it from the former setting's entry, so new and upgraded
 * devices keep the account's choice. The former entries stay for older versions.
 * Settings that stay on each device are not derived. Applies to server entries
 * and the last synced snapshot.
 * @param {Record<string, { key: string, value: unknown, updatedAt: number }>} remote
 */
export function migrateLegacySyncedSettings(remote) {
  const migrated = { ...remote }
  for (const rule of LEGACY_SETTING_RULES) {
    if (rule.to === null || rule.sync === false || NON_SYNCABLE_SETTINGS.has(rule.to)) continue
    const synced = rule.from.filter(key => remote[key])
    if (synced.length === 0) continue
    const legacy = legacyValuesOf(rule, key => Boolean(remote[key]), key => remote[key].value)
    const current = remote[rule.to]
    if (convertsInPlace(rule)) {
      const value = rule.convert(legacy, current.value)
      if (value === DEFAULT_VALUE) {
        migrated[rule.to] = { ...current, value: structuredClone(SETTING_DEFAULTS[rule.to]) }
      } else if (value !== undefined) {
        migrated[rule.to] = { ...current, value }
      }
      continue
    }
    // Several former settings can merge into one, which keeps the latest edit
    // of those it read.
    const updatedAt = Math.max(...Object.keys(legacy).map(key => remote[key].updatedAt))
    if (rule.override || rule.byEditTime) {
      // Older versions keep syncing the former setting, so it decides unless
      // the setting that replaced it was edited after it.
      if (updatedAt < current?.updatedAt) continue
    } else if (current) {
      continue
    }
    const value = rule.convert(legacy, current?.value)
    if (value === DEFAULT_VALUE) {
      migrated[rule.to] = { key: rule.to, value: structuredClone(SETTING_DEFAULTS[rule.to]), updatedAt }
    } else if (value !== undefined) {
      migrated[rule.to] = { key: rule.to, value, updatedAt }
    }
  }
  return migrated
}

/**
 * Settings split out of one that is still a setting, which are not saved yet,
 * with the value that setting gives them. Startup saves them once, so a later
 * change of the setting they came from is not copied.
 * @param {Map<string, unknown>} savedValues the saved settings by ID
 * @returns {Array<{ setting: string, value: unknown, from: readonly string[] }>}
 */
export function splitOutSettingValues(savedValues) {
  return LEGACY_SETTING_RULES
    .filter(rule => rule.keep && !savedValues.has(rule.to))
    .map(rule => ({
      setting: rule.to,
      value: rule.convert(Object.fromEntries(rule.from.filter(key => savedValues.has(key)).map(key => [key, savedValues.get(key)])), undefined),
      from: rule.from,
    }))
}

// Every setting that the stored migrations read
const STORED_MIGRATION_KEYS = [...new Set([
  ...LEGACY_SETTING_RULES.flatMap(rule => rule.to === null ? rule.from : [...rule.from, rule.to]),
  'defaultInvidiousInstance',
  'syncServerSettingUpdatedAt',
])]

/**
 * Apply the stored setting migrations shared by manual and scheduled backups.
 * Settings that only replace the default with the same value are not saved.
 * @param {any} datastore
 * @param {Array<{ _id: string, value?: unknown }>} [prefetchedDocs]
 * @returns {Promise<boolean>} whether any setting was written or removed
 */
export async function migrateStoredSettings(datastore, prefetchedDocs = null) {
  // Read every legacy key in one query: each lookup is a native round trip on mobile.
  const docs = prefetchedDocs ?? await datastore.findAsync({ _id: { $in: STORED_MIGRATION_KEYS } })
  const stored = new Map(docs.map(setting => [setting._id, setting.value]))
  /** @type {Map<string, unknown>} */
  const saved = new Map()
  const removed = new Set()

  // The rules that decided the value of their setting
  const decided = []
  for (const rule of LEGACY_SETTING_RULES) {
    // Settings that are still settings are saved once at startup instead.
    if (!rule.from.some(key => stored.has(key) && !rule.keep?.includes(key))) continue
    for (const key of removedSettingsOf(rule)) {
      if (stored.has(key)) removed.add(key)
    }
    if (rule.to === null) continue
    const hasCurrent = stored.has(rule.to)
    if (!convertsInPlace(rule) && !rule.override && hasCurrent) continue
    const value = rule.convert(legacyValuesOf(rule, key => stored.has(key), key => stored.get(key)), stored.get(rule.to))
    if (value === undefined) continue
    decided.push(rule)
    if (value === DEFAULT_VALUE) {
      if (hasCurrent) removed.add(rule.to)
    } else if (!areJsonValuesEqual(value, hasCurrent ? stored.get(rule.to) : SETTING_DEFAULTS[rule.to])) {
      saved.set(rule.to, value)
    }
  }

  // Older versions saved an Invidious instance's credentials in its URL, which
  // exports and sync include. They are a secret setting now, which
  // migrateSecretSettings encrypts next.
  const { instance, credentials } = splitInvidiousInstanceCredentials(stored.get('defaultInvidiousInstance'))
  if (credentials) {
    saved.set('invidiousInstanceCredentials', credentials)
    saved.set('defaultInvidiousInstance', instance)
  }
  // Settings derived from a former one keep its sync edit time, so a newer choice
  // from another device still wins over an edit made here before the upgrade.
  // Several former settings can merge into one, which keeps the latest edit.
  const updatedAt = stored.get('syncServerSettingUpdatedAt')
  if (isPlainObject(updatedAt)) {
    const carried = {}
    for (const [from, to] of REPLACED_SETTING_IDS) {
      if (Object.hasOwn(updatedAt, from) && !Object.hasOwn(updatedAt, to)) {
        carried[to] = Math.max(carried[to] ?? -Infinity, updatedAt[from])
      }
    }
    for (const rule of decided) {
      if (convertsInPlace(rule)) continue
      const sources = Object.keys(legacyValuesOf(rule, key => stored.has(key), () => undefined))
      const editedAt = Math.max(...sources.filter(key => Object.hasOwn(updatedAt, key)).map(key => updatedAt[key]))
      if (!Number.isFinite(editedAt)) continue
      // A former setting that decides over its replacement in sync, edited
      // after the replacement, keeps its newer edit time for the value it decided.
      const decidesByEditTime = rule.override || rule.byEditTime
      if (decidesByEditTime ? editedAt > (updatedAt[rule.to] ?? -Infinity) : !Object.hasOwn(updatedAt, rule.to)) {
        carried[rule.to] = Math.max(carried[rule.to] ?? -Infinity, editedAt)
      }
    }
    // Profiles' own settings keep their edit times under <profile settings ID>/<setting ID>.
    const formerProfileSettings = new Set(PROFILE_SETTING_REPLACEMENTS.flatMap(({ from }) => from))
    const profileIds = new Set(Object.keys(updatedAt)
      .filter(name => name.startsWith('profileSettings-') && formerProfileSettings.has(name.slice(name.indexOf('/') + 1)))
      .map(name => name.slice(0, name.indexOf('/'))))
    const missingProfileIds = [...profileIds].filter(id => !stored.has(id))
    const profiles = new Map(missingProfileIds.length > 0
      ? (await datastore.findAsync({ _id: { $in: missingProfileIds } })).map(setting => [setting._id, setting.value])
      : [])
    for (const id of profileIds) {
      const prefix = id + '/'
      const times = Object.fromEntries(Object.entries(updatedAt)
        .filter(([name]) => name.startsWith(prefix))
        .map(([name, time]) => [name.slice(prefix.length), time]))
      const profile = stored.has(id) ? stored.get(id) : profiles.get(id)
      const replaced = withReplacedProfileSettingTimes(isPlainObject(profile) ? profile : {}, times)
      for (const [settingId, time] of Object.entries(replaced)) {
        if (time !== times[settingId]) carried[prefix + settingId] = time
      }
    }
    if (Object.keys(carried).length > 0) {
      saved.set('syncServerSettingUpdatedAt', { ...updatedAt, ...carried })
    }
  }

  if (saved.size === 0 && removed.size === 0) return false
  try {
    // One transaction saves the replacements with their edit times and removes
    // the former settings, so a failure keeps every former setting for the
    // next start.
    await datastore.replaceManyAsync([...saved].map(([_id, value]) => ({ _id, value })), [...removed])
  } catch (error) {
    // The settings still load, with the former settings unconverted until then.
    console.error('Unable to migrate settings from older versions', error)
    return false
  }
  return true
}
