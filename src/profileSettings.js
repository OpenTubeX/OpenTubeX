// @ts-check
import { MAIN_PROFILE_ID } from './constants.js'
import { isValidSeparateProfileId, profileDatastorePrefix } from './datastores/profileDatastoreNames.js'
import { NON_TRANSFERABLE_SETTINGS } from './nonTransferableSettings.js'
import { areJsonValuesEqual } from './renderer/helpers/jsonValues.js'
import { hasReplacedSettingId, migrateSettingIds, PROFILE_SETTING_REPLACEMENTS } from './datastores/settingsMigrations.js'

/*
 * A profile can use its own settings instead of the shared ones. It saves only
 * the values that differ, in the setting `profileSettings-<hex profile ID>`,
 * which also syncs under that key. Every other setting uses the shared value.
 * The ID holds no dot, as it also names its edit time in
 * `syncServerSettingUpdatedAt`, whose field names can't, and with a setting's
 * ID the edit time of that setting, see `profileSettingEditTimeId`.
 */

const PROFILE_SETTINGS_PREFIX = 'profileSettings-'

/**
 * Settings that stay the same in every profile. They describe this device,
 * the app's windows or background work rather than how a profile browses, or
 * they hold data the profiles share, which a profile's own settings must not
 * change for the others.
 */
export const SHARED_ONLY_SETTINGS = new Set([
  // Credentials, paths, proxies, backups, the sync server, accounts, tray and
  // window options, and other settings that don't leave this device.
  ...NON_TRANSFERABLE_SETTINGS,
  // App startup, windows and memory
  'defaultProfile',
  'checkForUpdates',
  'internetConnectivityChecks',
  'startupBehavior',
  'customTitleBar',
  'confirmCloseApp',
  'confirmCloseWindowWithMultipleTabs',
  'confirmQuitWithRunningDownloads',
  'closeWindowWithLastTab',
  'openDeepLinksInNewWindow',
  'autoUnloadTabs',
  'autoUnloadMemoryThreshold',
  'autoUnloadTabPercentage',
  'scrollMiniPlayerSavedRect',
  'crossTabMiniPlayerSavedRect',
  // The main process reads these when it opens a window, before a profile is
  // active, and its zoom commands change the shared scale.
  'hideStartupSplash',
  'uiScale',
  // The main process applies these to every window, or reads them for its
  // own menus, tabs and downloads.
  'contextMenuSearchEngines',
  'keyboardShortcuts',
  'tabCloseFocus',
  'newTabPosition',
  'switchToNewTabs',
  'rememberTabNavigationHistory',
  'currentLocale',
  'useAITranslationCompletions',
  'enableDownloads',
  'showSkipSilenceButton',
  'enableSkipSilenceByDefault',
  'showTaskbarMediaButtons',
  // Notifications, background refreshes and downloads run for every profile.
  'notificationMode',
  'enableUploadNotifications',
  'inactiveChannelNotificationDays',
  'commentReplyNotifications',
  'twitchLiveNotifications',
  // Hides the followed channels of other platforms from the refreshes and
  // notifications above, so it's shared like the channels themselves.
  'disabledPlatforms',
  'enableClosedAppSubscriptionRefresh',
  // The index is one for all profiles
  'indexSubscribedChannels',
  'saveChannelData',
  'ytDlpMaxConcurrentDownloads',
  'ytDlpDownloadBandwidthLimit',
  'ytDlpAutomaticDownloadRules',
  'ytDlpAutomaticDownloadConditions',
  // Retention deletes the history and searches that other profiles may share,
  // and the video metadata history, which the main process also records, is
  // one for all profiles.
  'historyRetentionDays',
  'searchHistoryRetentionDays',
  'enableVideoMetadataCache',
  'trackRemovedVideos',
  'removedVideoNotifications',
  'removedVideoRetentionDays',
  'removedVideoCheckIntervalHours',
  // Identities and drafts
  'sponsorBlockUserId',
  'sponsorBlockGeneratedUserId',
  'sponsorBlockDraftSegmentsByVideoId',
  // The Invidious credentials are saved for the shared instance.
  'defaultInvidiousInstance',
  // Data kept with the settings
  'channelsHidden',
  'forbiddenTitles',
  'sponsorBlockChannelWhitelist',
  'followedRssFeeds',
  'followedChannels',
  'subscriptionGroups',
  'timestampNotes',
  'subscribedChannelsCustomOrder',
  'pinnedChannels',
  'pinnedChannelMetadata',
  'pinnedPlaylistIds',
  'playlistBookmarks',
  'playlistReverseStates',
  'quickBookmarkTargetPlaylistId',
  'sharePlaylistId',
  'userPlaylistsCustomOrder',
  'userPlaylistsPinnedIds',
  'playlistGroups',
  'channelPlaybackSpeeds',
  'channelVideoQualities',
  'channelSubtitlesStates',
  'channelVolumes',
])

