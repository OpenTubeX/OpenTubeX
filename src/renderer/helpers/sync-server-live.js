// @ts-check
import { getConfiguredKeyboardShortcuts } from '../../constants.js'
import { keyboardShortcutsEqual } from './keyboardShortcuts.js'
import { areJsonValuesEqual } from './jsonValues.js'
import { normalizeSubscriptionChannelSettings } from './subscription-channels.js'
import { isScopedSubscriptionSettingsSyncKey } from './subscription-settings-sync.js'
import { PLAYLIST_PREFERENCES_SYNC_KEYS, normalizePlaylistPreferences } from './playlist-preferences-sync.js'
import { parseCaptionSettings } from './player/caption-settings.js'
import { isVideoId } from '../../sharedUtils.js'

// Decrypted collections are cached only for this renderer session. A new account,
// key, or token starts with an empty cache; snapshots remain merge baselines.
// Collections are shared with sync documents, which never edit them in place.
export class SyncCollectionCache {
  constructor() {
    this.identity = ''
    this.collections = new Map()
    this.syncedRevisions = new Map()
  }

  use(identity) {
    if (identity !== this.identity) {
      this.identity = identity
      this.collections.clear()
      this.syncedRevisions.clear()
    }
  }

  isSynced(collection, revision) {
    return this.syncedRevisions.get(collection) === revision
  }

  markSynced(collections) {
    for (const collection of collections) {
      // The cache is cleared when the account, key, or token changes mid-sync.
      const cached = this.collections.get(collection)
      if (cached) this.syncedRevisions.set(collection, cached.revision)
    }
  }

  /** The newest cached revision, which a server may extend with its changes. */
  latest(collection) {
    return this.collections.get(collection) ?? null
  }

  /** A sync passes the identity it started with, so a late write after an account change is dropped. */
  put(collection, revision, data, identity = this.identity) {
    if (identity === this.identity) this.collections.set(collection, { revision, data })
  }
}

const NOISY_ACTIVITY_SETTINGS = new Set([
  'channelPlaybackSpeeds', 'channelVolumes', 'channelSubtitlesStates', 'channelVideoQualities',
  'playlistReverseStates', 'sponsorBlockDraftSegmentsByVideoId',
])
// A bounded batch stays below the server's encrypted-event size limit on large imports.
const MAX_ACTIVITY_CHANGES = 64
const MAX_ACTIVITY_TEXT_BYTES = 128

function activityText(value) {
  return typeof value === 'string' && value.length > 0 &&
    new TextEncoder().encode(value).length <= MAX_ACTIVITY_TEXT_BYTES
    ? value
    : null
}

/**
 * @param {unknown} entries
 * @param {(entry: any) => unknown} getId
 * @returns {Map<string, any>}
 */
function byId(entries, getId) {
  return new Map(/** @type {[string, any][]} */ ((Array.isArray(entries) ? entries : [])
    .map(entry => [getId(entry), entry]).filter(([id]) => typeof id === 'string' && id.length > 0)))
}

function addSummary(changes, field, name) {
  if (changes.some(change => change[field] === name && !change.action && !change.detail)) return
  changes.push(field === 'key' ? { key: name, value: null } : { collection: name })
}

function sameItemsReordered(before, after) {
  const oldIds = [...before.keys()]
  const newIds = [...after.keys()]
  return oldIds.length === newIds.length &&
    oldIds.some((id, index) => id !== newIds[index]) &&
    oldIds.every(id => after.has(id))
}

function describeItemNameChanges(before, after, title, add, rename, update) {
  for (const [id, entry] of before) {
    if (!after.has(id)) add('removed', title(entry))
  }
  for (const [id, entry] of after) {
    if (!before.has(id)) add('added', title(entry))
  }
  for (const [id, current] of after) {
    const previous = before.get(id)
    if (!previous) continue
    const oldTitle = title(previous)
    const newTitle = title(current)
    if (oldTitle !== newTitle) {
      if (oldTitle && newTitle) rename(oldTitle, newTitle)
      else add(null, null)
    }
    update(previous, current, newTitle)
  }
}

