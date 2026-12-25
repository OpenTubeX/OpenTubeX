// @ts-check
import * as privacy from './sync-server-privacy-crypto.js'
import { runBackgroundJob } from './background-jobs.js'
import { applyRemoteHistoryChanges } from './sync-history-merge.js'
import { SYNC_DELETION_MARKS_COLLECTION } from './sync-deletions.js'
import { SYNC_DATA_NEWER_VERSION_MESSAGE } from './sync-server-errors.js'
import { isRecord } from '../../sharedUtils.js'

export const PRIVACY_KEY_FORMAT = privacy.PRIVACY_KEY_FORMAT
export const SYNC_EVENT_CONTEXT = privacy.SYNC_EVENT_CONTEXT
export const SYNC_LEGACY_DOCUMENT_CONTEXT = privacy.SYNC_LEGACY_DOCUMENT_CONTEXT
export const syncCollectionContext = privacy.syncCollectionContext
export const getPrivacySalt = privacy.getPrivacySalt
export const preparePrivacyKey = privacy.preparePrivacyKey
export const verifyPrivacyKey = privacy.verifyPrivacyKey

/**
 * @param {string | null | undefined} payload
 * @param {string} exportedKey
 * @param {string} context What the payload must hold, from {@link syncCollectionContext} or the other contexts
 */
export function decryptSyncDocument(payload, exportedKey, context) {
  return runBackgroundJob('decryptSyncDocument', { payload, exportedKey, context })
}

export function decryptLegacySyncDocument(payload, exportedKey) {
  return runBackgroundJob('decryptLegacySyncDocument', { payload, exportedKey })
}

/**
 * Checks that a key received by pairing opens the account's data.
 * @param {import('./sync-server.js').SyncServerClient} client
 * @param {string} exportedKey
 * @param {string} unavailableMessage the error for an account without data to check
 */
export async function verifyPairedPrivacyKey(client, exportedKey, unavailableMessage) {
  const manifest = await client.getEncryptedSyncManifest()
  const firstCollection = manifest.collections[0]?.collection
  if (firstCollection) {
    // `since` keeps newer servers from refusing a collection with appended changes.
    const collection = await client.getEncryptedSyncCollection(firstCollection, 0)
    if (!collection.payload) throw new Error(unavailableMessage)
    await decryptSyncDocument(collection.payload, exportedKey, syncCollectionContext(firstCollection))
    return
  }
  if (manifest.legacy_encrypted_data) {
    const legacy = await client.getLegacyEncryptedSync()
    if (legacy.payload) {
      await decryptLegacySyncDocument(legacy.payload, exportedKey)
      return
    }
  }
  throw new Error(unavailableMessage)
}

/**
 * @param {unknown} data
 * @param {string} exportedKey
 * @param {string} salt
 * @param {string} context What the payload holds, from {@link syncCollectionContext} or the other contexts
 * @param {{ paddingBytes?: number }} [options]
 */
export function encryptSyncDocument(data, exportedKey, salt, context, options) {
  return runBackgroundJob('encryptSyncDocument', { data, exportedKey, salt, context, options })
}

// A change usually holds a few entries. Collection-sized padding would make
// each one as large as a small collection.
const SYNC_CHANGE_PADDING_BYTES = 4 * 1024

// An activity record or device request holds a few short strings. The server
// keeps a month of activity, so collection-sized padding made each one 87 KB.
const SYNC_EVENT_PADDING_BYTES = 1024

/**
 * @param {unknown} event Activity or a device request
 * @param {string} exportedKey
 * @param {string} salt
 */
export function encryptSyncEvent(event, exportedKey, salt) {
  return encryptSyncDocument(event, exportedKey, salt, privacy.SYNC_EVENT_CONTEXT, {
    paddingBytes: SYNC_EVENT_PADDING_BYTES,
  })
}

/** Collections whose sync uploads may append a change instead of the full value. */
export const SYNC_CHANGE_COLLECTIONS = new Set(['history'])

/**
 * @param {{ upserts: unknown[], deletions: string[] }} change
 * @param {string} exportedKey
 * @param {string} salt
 * @param {string} collection The collection's name on the server
 */
