import { areJsonValuesEqual } from './jsonValues.js'
import { resolveBaseTheme, resolveSystemTheme } from '../../appearanceSettings.js'
import { CUSTOM_THEMES_SYNC_KEY, customThemeIdFromValue, normalizeCustomThemes } from '../../customTheme.js'
import { isRecord } from '../../sharedUtils.js'

export function areSyncSettingValuesEqual(key, left, right) {
  if (key === CUSTOM_THEMES_SYNC_KEY) {
    // Storage order and defaults filled in by different app versions are not edits.
    const normalize = themes => normalizeCustomThemes(themes).sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    return areJsonValuesEqual(normalize(left), normalize(right))
  }
  return areJsonValuesEqual(left, right)
}

export function resolveMergedThemeEntry(entry, themes, previousThemes, now) {
  let value = entry.value
  if (entry.key === 'baseTheme') {
    const deletedTheme = previousThemes.find(theme => theme.id === customThemeIdFromValue(value))
    value = resolveBaseTheme(value, resolveBaseTheme(deletedTheme?.basedOn, 'system'), themes)
  } else if (entry.key === 'systemLightTheme' || entry.key === 'systemDarkTheme') {
    value = resolveSystemTheme(value, entry.key === 'systemLightTheme' ? 'light' : 'dark', themes)
  }
  return value === entry.value ? entry : { ...entry, value, updatedAt: Math.max(now, entry.updatedAt) }
}

// Sync reads the settings that older versions sync, see `LEGACY_SETTING_RULES`.
export { migrateLegacySyncedSettings } from '../../datastores/settingsMigrations.js'

export function mergeSettingEntry({ key, value, old, remoteEntry, localUpdatedAt, now }) {
  const localChanged = old !== undefined && !areSyncSettingValuesEqual(key, value, old.value)

  if (!old && remoteEntry) return remoteEntry
  if (localChanged && (!remoteEntry || (localUpdatedAt ?? now) >= remoteEntry.updatedAt)) {
    return { key, value, updatedAt: localUpdatedAt ?? now }
  }
  // Equal edit times can have different storage representations. Keep the
  // server's entry so unchanged device snapshots cannot overwrite each other.
  if (remoteEntry && (!old || remoteEntry.updatedAt >= old.updatedAt)) return remoteEntry
  return old ?? { key, value, updatedAt: now }
}

// Lists whose items devices add and remove one at a time, by how they store an
// item's identity. When both devices edited an item, this device's edit wins.
// Items with an `editedAt` time keep their later edit instead, also against a
// server list older than the synced one, which an overlapping sync can upload.
const LIST_SETTINGS = {
  channelsHidden: { json: true, id: item => typeof item === 'string' ? item : item?.name },
  videosHidden: { json: true, id: item => item?.videoId },
  forbiddenTitles: { json: true, id: item => item },
  sponsorBlockChannelWhitelist: { json: false, id: item => item },
  // The later edit of a note wins
  timestampNotes: { json: false, id: item => item?.id, editedAt: item => item?.updatedAt ?? 0 },
  pinnedChannels: { json: false, id: item => item?.id },
  pinnedPlaylistIds: { json: false, id: item => item },
  pinnedSubscriptionGroupIds: { json: false, id: item => item },
  userPlaylistsPinnedIds: { json: false, id: item => item },
  followedChannels: { json: false, id: item => `${item?.platform}:${item?.id}` },
  followedRssFeeds: { json: false, id: item => item?.url },
}

// JSON objects with a value for each channel
const CHANNEL_VALUE_SETTINGS = new Set([
  'channelPlaybackSpeeds', 'channelVideoQualities', 'channelAudioTracks', 'channelSubtitlesStates',
  'channelVolumeBoosts',
])

// Groups that devices create, edit and fill one at a time, by the field that
// lists their members
const GROUP_SETTINGS = {
  subscriptionGroups: 'channelIds',
  playlistGroups: 'playlistIds',
}

export function isListSetting(key) {
  return Object.hasOwn(LIST_SETTINGS, key) || Object.hasOwn(GROUP_SETTINGS, key) || CHANNEL_VALUE_SETTINGS.has(key)
}

function parseListSetting(key, value) {
  if (!LIST_SETTINGS[key].json) return Array.isArray(value) ? value : null
  try {
    const list = JSON.parse(value)
    return Array.isArray(list) ? list : null
  } catch {
    return null
  }
}