function describeCollectionChanges(collection, before, after, changes, channelNames) {
  const id = collection === 'subscriptions'
    ? entry => entry?.id
    : collection === 'playlistBookmarks'
      ? entry => entry?.playlist?.id
      : entry => entry?.playlist?.id ?? entry?.group?.id
  const oldItems = byId(before, id)
  const newItems = byId(after, id)
  const title = entry => activityText(collection === 'subscriptions'
    ? entry?.name
    : collection === 'playlistBookmarks'
      ? entry?.playlist?.title
      : entry?.playlist?.title ?? entry?.group?.title)
  const add = (action, item, parent) => {
    if (item) changes.push({ collection, action, item, ...(parent ? { parent } : {}) })
    else addSummary(changes, 'collection', collection)
  }

  describeItemNameChanges(oldItems, newItems, title, add, (item, value) => {
    changes.push({ collection, action: 'renamed', item, value })
  }, (previous, current, newTitle) => {
    if (collection === 'playlists') {
      const parent = newTitle
      const oldVideos = byId(previous.videos, video => video?.id)
      const newVideos = byId(current.videos, video => video?.id)
      for (const [videoId, video] of oldVideos) {
        if (!newVideos.has(videoId)) add('removed', activityText(video?.title), parent)
      }
      for (const [videoId, video] of newVideos) {
        if (!oldVideos.has(videoId)) add('added', activityText(video?.title), parent)
      }
      if (previous.playlist?.description !== current.playlist?.description || sameItemsReordered(oldVideos, newVideos)) {
        if (newTitle) changes.push({ collection, action: 'updated', item: newTitle })
        else addSummary(changes, 'collection', collection)
      }
    } else if (collection === 'profiles') {
      const parent = newTitle
      const oldChannels = byId(previous.channels, channel => channel?.id)
      const newChannels = byId(current.channels, channel => channel?.id)
      for (const [channelId, channel] of oldChannels) {
        if (!newChannels.has(channelId)) add('removed', activityText(channel?.name) ?? channelNames.get(channelId), parent)
      }
      for (const [channelId, channel] of newChannels) {
        if (!oldChannels.has(channelId)) add('added', activityText(channel?.name) ?? channelNames.get(channelId), parent)
      }
      if (previous.group?.bg_color !== current.group?.bg_color ||
          previous.group?.text_color !== current.group?.text_color ||
          sameItemsReordered(oldChannels, newChannels)) {
        if (newTitle) changes.push({ collection, action: 'updated', item: newTitle })
        else addSummary(changes, 'collection', collection)
      }
    }
  })
}

const CAPTION_DETAIL_KEYS = {
  fontFamily: 'Font Family.Font Family',
  fontColor: 'Text Color',
  fontOpacity: 'Text Opacity',
  fontScaleFactor: 'Font Size',
  backgroundColor: 'Background Color',
  backgroundOpacity: 'Background Opacity',
  characterEdgeStyle: 'Edge Style.Edge Style',
  positionArea: 'Anchor.Anchor',
}

function describeSubscriptionSettings(before, after, changes, channelNames) {
  const oldChannels = before ?? {}
  const currentChannels = after ?? {}
  for (const id of new Set([...Object.keys(oldChannels), ...Object.keys(currentChannels)])) {
    const previous = normalizeSubscriptionChannelSettings(oldChannels[id]?.value)
    const current = normalizeSubscriptionChannelSettings(currentChannels[id]?.value)
    if (areJsonValuesEqual(previous, current)) continue
    const channel = channelNames.get(id)
    if (!channel) { addSummary(changes, 'key', 'subscriptionChannelSettings'); continue }
    for (const detail of ['feedTypes', 'notificationFeedTypes', 'dailyVideoLimit', 'showMembersOnly', 'showRefreshErrors', 'trackRemovedVideos']) {
      if (areJsonValuesEqual(previous[detail], current[detail])) continue
      const value = detail === 'feedTypes' || detail === 'notificationFeedTypes'
        ? current[detail].join(',')
        : detail === 'dailyVideoLimit'
          ? current.dailyVideoLimit === undefined
            ? 'global'
            : current.dailyVideoLimit === null ? 'unlimited' : current.dailyVideoLimit
          : current[detail]
      changes.push({ key: 'subscriptionChannelSettings', detail, item: channel, value })
    }
  }
}

function describePlaylistPreferences(key, before, after, changes, playlistNames) {
  const oldPlaylists = before ?? {}
  const currentPlaylists = after ?? {}
  for (const id of new Set([...Object.keys(oldPlaylists), ...Object.keys(currentPlaylists)])) {
    const previous = normalizePlaylistPreferences(oldPlaylists[id]?.value, key)
    const current = normalizePlaylistPreferences(currentPlaylists[id]?.value, key)
    if (areJsonValuesEqual(previous, current)) continue
    const playlist = playlistNames.get(id)
    if (!playlist) { addSummary(changes, 'key', key); continue }
    for (const detail of Object.keys(current)) {
      if (previous[detail] !== current[detail]) {
        changes.push({ key, detail, item: playlist, value: current[detail] })
      }
    }
  }
}