/**
 * Whether a profile can use its own settings. The main profile always uses
 * the shared ones, and other IDs can't name the setting, see
 * `isValidSeparateProfileId`.
 * @param {unknown} profileId
 * @returns {profileId is string}
 */
export function canHaveOwnSettings(profileId) {
  // `__proto__` can't key the own settings of each profile in plain objects.
  return profileId !== MAIN_PROFILE_ID && profileId !== '__proto__' && isValidSeparateProfileId(profileId)
}

/**
 * The ID of the setting that holds a profile's own settings, which is also
 * their key on the sync server.
 * @param {string} profileId
 */
export function profileSettingsId(profileId) {
  return PROFILE_SETTINGS_PREFIX + profileDatastorePrefix(profileId).slice('profile-'.length)
}

/**
 * The name under which `syncServerSettingUpdatedAt` saves when this device
 * last edited a profile's own value of a setting, also when it went back to
 * the shared value, so sync can tell which device's edit of it is newer.
 * @param {string} id the ID of the profile's settings, see `profileSettingsId`
 * @param {string} settingId
 */
export function profileSettingEditTimeId(id, settingId) {
  return `${id}/${settingId}`
}

/**
 * The edit time names, see `profileSettingEditTimeId`, of the settings that
 * differ between two versions of a profile's own settings.
 * @param {string} id the ID of the profile's settings
 * @param {unknown} previous the saved settings, or null if the profile uses the shared ones
 * @param {unknown} next
 * @returns {string[]}
 */
export function changedProfileSettingEditTimeIds(id, previous, next) {
  // Settings from another realm, such as a test's, have another prototype.
  const settingsOf = value => value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const before = settingsOf(previous)
  const after = settingsOf(next)
  const valueOf = (settings, settingId) => Object.hasOwn(settings, settingId) ? settings[settingId] : undefined
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(settingId => !sameSettingValue(valueOf(before, settingId), valueOf(after, settingId)))
    .map(settingId => profileSettingEditTimeId(id, settingId))
}

/**
 * Whether a setting, or for a profile's own settings any of them, was edited
 * between two versions of `syncServerSettingUpdatedAt`, also when the edit
 * restored the earlier value.
 * @param {Record<string, unknown>} before
 * @param {Record<string, unknown>} after
 * @param {string} id the setting's ID, or that of a profile's own settings
 */
export function settingEditedBetween(before, after, id) {
  const timeOf = (times, name) => Object.hasOwn(times, name) ? times[name] : undefined
  const prefix = profileSettingEditTimeId(id, '')
  return [...Object.keys(before), ...Object.keys(after)]
    .some(name => (name === id || name.startsWith(prefix)) && timeOf(before, name) !== timeOf(after, name))
}

/**
 * @param {unknown} settingId
 * @returns {settingId is string}
 */
export function isProfileSettingsId(settingId) {
  return typeof settingId === 'string' && settingId.startsWith(PROFILE_SETTINGS_PREFIX)
}

// Keeps a leading U+FEFF, which profile IDs can start with.
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/**
 * The profile whose own settings a setting holds, or null for other settings.
 * @param {unknown} settingId a saved setting's ID, or a key from the server
 * @returns {string | null}
 */
export function profileIdFromSettingsId(settingId) {
  if (!isProfileSettingsId(settingId)) return null
  const hex = settingId.slice(PROFILE_SETTINGS_PREFIX.length)
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[\da-f]+$/.test(hex)) return null
  try {
    const bytes = Array.from({ length: hex.length / 2 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16))
    const profileId = decoder.decode(new Uint8Array(bytes))
    return canHaveOwnSettings(profileId) && profileSettingsId(profileId) === settingId ? profileId : null
  } catch {
    return null
  }
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
}

/**
 * The own settings of a profile in a map of them by profile ID, which keys
 * like `__proto__` can't reach through the prototype.
 * @param {Record<string, unknown> | undefined} overrides
 * @param {string} profileId
 */
export function ownSettingsOf(overrides, profileId) {
  return overrides && Object.hasOwn(overrides, profileId) ? overrides[profileId] : undefined
}

/**
 * The own settings of each profile in saved settings, by profile ID.
 * @param {Iterable<{ _id: string, value: unknown }>} records
 * @returns {Record<string, Record<string, unknown>>}
 */
export function collectProfileSettings(records) {
  /** @type {Record<string, Record<string, unknown>>} */
  const profiles = {}
  for (const { _id, value } of records) {
    const profileId = profileIdFromSettingsId(_id)
    if (profileId !== null && isPlainObject(value)) profiles[profileId] = { ...value }
  }
  return profiles
}

/**
 * Whether two setting values are equal, whatever the order of their keys,
 * which can differ between devices.
 * @param {unknown} a
 * @param {unknown} b
 */
export function sameSettingValue(a, b) {
  return areJsonValuesEqual(a, b)
}

/**
 * A copy of a saved setting value, also of one in a reactive store.
 * @template T
 * @param {T} value
 * @returns {T}
 */