export function encryptSyncChange(change, exportedKey, salt, collection) {
  return encryptSyncDocument(change, exportedKey, salt, privacy.syncChangeContext(collection), {
    paddingBytes: SYNC_CHANGE_PADDING_BYTES,
  })
}

function assertKnownSyncChange(collection, change) {
  if (!SYNC_CHANGE_COLLECTIONS.has(collection) || !change || typeof change !== 'object' ||
      !Array.isArray(change.upserts) || !Array.isArray(change.deletions)) {
    throw new Error(SYNC_DATA_NEWER_VERSION_MESSAGE)
  }
}

// Older versions saved tabs as a list, and a sync may upload no tabs yet.
const isSessions = value => value === null || Array.isArray(value) || isRecord(value)

/** The form of each collection's value, which the merges rely on. */
const SYNC_COLLECTION_SHAPES = {
  subscriptions: Array.isArray,
  playlists: Array.isArray,
  playlistBookmarks: Array.isArray,
  history: Array.isArray,
  watchStats: Array.isArray,
  liveReminders: Array.isArray,
  notificationDismissals: isRecord,
  searchHistory: isRecord,
  commentPins: isRecord,
  seenVideos: Array.isArray,
  seenPosts: Array.isArray,
  seenRssItems: Array.isArray,
  playbackSpeeds: Array.isArray,
  profiles: Array.isArray,
  separateProfiles: Array.isArray,
  settings: Array.isArray,
  sessions: isSessions,
  sessionsV2: isSessions,
  [SYNC_DELETION_MARKS_COLLECTION]: Array.isArray,
}

function assertSyncCollectionShape(collection, data) {
  if (!Object.hasOwn(SYNC_COLLECTION_SHAPES, collection)) throw new Error(`Unknown sync collection ${collection}`)
  if (!SYNC_COLLECTION_SHAPES[collection](data)) throw new Error('Invalid encrypted sync data')
}

/**
 * Decrypts a collection response and applies its appended changes.
 * @param {string} collection
 * @param {{ revision: number, payload?: string | null, base_revision?: number, changes?: { revision: number, payload: string }[] }} response
 * @param {{ revision: number, data: any } | null} base The value the request's `since` revision refers to
 * @param {string} exportedKey
 * @param {string} [name] The collection's name on the server, which a separate profile's collections add their scope to
 * @returns {Promise<{ revision: number, data: any }>} `data` is undefined for a collection that was never uploaded
 */
export async function readSyncCollection(collection, response, base, exportedKey, name = collection) {
  let data
  let revision
  if (response.payload) {
    data = await decryptSyncDocument(response.payload, exportedKey, syncCollectionContext(name))
    assertSyncCollectionShape(collection, data)
    revision = response.base_revision ?? response.revision
  } else if (response.revision > 0) {
    // The server omits the payload when the changes extend `since`.
    if (!base) throw new Error('Invalid encrypted sync response')
    data = base.data
    revision = base.revision
  } else {
    return { revision: 0, data: undefined }
  }
  const changes = response.changes ?? []
  changes.forEach((change, index) => {
    if (change.revision !== revision + index + 1) throw new Error('Invalid encrypted sync response')
  })
  if (revision + changes.length !== response.revision) throw new Error('Invalid encrypted sync response')
  if (changes.length === 0) return { revision, data }

  // Applying each change would rebuild the whole history once per change.
  // Fold them into one change instead, in which the last change of an entry wins.
  const upserts = new Map()
  const deletions = new Set()
  for (const { payload } of changes) {
    const change = await decryptSyncDocument(payload, exportedKey, privacy.syncChangeContext(name))
    assertKnownSyncChange(collection, change)
    for (const id of change.deletions) {
      upserts.delete(id)
      deletions.add(id)
    }
    for (const entry of change.upserts) {
      // Re-inserting moves the entry to the end, like applying the change would.
      upserts.delete(entry.video.id)
      upserts.set(entry.video.id, entry)
    }
  }
  data = applyRemoteHistoryChanges({ history: data ?? [], upserts: [...upserts.values()], deletions: [...deletions] })
  return { revision: response.revision, data }
}