function describeCaptionSettings(before, after, changes) {
  const previous = parseCaptionSettings(before)
  const current = parseCaptionSettings(after)
  for (const [detail, label] of Object.entries(CAPTION_DETAIL_KEYS)) {
    if (previous[detail] !== current[detail]) {
      changes.push({ key: 'defaultCaptionSettings', detail: label, value: current[detail] })
    }
  }
}

function describeCustomThemes(before, after, changes) {
  const previous = byId(before, theme => theme?.id)
  const current = byId(after, theme => theme?.id)
  const add = (action, name) => {
    if (name) changes.push({ key: 'customThemes', action, item: name })
    else addSummary(changes, 'key', 'customThemes')
  }
  describeItemNameChanges(previous, current, theme => activityText(theme.name), add, (item, value) => {
    changes.push({ key: 'customThemes', action: 'renamed', item, value })
  }, (old, theme, newName) => {
    if (!areJsonValuesEqual({ ...old, name: null }, { ...theme, name: null })) {
      add('updated', newName)
    }
  })
}

function describeKeyboardShortcuts(before, after, changes) {
  const previous = getConfiguredKeyboardShortcuts(before)
  const current = getConfiguredKeyboardShortcuts(after)
  for (const [group, sections] of Object.entries(current)) {
    for (const [section, shortcuts] of Object.entries(sections)) {
      for (const [detail, value] of Object.entries(shortcuts)) {
        if (keyboardShortcutsEqual(value, previous[group][section][detail])) continue
        // Never put an entire shortcut configuration in the activity log.
        changes.push({ key: 'keyboardShortcuts', detail, value: value === '' ? '' : activityText(value) })
      }
    }
  }
}

function subscriptionPreferences(value) {
  return Object.fromEntries(Object.entries(value ?? {}).flatMap(([id, entry]) => {
    const settings = normalizeSubscriptionChannelSettings(entry.value)
    return areJsonValuesEqual(settings, normalizeSubscriptionChannelSettings()) ? [] : [[id, settings]]
  }))
}

// `playlists` are server playlist headers, whose IDs key the playlist preferences.
export function createSyncActivity(collection, before, after, deviceId, deviceName, subscriptions = [], playlists = []) {
  if (['history', 'seenVideos', 'seenPosts', 'seenRssItems', 'sessions', 'sessionsV2'].includes(collection)) return null
  const changes = []
  const channelNames = new Map(subscriptions.map(channel => [channel.id, activityText(channel.name)]))
  if (collection === 'settings') {
    const previous = new Map((before ?? []).map(entry => [entry.key, entry.value]))
    for (const entry of after ?? []) {
      // The first upload establishes a baseline, rather than hundreds of actions.
      // A separate profile's channels stay out of shared activity.
      if (NOISY_ACTIVITY_SETTINGS.has(entry.key) || isScopedSubscriptionSettingsSyncKey(entry.key) || !previous.has(entry.key) ||
          JSON.stringify(previous.get(entry.key)) === JSON.stringify(entry.value)) continue
      if (entry.key === 'subscriptionChannelSettings' && areJsonValuesEqual(
        subscriptionPreferences(previous.get(entry.key)), subscriptionPreferences(entry.value)
      )) continue
      if (entry.key === 'subscriptionChannelSettings') {
        describeSubscriptionSettings(previous.get(entry.key), entry.value, changes, channelNames)
        continue
      }
      if (PLAYLIST_PREFERENCES_SYNC_KEYS.includes(entry.key)) {
        describePlaylistPreferences(entry.key, previous.get(entry.key), entry.value, changes,
          new Map(playlists.map(playlist => [playlist?.id, activityText(playlist?.title)])))
        continue
      }
      if (entry.key === 'defaultCaptionSettings') {
        describeCaptionSettings(previous.get(entry.key), entry.value, changes)
        continue
      }
      if (entry.key === 'keyboardShortcuts') {
        describeKeyboardShortcuts(previous.get(entry.key), entry.value, changes)
        continue
      }
      if (entry.key === 'customThemes') {
        describeCustomThemes(previous.get(entry.key), entry.value, changes)
        continue
      }
      const value = entry.value
      // Large JSON-backed settings get an update entry rather than filling the
      // activity feed with configuration data or exceeding its payload limit.
      const summaryOnly = typeof value === 'object' ||
        (typeof value === 'string' && new TextEncoder().encode(value).length > 128)
      changes.push({ key: entry.key, value: summaryOnly ? null : value })
    }
  } else if (['subscriptions', 'playlists', 'profiles', 'playlistBookmarks'].includes(collection) &&
      JSON.stringify(before) !== JSON.stringify(after)) {
    describeCollectionChanges(collection, before, after, changes, channelNames)
  }
  if (changes.length > MAX_ACTIVITY_CHANGES) {
    changes.splice(MAX_ACTIVITY_CHANGES - 1, Infinity, { collection: collection === 'settings' ? 'settings' : collection })
  }
  return changes.length ? { version: 1, type: 'activity', deviceId, deviceName, changes } : null
}