function parseChannelValues(value) {
  try {
    const values = JSON.parse(value)
    return isRecord(values) ? values : null
  } catch {
    return null
  }
}

// Whether the items that both lists hold are in the same order
function haveSameOrder(first, second) {
  const firstIds = new Set(first)
  const secondIds = new Set(second)
  return areJsonValuesEqual(first.filter(itemId => secondIds.has(itemId)), second.filter(itemId => firstIds.has(itemId)))
}

/**
 * The server's copy of an item with the fields this device edited, so that a
 * fetched channel name here keeps a notification bell changed on another device
 */
function mergeEditedFields(local, base, remote) {
  if (!isRecord(local) || !isRecord(base) || !isRecord(remote)) return local
  const item = { ...remote }
  for (const field of new Set([...Object.keys(base), ...Object.keys(local)])) {
    if (areJsonValuesEqual(local[field], base[field])) continue
    if (Object.hasOwn(local, field)) {
      item[field] = local[field]
    } else {
      delete item[field]
    }
  }
  return item
}

/**
 * Merges a list setting, such as Hide Channels, by item against the last
 * synced list, so items added or removed on two devices before they synced are
 * all kept. Without a synced list, both devices' items are kept. A device's
 * reorder, such as of pins, is kept when the other device kept the order.
 */
export function mergeSettingListEntry(options) {
  const { key, value, old, remoteEntry, localUpdatedAt, now } = options
  if (Object.hasOwn(GROUP_SETTINGS, key)) return mergeGroupsEntry(options)
  if (CHANNEL_VALUE_SETTINGS.has(key)) return mergeChannelValuesEntry(options)
  const local = parseListSetting(key, value)
  const remote = remoteEntry && parseListSetting(key, remoteEntry.value)
  const base = old ? parseListSetting(key, old.value) : []
  if (!local || !remote || !base) return mergeSettingEntry(options)

  const { id, json, editedAt } = LIST_SETTINGS[key]
  const baseItems = new Map(base.map(item => [id(item), item]))
  const localItems = new Map(local.map(item => [id(item), item]))
  const merged = new Map(remote.map(item => [id(item), item]))
  for (const itemId of baseItems.keys()) {
    if (!localItems.has(itemId)) merged.delete(itemId)
  }
  for (const [itemId, item] of localItems) {
    const added = !baseItems.has(itemId)
    // Added here, or edited here (such as a fetched channel name) and still on
    // the server, also when both devices have it without a synced copy
    if (merged.has(itemId)
      ? editedAt
        ? editedAt(item) > editedAt(merged.get(itemId))
        : added || !areJsonValuesEqual(item, baseItems.get(itemId))
      : added) {
      merged.set(itemId, editedAt || added ? item : mergeEditedFields(item, baseItems.get(itemId), merged.get(itemId)))
    }
  }

  // A reorder here wins when the other device kept the synced order.
  const remoteIds = remote.map(id)
  let ids = [...merged.keys()]
  if (!haveSameOrder([...localItems.keys()], [...baseItems.keys()]) && haveSameOrder(remoteIds, [...baseItems.keys()])) {
    ids = [...[...localItems.keys()].filter(itemId => merged.has(itemId)), ...ids.filter(itemId => !localItems.has(itemId))]
  }
  const list = ids.map(itemId => merged.get(itemId))
  if (areJsonValuesEqual(list, remote)) return remoteEntry
  return {
    key,
    value: json ? JSON.stringify(list) : list,
    updatedAt: Math.max(localUpdatedAt ?? now, remoteEntry.updatedAt),
  }
}

/**
 * Merges the values saved per channel, such as playback speeds, by channel
 * against the last synced ones, so values saved or forgotten for different
 * channels on two devices before they synced are all kept. When both devices
 * changed the same channel, the later edit wins.
 */
function mergeChannelValuesEntry(options) {
  const { key, value, old, remoteEntry, localUpdatedAt, now } = options
  const local = parseChannelValues(value)
  const remote = remoteEntry && parseChannelValues(remoteEntry.value)
  const base = old ? parseChannelValues(old.value) : {}
  if (!local || !remote || !base) return mergeSettingEntry(options)

  // Without synced values, only an edit here can be newer than the server's
  const editedAt = localUpdatedAt ?? (old ? now : 0)
  const merged = { ...remote }
  for (const channelId of new Set([...Object.keys(base), ...Object.keys(local)])) {
    if (areJsonValuesEqual(local[channelId], base[channelId])) continue
    if (!areJsonValuesEqual(remote[channelId], base[channelId]) && editedAt < remoteEntry.updatedAt) continue
    if (Object.hasOwn(local, channelId)) merged[channelId] = local[channelId]
    else delete merged[channelId]
  }
  if (areJsonValuesEqual(merged, remote)) return remoteEntry
  return { key, value: JSON.stringify(merged), updatedAt: Math.max(editedAt, remoteEntry.updatedAt) }
}