export function createEmptySyncDocument() {
  return {
    subscriptions: [],
    playlists: [],
    history: [],
    watchStats: [],
    liveReminders: [],
    notificationDismissals: { readThrough: 0, clearedThrough: 0, dismissals: [] },
    searchHistory: { entries: [], removals: [], clearedAt: 0 },
    commentPins: {},
    seenVideos: [],
    seenPosts: [],
    seenRssItems: [],
    playbackSpeeds: [],
    subscriptionGroups: [],
    playlistBookmarks: [],
    profiles: [],
    separateProfiles: [],
    settings: [],
    sessions: [],
    sessionsV2: null,
  }
}

export function migrateLegacyPlaybackSpeedsToSettings(document, localValue, updatedAt = Date.now()) {
  if (document.settings.some(entry => entry.key === 'channelPlaybackSpeeds')) return false

  const legacy = Object.fromEntries(document.playbackSpeeds
    .filter(entry => entry.channel_id && Number.isFinite(entry.playback_speed) &&
      entry.playback_speed > 0.07)
    .map(entry => [entry.channel_id, entry.playback_speed]))
  if (Object.keys(legacy).length === 0) return false

  let local = {}
  try {
    const parsed = JSON.parse(localValue)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) local = parsed
  } catch {}

  document.settings.push({
    key: 'channelPlaybackSpeeds',
    value: JSON.stringify({ ...legacy, ...local }),
    updatedAt,
  })
  return true
}

export async function loadLegacySyncDocument(client) {
  const [subscriptions, playlistHeaders, history, playbackSpeeds, subscriptionGroups, playlistBookmarks] =
    await Promise.all([
      client.getSubscriptions(),
      client.getPlaylists(),
      client.getWatchHistory(),
      client.getChannelPlaybackSpeeds(),
      client.getSubscriptionGroups(),
      client.getPlaylistBookmarks(),
    ])
  const playlists = await Promise.all(
    playlistHeaders.map(playlist => client.getPlaylist(playlist.id))
  )

  return {
    subscriptions,
    playlists,
    history: history ?? [],
    playbackSpeeds: playbackSpeeds ?? [],
    profiles: subscriptionGroups,
    playlistBookmarks,
    settings: [],
  }
}

/**
 * Applies a sync's merges to a document of decrypted collections. The
 * collections may be shared with the collection cache, so edits replace the
 * changed arrays and entries instead of modifying them. Collections absent from
 * `touched` still hold their downloaded value.
 */
export class EncryptedSyncAdapter {
  /** @type {Set<string>} */
  touched = new Set()
  /** @type {Map<string, any>} */
  #historyUpserts = new Map()
  /** @type {Set<string>} */
  #historyDeletions = new Set()

  constructor(document) {
    this.document = document
    this.document.subscriptions ??= []
    this.document.playlists ??= []
    this.document.history ??= []
    this.document.watchStats ??= []
    this.document.liveReminders ??= []
    this.document.notificationDismissals ??= { readThrough: 0, clearedThrough: 0, dismissals: [] }
    this.document.searchHistory ??= { entries: [], removals: [], clearedAt: 0 }
    this.document.commentPins ??= {}
    this.document.seenVideos ??= []
    this.document.seenPosts ??= []
    this.document.seenRssItems ??= []
    this.document.playbackSpeeds ??= []
    this.document.profiles ??= []
    this.document.separateProfiles ??= []
    this.document.settings ??= []
    this.document.sessions ??= []
    this.document.sessionsV2 ??= null
    this.document.playlistBookmarks ??= []
  }