export function validateDeviceRequest(value, recipient, now = Date.now()) {
  return value?.version === 1 && value.type === 'openVideo' && value.recipient === recipient &&
    isVideoId(value.videoId) &&
    typeof value.title === 'string' && value.title.length <= 500 &&
    Number.isSafeInteger(value.expiresAt) && value.expiresAt > now &&
    // Allow ordinary device clock skew; the server also enforces its own 24-hour TTL.
    value.expiresAt <= now + (24 * 60 + 5) * 60 * 1000 &&
    Number.isFinite(value.position) && value.position >= 0 && value.position <= 7 * 24 * 60 * 60
}

// A held Web Lock shares connection health across renderer tabs and disappears
// automatically if its owner closes. Without Web Locks there is one local owner.
export class SyncLiveConnectionState {
  constructor(locks) {
    this.locks = locks
    this.connected = false
    this.controller = null
  }

  setConnected(connected) {
    if (this.connected === connected) return
    this.connected = connected
    this.controller?.abort()
    this.controller = null
    if (!connected || !this.locks) return
    const controller = new AbortController()
    this.controller = controller
    this.locks.request('opentubex-sync-server-live-connected', { signal: controller.signal }, () => {
      return /** @type {Promise<void>} */ (new Promise(resolve => {
        if (controller.signal.aborted) resolve()
        else controller.signal.addEventListener('abort', () => resolve(), { once: true })
      }))
    }).catch(() => {})
  }

  async isConnected() {
    if (!this.locks) return this.connected
    try {
      const { held } = await this.locks.query()
      return held.some(lock => lock.name === 'opentubex-sync-server-live-connected')
    } catch {
      // If health cannot be shared, keep the periodic fallback running.
      return false
    }
  }
}

// Long polling uses the same authenticated, cancellable HTTP transport on
// desktop and Android. The durable server cursor handles missed notifications.
/**
 * @param {any} client
 * @param {() => Promise<unknown>} onChange
 * @param {(error: unknown) => Promise<boolean | void> | boolean | void} onError
 * @param {object} [options]
 * @param {() => Promise<boolean>} [options.prepare]
 * @param {() => Promise<boolean>} [options.waitForPendingSync]
 * @param {(connected: boolean) => void} [options.onConnectionChange]
 * @param {(ms: number) => Promise<unknown>} [options.sleep]
 */
export async function watchSyncChanges(client, onChange, onError, {
  prepare = async () => true,
  waitForPendingSync = async () => false,
  onConnectionChange = () => {},
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  let prepared = false
  let cursor = ''
  let retryMs = 1000
  try {
    while (!client.cancelled) {
      try {
        if (!prepared) {
          if (!await prepare() || client.cancelled) return
          prepared = true
        }
        let response = await client.waitForSyncChanges(cursor)
        if (client.cancelled) return
        if (typeof response?.cursor !== 'string' || !response.cursor) throw new Error('Invalid sync change cursor')
        if (response.cursor !== cursor) {
          if (await waitForPendingSync()) {
            // The first upload can wake a poll before the remaining collections
            // are saved. Read the latest cursor before checking their revisions.
            // Use the old cursor so an already observed change returns promptly.
            response = await client.waitForSyncChanges(cursor)
            if (client.cancelled) return
            if (typeof response?.cursor !== 'string' || !response.cursor) throw new Error('Invalid sync change cursor')
          }
          await onChange()
          // Advance only after successful processing; failures retry the same change.
          cursor = response.cursor
        }
        onConnectionChange(true)
        retryMs = 1000
      } catch (error) {
        onConnectionChange(false)
        if (client.cancelled) return
        if (await onError(error) === false) return
        await sleep(retryMs)
        retryMs = Math.min(retryMs * 2, 30000)
      }
    }
  } finally {
    onConnectionChange(false)
  }
}