const membersOf = (group, membersKey) => Array.isArray(group?.[membersKey]) ? group[membersKey] : []

/**
 * Merges groups, such as subscription groups, by group against the last
 * synced ones, and their members by those added and removed, so groups and
 * members edited on two devices before they synced are all kept. When both
 * devices edited the same field of a group, such as its name, the later edit
 * wins. A group removed on either device stays removed.
 */
function mergeGroupsEntry(options) {
  const { key, value, old, remoteEntry, localUpdatedAt, now } = options
  if (!Array.isArray(value) || !Array.isArray(remoteEntry?.value) || (old && !Array.isArray(old.value))) {
    return mergeSettingEntry(options)
  }

  const membersKey = GROUP_SETTINGS[key]
  const byId = groups => new Map(groups.filter(group => typeof group?.id === 'string').map(group => [group.id, group]))
  const baseGroups = byId(old?.value ?? [])
  const localGroups = byId(value)
  const merged = byId(remoteEntry.value)
  const editedAt = localUpdatedAt ?? now
  for (const groupId of baseGroups.keys()) {
    if (!localGroups.has(groupId)) merged.delete(groupId)
  }
  for (const [groupId, local] of localGroups) {
    const base = baseGroups.get(groupId)
    const remote = merged.get(groupId)
    // Removed on another device
    if (base && !remote) continue
    if (!remote) {
      merged.set(groupId, local)
      continue
    }
    if (base && areJsonValuesEqual(local, base)) continue

    const group = { ...remote }
    for (const field of new Set([...Object.keys(local), ...Object.keys(remote), ...Object.keys(base ?? {})])) {
      if (field === membersKey) continue
      if (areJsonValuesEqual(local[field], base?.[field])) continue
      if (!areJsonValuesEqual(remote[field], base?.[field]) && editedAt < remoteEntry.updatedAt) continue
      if (Object.hasOwn(local, field)) group[field] = local[field]
      else delete group[field]
    }
    const baseMembers = new Set(membersOf(base, membersKey))
    const localMembers = membersOf(local, membersKey)
    const kept = membersOf(remote, membersKey).filter(id => !baseMembers.has(id) || localMembers.includes(id))
    group[membersKey] = [...kept, ...localMembers.filter(id => !baseMembers.has(id) && !kept.includes(id))]
    merged.set(groupId, group)
  }

  const groups = [...merged.values()]
  if (areJsonValuesEqual(groups, remoteEntry.value)) return remoteEntry
  return { key, value: groups, updatedAt: Math.max(editedAt, remoteEntry.updatedAt) }
}

/**
 * When each of the own settings of a profile in a synced entry was last
 * edited, by setting, also for those that went back to the shared value.
 * Entries from versions that synced no such times count each setting as
 * edited with the entry.
 * @param {{ value: Record<string, unknown>, updatedAt: number, settingsUpdatedAt?: unknown }} entry
 * @returns {Record<string, number>}
 */
export function profileSettingTimesOf(entry) {
  const times = Object.fromEntries(Object.entries(isRecord(entry.settingsUpdatedAt) ? entry.settingsUpdatedAt : {})
    .filter(([, editedAt]) => Number.isFinite(editedAt)))
  for (const settingId of Object.keys(entry.value)) {
    if (!Object.hasOwn(times, settingId)) times[settingId] = entry.updatedAt
  }
  return times
}

/**
 * Merges the own settings of a profile by setting against the last synced
 * ones, so settings edited on two devices before they synced are all kept.
 * When both devices edited the same setting, the later edit of that setting
 * wins, which `settingsUpdatedAt` of the entry and `localSettingUpdatedAt`
 * give. Turning own settings on or off, or merging without synced settings,
 * replaces them all.
 * @param {object} options see `mergeSettingEntry`
 * @param {(settingId: string) => number | undefined} [options.localSettingUpdatedAt]
 *   when this device last edited a setting, if it saved that
 * @param {Iterable<string>} [options.localSettingIds] the settings this device
 *   saved edit times for, also those it reset to the shared value
 * @param {(settingId: string) => boolean} [options.syncsSetting] whether this device syncs a setting
 */