function copySettingValue(value) {
  return value === undefined ? value : JSON.parse(JSON.stringify(value))
}

/**
 * The settings of a profile that `isProfileSpecific` lets it have.
 * @param {unknown} settings
 * @param {(settingId: string) => boolean} isProfileSpecific
 * @returns {Record<string, unknown>}
 */
export function profileSettingsOf(settings, isProfileSpecific) {
  if (!isPlainObject(settings)) return {}
  return Object.fromEntries(Object.entries(withReplacedSettings(settings)).filter(([key]) => isProfileSpecific(key)))
}

/**
 * Profiles saved by older versions, also on other devices, can hold settings
 * that a newer one replaced. Their own value of the replacement keeps its place.
 * @param {Record<string, unknown>} settings
 */
export function withReplacedSettings(settings) {
  let result = settings
  for (const [from, to, convert] of PROFILE_SETTING_REPLACEMENTS) {
    if (!Object.hasOwn(settings, from)) continue
    if (result === settings) result = { ...settings }
    if (!Object.hasOwn(result, to)) result[to] = convert(settings[from])
    delete result[from]
  }
  if (hasReplacedSettingId(settings.quickSettings)) {
    result = { ...result, quickSettings: migrateSettingIds(settings.quickSettings) }
  }
  return result
}

/**
 * The edit times of a profile's own settings, see `profileSettingTimesOf`,
 * where a setting that `withReplacedSettings` converts, or that a device
 * reset, also edited the setting that replaced it, unless the profile has
 * its own value of that one.
 * @param {unknown} settings the profile's settings as saved, before `withReplacedSettings`
 * @param {Record<string, unknown>} times
 */
export function withReplacedSettingTimes(settings, times) {
  if (!isPlainObject(settings)) return times
  let result = times
  for (const [from, to] of PROFILE_SETTING_REPLACEMENTS) {
    const formerEditedAt = times[from]
    const editedAt = times[to]
    if (Object.hasOwn(settings, to) ||
      typeof formerEditedAt !== 'number' || !Number.isFinite(formerEditedAt) ||
      (typeof editedAt === 'number' && editedAt >= formerEditedAt)) continue
    result = { ...result, [to]: formerEditedAt }
  }
  return result
}

/**
 * The own settings of a profile that sync uploads: those that `isSynced`
 * accepts, sorted so that equal settings compare equal.
 * @param {unknown} settings the profile's own settings, or null if it uses the shared ones
 * @param {(settingId: string) => boolean} isSynced
 * @returns {Record<string, unknown> | null}
 */
export function syncedProfileSettingsOf(settings, isSynced) {
  if (!isPlainObject(settings)) return null
  return Object.fromEntries(Object.entries(profileSettingsOf(settings, isSynced))
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, value]) => [key, copySettingValue(value)]))
}

/**
 * The shared value of a setting, also while the active profile replaces it.
 * @param {Record<string, any>} settings the settings state
 * @param {string} settingId
 */
export function sharedSettingValue(settings, settingId) {
  const shared = settings.profileSettingsState?.shared
  return shared && Object.hasOwn(shared, settingId) ? shared[settingId] : settings[settingId]
}

/**
 * What showing the settings of `target` changes, from the settings state,
 * whose `profileSettingsState` holds each profile's own settings and the
 * shared values the shown ones replace.
 * @param {Record<string, any>} settings
 * @param {string | null} target the profile whose own settings to show, or null for the shared ones
 * @param {(settingId: string) => boolean} isProfileSpecific
 * @param {(settingId: string, value: unknown) => unknown} [normalize] gives a profile's own value as the setting saves it
 * @returns {{ applied: string | null, shared: Record<string, unknown>, values: Record<string, unknown>, changed: string[] }}
 *   `shared` holds the shared values that `values` replace, and `changed` the settings whose value changes
 */
export function planProfileSettingsOf(settings, target, isProfileSpecific, normalize = (_, value) => value) {
  const current = settings.profileSettingsState
  const own = Object.fromEntries(Object.entries(profileSettingsOf(target === null ? null : ownSettingsOf(current.overrides, target), isProfileSpecific))
    .map(([key, value]) => [key, normalize(key, value)]))
  /** @type {Record<string, unknown>} */
  const shared = {}
  /** @type {Record<string, unknown>} */
  const values = {}
  for (const [key, value] of Object.entries(current.shared)) {
    if (!Object.hasOwn(own, key)) values[key] = value
  }
  for (const [key, value] of Object.entries(own)) {
    shared[key] = Object.hasOwn(current.shared, key) ? current.shared[key] : settings[key]
    values[key] = value
  }
  const changed = Object.keys(values).filter(key => !sameSettingValue(settings[key], values[key]))
  return {
    applied: target,
    shared,
    values: Object.fromEntries(changed.map(key => [key, copySettingValue(values[key])])),
    changed,
  }
}