  #set(collection, value) {
    this.touched.add(collection)
    this.document[collection] = value
  }

  #updateEntry(collection, matches, update) {
    this.#set(collection, this.document[collection].map(entry => matches(entry) ? update(entry) : entry))
  }

  async getSubscriptions() { return structuredClone(this.document.subscriptions) }
  async supportsBulkSync() { return true }
  async supportsPlaylistThumbnails() { return true }
  async supportsPlaylistSortOrder() { return true }
  async subscribe(channel) { await this.subscribeBulk([channel]) }
  async subscribeBulk(channels) {
    this.#set('subscriptions', this.document.subscriptions.concat(structuredClone(channels)))
  }

  async unsubscribe(id) {
    this.#set('subscriptions', this.document.subscriptions.filter(channel => channel.id !== id))
  }

  async getPlaylists() {
    return structuredClone(this.document.playlists.map(entry => entry.playlist))
  }

  /** The playlist merge only reads this value, so it is not copied. */
  async getPlaylist(id) {
    return this.document.playlists.find(entry => entry.playlist.id === id)
  }

  async getPlaylistBookmarks() {
    return structuredClone(this.document.playlistBookmarks)
  }

  async createPlaylistBookmark(bookmark) {
    this.#set('playlistBookmarks', this.document.playlistBookmarks.concat(structuredClone(bookmark)))
  }

  async deletePlaylistBookmark(id) {
    this.#set('playlistBookmarks', this.document.playlistBookmarks
      .filter(entry => entry.playlist.id !== id))
  }

  async createPlaylist(playlist) {
    this.#set('playlists', this.document.playlists.concat({ playlist: structuredClone(playlist), videos: [] }))
    return structuredClone(playlist)
  }

  async updatePlaylist(id, playlist) {
    this.#updateEntry('playlists', entry => entry.playlist.id === id, entry => ({
      ...entry, playlist: { ...entry.playlist, ...structuredClone(playlist), id },
    }))
  }

  async deletePlaylist(id) {
    this.#set('playlists', this.document.playlists.filter(entry => entry.playlist.id !== id))
  }

  async addPlaylistVideos(id, videos) {
    this.#updateEntry('playlists', entry => entry.playlist.id === id, entry => {
      const current = entry.videos.slice()
      const indices = new Map(current.map((video, index) => [video.id, index]))
      for (const video of structuredClone(videos)) {
        const index = indices.get(video.id)
        if (index == null) {
          indices.set(video.id, current.length)
          current.push(video)
        } else {
          current[index] = video
        }
      }
      return { ...entry, videos: current }
    })
  }

  async removePlaylistVideo(playlistId, videoId) {
    await this.removePlaylistVideos(playlistId, [videoId])
  }

  async removePlaylistVideos(playlistId, videoIds) {
    const removed = new Set(videoIds)
    this.#updateEntry('playlists', entry => entry.playlist.id === playlistId, entry => ({
      ...entry, videos: entry.videos.filter(video => !removed.has(video.id)),
    }))
  }

  async supportsPlaylistVideoOrder() { return true }

  /** Playlist videos keep the time they were added at in `time_added`. */
  async supportsPlaylistVideoTimesAdded() { return true }

  /**
   * Puts the playlist's videos in the given order and marks it as one a device
   * chose. Before, the order only reflected when each device added its videos.
   * Older versions keep the mark and the order when they add or remove videos,
   * and append the videos they add, so the mark lists the ordered videos.
   * @param {string} id
   * @param {string[]} videoIds
   */
  async reorderPlaylistVideos(id, videoIds) {
    const positions = new Map(videoIds.map((videoId, index) => [videoId, index]))
    this.#updateEntry('playlists', entry => entry.playlist.id === id, entry => {
      const videos = entry.videos.toSorted((first, second) => {
        return (positions.get(first.id) ?? videoIds.length) - (positions.get(second.id) ?? videoIds.length)
      })
      return { ...entry, videos, ordered: videos.map(video => video.id).filter(videoId => positions.has(videoId)) }
    })
  }

  /** The merge only reads this value, so it is not copied. */
  async getWatchHistory() { return this.document.history }
  async getWatchStats() { return structuredClone(this.document.watchStats) }
  async putWatchStats(value) { this.#set('watchStats', structuredClone(value)) }
  async getLiveReminders() { return structuredClone(this.document.liveReminders) }
  async putLiveReminders(value) { this.#set('liveReminders', structuredClone(value)) }
  async getNotificationDismissals() { return structuredClone(this.document.notificationDismissals) }
  async putNotificationDismissals(value) { this.#set('notificationDismissals', structuredClone(value)) }
  async getSearchHistory() { return structuredClone(this.document.searchHistory) }
  async putSearchHistory(value) { this.#set('searchHistory', structuredClone(value)) }
  async getCommentPins() { return structuredClone(this.document.commentPins) }
  async putCommentPins(value) { this.#set('commentPins', structuredClone(value)) }

  async getSeenVideos() { return structuredClone(this.document.seenVideos) }

  async putSeenVideos(entries) { this.#set('seenVideos', structuredClone(entries)) }

  async getSeenPosts() { return structuredClone(this.document.seenPosts) }

  async putSeenPosts(entries) { this.#set('seenPosts', structuredClone(entries)) }

  async getSeenRssItems() { return structuredClone(this.document.seenRssItems) }

  async putSeenRssItems(entries) { this.#set('seenRssItems', structuredClone(entries)) }

  async getSessions() {
    return structuredClone(this.document.sessionsV2 ?? this.document.sessions)
  }

  async putSessions(sessions) {
    this.#set('sessionsV2', structuredClone(sessions))
  }

  async putWatchHistory(entry) { await this.applyWatchHistoryChanges([structuredClone(entry)], []) }

  async putWatchHistoryBulk(entries) { await this.applyWatchHistoryChanges(structuredClone(entries), []) }

  async applyWatchHistoryChanges(upserts, deletions) {
    // A single pass over the entries costs less than sending them to a worker.
    this.#set('history', applyRemoteHistoryChanges({ history: this.document.history, upserts, deletions }))
    for (const id of deletions) {
      this.#historyUpserts.delete(id)
      this.#historyDeletions.add(id)
    }
    for (const entry of upserts) {
      // Applying the combined change moves upserts to the end in this order.
      this.#historyUpserts.delete(entry.video.id)
      this.#historyUpserts.set(entry.video.id, entry)
    }
  }

  /**
   * The edits since the document was loaded, as one change that turns the
   * loaded collection into the current one.
   * @param {string} collection
   */
  getChange(collection) {
    if (collection !== 'history' || !this.touched.has('history')) return null
    return { upserts: [...this.#historyUpserts.values()], deletions: [...this.#historyDeletions] }
  }

  async deleteWatchHistory(id) { await this.applyWatchHistoryChanges([], [id]) }

  async getChannelPlaybackSpeeds() { return structuredClone(this.document.playbackSpeeds) }

  async getSubscriptionGroups() { return structuredClone(this.document.profiles) }

  async createSubscriptionGroup(group) {
    const created = { ...structuredClone(group), id: group.id }
    this.#set('profiles', this.document.profiles.concat({ group: created, channels: [] }))
    return structuredClone(created)
  }

  async updateSubscriptionGroup(id, group) {
    this.#updateEntry('profiles', entry => entry.group.id === id, entry => ({
      ...entry, group: { ...entry.group, ...structuredClone(group), id },
    }))
  }

  async deleteSubscriptionGroup(id) {
    this.#set('profiles', this.document.profiles.filter(entry => entry.group.id !== id))
  }

  async addSubscriptionGroupChannel(groupId, channelId) {
    const channel = this.document.subscriptions.find(channel => channel.id === channelId) ?? {
      id: channelId,
    }
    this.#updateEntry('profiles', entry => entry.group.id === groupId, entry => (
      entry.channels.some(item => item.id === channelId)
        ? entry
        : { ...entry, channels: entry.channels.concat(structuredClone(channel)) }
    ))
  }

  async removeSubscriptionGroupChannel(groupId, channelId) {
    this.#updateEntry('profiles', entry => entry.group.id === groupId, entry => ({
      ...entry, channels: entry.channels.filter(channel => channel.id !== channelId),
    }))
  }

  async getSeparateProfiles() {
    // Merging another form would replace it on the server, and every profile in it.
    if (!Array.isArray(this.document.separateProfiles)) throw new Error('Invalid separate profiles')
    return structuredClone(this.document.separateProfiles)
  }

  async putSeparateProfiles(value) { this.#set('separateProfiles', structuredClone(value)) }

  async getSettings() { return structuredClone(this.document.settings) }
  async putSettings(settings) { this.#set('settings', structuredClone(settings)) }
}