export function mergeProfileSettingsEntry(options) {
  const {
    key, value, old, remoteEntry, localUpdatedAt, localSettingUpdatedAt = () => undefined,
    localSettingIds = [], syncsSetting = () => true, now,
  } = options
  if (!isRecord(value) || !isRecord(remoteEntry?.value) || !isRecord(old?.value)) {
    return mergeSettingEntry(options)
  }

  const base = old.value
  const merged = { ...remoteEntry.value }
  const times = profileSettingTimesOf(remoteEntry)
  const baseTimes = profileSettingTimesOf(old)
  // Only times that devices recorded for a setting show an edit that went
  // back to the synced value; fallback times are those of the whole entry.
  const remoteSettingTimes = isRecord(remoteEntry.settingsUpdatedAt) ? remoteEntry.settingsUpdatedAt : {}
  // Also settings that only edit times name: those a device set and reset
  // to the shared value since this device last synced.
  const settingIds = new Set([
    ...Object.keys(base), ...Object.keys(value), ...Object.keys(remoteEntry.value),
    ...Object.keys(remoteSettingTimes), ...localSettingIds,
  ])
  for (const settingId of settingIds) {
    if (!syncsSetting(settingId)) continue
    const local = Object.hasOwn(value, settingId) ? value[settingId] : undefined
    const synced = Object.hasOwn(base, settingId) ? base[settingId] : undefined
    const remote = Object.hasOwn(merged, settingId) ? merged[settingId] : undefined
    const baseEditedAt = Object.hasOwn(baseTimes, settingId) ? baseTimes[settingId] : old.updatedAt
    const localSettingEditedAt = localSettingUpdatedAt(settingId)
    if (areJsonValuesEqual(local, synced) && !(localSettingEditedAt > baseEditedAt)) continue
    // Edits here save their time, so without one or a synced value, sync set
    // this value before a version that didn't know the setting dropped the
    // synced one. What the server has now is newer.
    if (localSettingEditedAt === undefined && synced === undefined && Object.hasOwn(times, settingId)) continue
    const editedAt = localSettingEditedAt ?? localUpdatedAt ?? now
    const remoteEditedAt = Object.hasOwn(times, settingId) ? times[settingId] : remoteEntry.updatedAt
    const remoteChanged = !areJsonValuesEqual(remote, synced) || remoteSettingTimes[settingId] > baseEditedAt
    if (remoteChanged && editedAt < remoteEditedAt) continue
    if (local === undefined) delete merged[settingId]
    else merged[settingId] = local
    times[settingId] = editedAt
  }

  if (areJsonValuesEqual(merged, remoteEntry.value) && areJsonValuesEqual(times, profileSettingTimesOf(remoteEntry))) return remoteEntry
  return {
    key,
    value: merged,
    updatedAt: Math.max(localUpdatedAt ?? now, remoteEntry.updatedAt),
    settingsUpdatedAt: times,
  }
}

/**
 * Merges a virtual setting that holds `{ value, updatedAt }` records per item,
 * such as a channel or playlist, so edits to different items on two devices
 * never overwrite one another. Items absent from this device are kept.
 */
export function mergeSettingItemsEntry(options) {
  const remote = options.remoteEntry?.value ?? {}
  const value = { ...remote }
  let updatedAt = options.remoteEntry?.updatedAt ?? options.old?.updatedAt ?? 0
  for (const [itemId, local] of Object.entries(options.value)) {
    const localUpdatedAt = local.updatedAt
    const old = localUpdatedAt === undefined ? undefined : options.old?.value?.[itemId]
    const remoteEntry = remote[itemId]
    // A local edit newer than the remote one wins and keeps its edit time, also
    // when it restores the synced value, or when there is no synced baseline.
    const entry = localUpdatedAt !== undefined && (!old || localUpdatedAt > old.updatedAt) &&
      !(localUpdatedAt <= remoteEntry?.updatedAt)
      ? { value: local.value, updatedAt: localUpdatedAt }
      : mergeSettingEntry({
          key: itemId,
          value: local.value,
          old,
          remoteEntry,
          localUpdatedAt,
          now: options.now
        })
    value[itemId] = { value: entry.value, updatedAt: entry.updatedAt }
    updatedAt = Math.max(updatedAt, entry.updatedAt)
  }
  return { key: options.key, value, updatedAt }
}
