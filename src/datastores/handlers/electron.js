import { isProxy, toRaw } from 'vue'
import { DBActions } from '../../constants'
import { newestUniqueHistoryRecords } from '../../history'
import { runBackgroundJob } from '../../renderer/helpers/background-jobs.js'
import { getDataScope, withDataScope } from './dataScope.js'
import * as datastoreApi from '../opentubex/api.js'
import { installDatastoreProxy, parseStoredDocument, throwDatastoreError } from '../opentubex/protocol.js'

/** Returned by {@link plainCopy} for values that only JSON turns into plain data */
const NOT_PLAIN = Symbol('not plain')

/**
 * `data` without reactivity proxies, sharing every plain part with it, or
 * {@link NOT_PLAIN} when it holds anything that JSON would change, such as
 * dates, functions, `undefined` in arrays or numbers that are not finite.
 * Keys whose value is `undefined` are left out, as JSON does.
 * @param {unknown} data
 * @returns {unknown}
 */
function plainCopy(data) {
  if (typeof data === 'number') return Number.isFinite(data) ? data : NOT_PLAIN
  if (data === null || typeof data !== 'object') {
    return typeof data === 'function' || typeof data === 'bigint' || typeof data === 'symbol' ? NOT_PLAIN : data
  }
  // Unit tests run this module without Vue
  const raw = typeof isProxy === 'function' && isProxy(data) ? toRaw(data) : data
  if (Array.isArray(raw)) {
    let copied = null
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i]
      if (item === undefined) return NOT_PLAIN
      const plain = plainCopy(item)
      if (plain === NOT_PLAIN) return NOT_PLAIN
      if (plain !== item) {
        copied ??= raw.slice()
        copied[i] = plain
      }
    }
    return copied ?? raw
  }
  const prototype = Object.getPrototypeOf(raw)
  if (prototype !== Object.prototype && prototype !== null) return NOT_PLAIN
  if (typeof raw.toJSON === 'function') return NOT_PLAIN
  let copied = null
  for (const key of Object.keys(raw)) {
    const value = raw[key]
    if (value === undefined) {
      // JSON leaves the key out
      copied ??= { ...raw }
      delete copied[key]
      continue
    }
    const plain = plainCopy(value)
    if (plain === NOT_PLAIN) return NOT_PLAIN
    if (plain !== value) {
      copied ??= { ...raw }
      copied[key] = plain
    }
  }
  return copied ?? raw
}

/**
 * Payloads can contain Vue reactivity proxies (e.g. objects taken from Vuex
 * state), which Electron IPC cannot structured-clone ("An object could not be
 * cloned"). Datastore payloads are plain JSON documents, so strip reactivity
 * once here at the process boundary instead of in every caller. The context
 * bridge copies the data when it is sent right away, so plain data skips the
 * JSON round trip, which copies large payloads twice. Data sent later is
 * copied, as callers can change it in the meantime.
 * @template T
 * @param {T} data
 * @param {boolean} [copy]
 * @returns {T}
 */
function toPlain(data, copy = false) {
  if (data === undefined) return undefined
  const plain = plainCopy(data)
  if (plain === NOT_PLAIN) return JSON.parse(JSON.stringify(data))
  return /** @type {T} */ (copy ? structuredClone(plain) : plain)
}

/**
 * Serializes each argument in the worker on its own, which transfers large
 * documents and lists in chunks.
 * @param {unknown[]} args
 * @returns {Promise<string>}
 */
async function stringifyArgs(args) {
  const parts = await Promise.all(args.map(value => runBackgroundJob('stringify', { value })))
  return `[${parts.map(part => part ?? 'null').join(',')}]`
}

/**
 * Creates the function that sends a datastore's requests to the main process.
 * Every request's data crosses IPC as plain JSON data, see {@link toPlain}:
 * as structured clones, or as JSON text that a worker serializes for large
 * payloads. Errors are rebuilt, see `throwDatastoreError`.
 *
 * Ordered datastores send requests in call order, even while an earlier large
 * payload is still being serialized in a worker, so it cannot overwrite a
 * later write. Each request keeps the data scope that was active when it was
 * made.
 * @param {(action: number | string, data: unknown, options: { scope: string | null, replacesState: boolean, serialized: boolean }) => Promise<unknown>} invoke
 * @param {{ ordered?: boolean, scoped?: boolean }} [options]
 */
function createSender(invoke, { ordered = false, scoped = false } = {}) {
  let previous = Promise.resolve()
  let pendingOrdered = 0
  /**
   * @param {number | string} action
   * @param {unknown} [data]
   * @param {import('../opentubex/protocol.js').SendOptions} [options]
   */
  const sender = (action, data, { inWorker = false, beforeSend, replacesState = false, scoped: scopedRequest = scoped, raw = false, args = false } = {}) => {
    const scope = scopedRequest ? getDataScope() : null
    const send = value => {
      beforeSend?.()
      return invoke(action, value, { scope, replacesState, serialized: inWorker })
    }
    if (!inWorker && (!ordered || pendingOrdered === 0)) {
      // Sent right away, so the context bridge copies the data without an extra structuredClone.
      try {
        return Promise.resolve(send(raw ? data : toPlain(data))).catch(throwDatastoreError)
      } catch (error) {
        return Promise.reject(error)
      }
    }
    // Sent after earlier requests, so it takes a copy.
    const payload = !inWorker ? (raw ? data : toPlain(data, true)) : args ? stringifyArgs(data) : runBackgroundJob('stringify', { value: data })
    if (ordered) pendingOrdered++
    const sent = Promise.all([ordered ? previous : null, payload]).then(([, value]) => ({ response: send(value) }))
    if (ordered) {
      previous = sent.then(() => { pendingOrdered-- }, () => { pendingOrdered-- })
    }
    return sent.then(({ response }) => response).catch(throwDatastoreError)
  }
  /** Resolves once every request made so far has been sent. */
  sender.sent = () => previous
  return sender
}

const dbSettings = createSender((...args) => window.ftElectron.dbSettings(...args))
const dbHistory = createSender((...args) => window.ftElectron.dbHistory(...args), { ordered: true, scoped: true })
const dbWatchStats = createSender((...args) => window.ftElectron.dbWatchStats(...args), { scoped: true })
const dbRecommendations = createSender((...args) => window.ftElectron.dbRecommendations(...args), { scoped: true })

export const recommendations = {
  find: () => dbRecommendations(DBActions.GENERAL.FIND),
  record: event => dbRecommendations(DBActions.GENERAL.UPSERT, event),
  remove: ids => dbRecommendations(DBActions.GENERAL.DELETE_MULTIPLE, ids),
  reset: () => dbRecommendations(DBActions.GENERAL.DELETE_ALL),
}
const dbProfiles = createSender((...args) => window.ftElectron.dbProfiles(...args))
const dbPlaylists = createSender((...args) => window.ftElectron.dbPlaylists(...args), { ordered: true, scoped: true })
const dbSearchHistory = createSender((...args) => window.ftElectron.dbSearchHistory(...args), { scoped: true })
const dbSubscriptionCache = createSender((...args) => window.ftElectron.dbSubscriptionCache(...args))

class Settings {
  static find() {
    return dbSettings(DBActions.GENERAL.FIND)
  }

  static upsert(_id, value) {
    return dbSettings(DBActions.GENERAL.UPSERT, { _id, value })
  }
}
installDatastoreProxy(Settings, datastoreApi.settings, dbSettings)

class History {
  static sent() {
    return dbHistory.sent()
  }

  /** @param {boolean} [replacesState] whether the records replace the ones the app shows */
  static async find(replacesState = false) {
    // The main process sends each record's stored JSON text. Strings cross IPC
    // and the context bridge far faster than the records' object graph.
    const scope = getDataScope()
    const stored = await dbHistory(DBActions.GENERAL.FIND, undefined, { replacesState })
    const { records, duplicateIds } = newestUniqueHistoryRecords(stored.map(record => JSON.parse(record)))
    // The main process selects and removes duplicates in one queued step. Its
    // records replace these, which a write in between could have outdated.
    if (duplicateIds.length > 0) return withDataScope(scope, () => History.removeDuplicates())
    return records
  }

  static upsert(record) {
    return dbHistory(DBActions.GENERAL.UPSERT, record)
  }

  static overwrite(records) {
    // Imports replace the whole history, which would block this window for
    // seconds while crossing the context bridge.
    return dbHistory(DBActions.GENERAL.OVERWRITE, records, { inWorker: true })
  }

  static updateWatchProgress(videoId, watchProgress) {
    return dbHistory(
      DBActions.HISTORY.UPDATE_WATCH_PROGRESS,
      { videoId, watchProgress }
    )
  }

  static updateLastViewedPlaylist(videoId, lastViewedPlaylistId, lastViewedPlaylistType, lastViewedPlaylistItemId) {
    return dbHistory(
      DBActions.HISTORY.UPDATE_PLAYLIST,
      { videoId, lastViewedPlaylistId, lastViewedPlaylistType, lastViewedPlaylistItemId }
    )
  }

  static unsetLastViewedPlaylistForVideos(videoIds, lastViewedPlaylistId) {
    return dbHistory(DBActions.HISTORY.UNSET_PLAYLIST_FOR_VIDEOS, { videoIds, lastViewedPlaylistId })
  }

  static unsetLastViewedPlaylists(lastViewedPlaylistIds) {
    return dbHistory(DBActions.HISTORY.UNSET_PLAYLISTS, lastViewedPlaylistIds)
  }

  static delete(videoId) {
    return dbHistory(DBActions.GENERAL.DELETE, videoId)
  }

  static deleteAll() {
    return dbHistory(DBActions.GENERAL.DELETE_ALL)
  }
}
installDatastoreProxy(History, datastoreApi.history, dbHistory)

const watchStats = installDatastoreProxy({}, datastoreApi.watchStats, dbWatchStats)

class Profiles {
  static create(profile) {
    return dbProfiles(DBActions.GENERAL.CREATE, profile)
  }

  static find() {
    return dbProfiles(DBActions.GENERAL.FIND)
  }

  static upsert(profile) {
    return dbProfiles(DBActions.GENERAL.UPSERT, profile)
  }

  static addChannelToProfiles(channel, profileIds) {
    return dbProfiles(DBActions.PROFILES.ADD_CHANNEL, { channel, profileIds })
  }

  static removeChannelFromProfiles(channelIds, profileIds) {
    return dbProfiles(DBActions.PROFILES.REMOVE_CHANNEL, { channelIds, profileIds })
  }

  static delete(id) {
    return dbProfiles(DBActions.GENERAL.DELETE, id)
  }
}
installDatastoreProxy(Profiles, datastoreApi.profiles, dbProfiles)

class Playlists {
  static create(playlists) {
    return dbPlaylists(DBActions.GENERAL.CREATE, playlists)
  }

  /** @param {boolean} [replacesState] whether the playlists replace the ones the app shows */
  static async find(replacesState = false) {
    // The main process sends each playlist as JSON text, see History.find.
    return (await dbPlaylists(DBActions.GENERAL.FIND, undefined, { replacesState })).map(playlist => JSON.parse(playlist))
  }

  static sent() {
    return dbPlaylists.sent()
  }

  static upsert(playlist) {
    return dbPlaylists(DBActions.GENERAL.UPSERT, playlist, {
      inWorker: playlist.videos?.length > datastoreApi.LARGE_PLAYLIST_VIDEO_COUNT
    })
  }

  static upsertVideoByPlaylistId(_id, lastUpdatedAt, videoData) {
    return dbPlaylists(
      DBActions.PLAYLISTS.UPSERT_VIDEO,
      { _id, lastUpdatedAt, videoData }
    )
  }

  static upsertVideosByPlaylistId(_id, lastUpdatedAt, videos, deduplicate = false) {
    return dbPlaylists(
      DBActions.PLAYLISTS.UPSERT_VIDEOS,
      { _id, lastUpdatedAt, videos, deduplicate }
    )
  }

  static delete(_id) {
    return dbPlaylists(DBActions.GENERAL.DELETE, _id)
  }

  static deleteVideoIdByPlaylistId(_id, lastUpdatedAt, videoId, playlistItemId) {
    return dbPlaylists(
      DBActions.PLAYLISTS.DELETE_VIDEO_ID,
      { _id, lastUpdatedAt, videoId, playlistItemId }
    )
  }

  static deleteVideoIdsByPlaylistId(_id, lastUpdatedAt, playlistItemIds) {
    return dbPlaylists(
      DBActions.PLAYLISTS.DELETE_VIDEO_IDS,
      { _id, lastUpdatedAt, playlistItemIds }
    )
  }

  static deleteAllVideosByPlaylistId(_id) {
    return dbPlaylists(DBActions.PLAYLISTS.DELETE_ALL_VIDEOS, _id)
  }

  static deleteMultiple(ids) {
    return dbPlaylists(DBActions.GENERAL.DELETE_MULTIPLE, ids)
  }

  static deleteAll() {
    return dbPlaylists(DBActions.GENERAL.DELETE_ALL)
  }
}
installDatastoreProxy(Playlists, datastoreApi.playlists, dbPlaylists)

class SearchHistory {
  /** @param {boolean} [replacesState] whether the searches replace the ones the app shows */
  static find(replacesState = false) {
    return dbSearchHistory(DBActions.GENERAL.FIND, undefined, { replacesState })
  }

  static upsert(searchHistoryEntry) {
    return dbSearchHistory(DBActions.GENERAL.UPSERT, searchHistoryEntry)
  }

  static delete(_id) {
    return dbSearchHistory(DBActions.GENERAL.DELETE, _id)
  }

  static deleteAll() {
    return dbSearchHistory(DBActions.GENERAL.DELETE_ALL)
  }
}
installDatastoreProxy(SearchHistory, datastoreApi.searchHistory, dbSearchHistory)

const feedCache = installDatastoreProxy({
  /**
   * Changes of other windows. Call after the first `find`, which contains the
   * changes before it.
   * @param {(event: number, change?: { docs: object[], removed: string[] }) => void} listener
   */
  onChange: listener => window.ftElectron.handleSyncFeedCache(listener),
}, datastoreApi.feedCache, createSender((...args) => window.ftElectron.dbFeedCache(...args)))

const channelIndex = installDatastoreProxy({}, datastoreApi.channelIndex, createSender((...args) => window.ftElectron.dbChannelIndex(...args)))

const commentPins = installDatastoreProxy({}, datastoreApi.commentPins, createSender((...args) => window.ftElectron.dbCommentPins(...args), { scoped: true }))

const accountRatings = installDatastoreProxy({
  /**
   * Changes of other windows. Call after the first `find`, which contains the
   * changes before it.
   * @param {(event: number, data: any) => void} listener
   */
  onChange: listener => window.ftElectron.handleSyncAccountRatings(listener),
}, datastoreApi.accountRatings, createSender((...args) => window.ftElectron.dbAccountRatings(...args)))

// Subscription cache requests reach the main process in the order they were
// made, so a deletion cannot be undone by a write made before it.
let subscriptionCacheRequests = Promise.resolve()
/** @type {{ update: object, resolve: (applied: boolean) => void, reject: (error: Error) => void }[] | null} */
let openSubscriptionFeedBatch = null

/** @param {() => Promise<any>} send */
function enqueueSubscriptionCacheRequest(send) {
  const request = subscriptionCacheRequests.then(send)
  subscriptionCacheRequests = request.catch(() => {})
  return request
}

/**
 * A refresh writes one feed per channel. Writes made while an earlier request
 * is on its way to the main process go together in the next request, which
 * stores them in one transaction.
 * @param {{ channelId: string, field: string, entries: object[], timestamp: Date }} update
 * @returns {Promise<boolean>} false when a newer feed was already stored
 */
function queueSubscriptionFeedUpdate(update) {
  return new Promise((resolve, reject) => {
    if (!openSubscriptionFeedBatch) {
      const batch = []
      openSubscriptionFeedBatch = batch
      enqueueSubscriptionCacheRequest(async () => {
        if (openSubscriptionFeedBatch === batch) openSubscriptionFeedBatch = null
        try {
          const applied = await dbSubscriptionCache('updateFeeds', [batch.map(({ update }) => update)])
          batch.forEach(({ resolve }, index) => resolve(applied[index]))
        } catch (error) {
          for (const { reject } of batch) reject(error)
        }
      })
    }
    openSubscriptionFeedBatch.push({ update, resolve, reject })
  })
}

/** Sends any other cache request in order. Later writes start a new batch. */
function subscriptionCacheRequest(action, data) {
  openSubscriptionFeedBatch = null
  return enqueueSubscriptionCacheRequest(() => dbSubscriptionCache(action, data))
}

class SubscriptionCache {
  static async find() {
    // The main process sends each channel's stored JSON text, see History.find.
    return (await subscriptionCacheRequest(DBActions.GENERAL.FIND)).map(parseStoredDocument)
  }

  static updateVideosByChannelId(channelId, entries, timestamp, collaborationsCheckedAt) {
    return queueSubscriptionFeedUpdate({ channelId, field: 'videos', entries, timestamp, collaborationsCheckedAt })
  }

  static updateLiveStreamsByChannelId(channelId, entries, timestamp) {
    return queueSubscriptionFeedUpdate({ channelId, field: 'liveStreams', entries, timestamp })
  }

  static updateShortsByChannelId(channelId, entries, timestamp) {
    return queueSubscriptionFeedUpdate({ channelId, field: 'shorts', entries, timestamp })
  }

  static updateShortsWithChannelPageShortsByChannelId(channelId, entries) {
    return subscriptionCacheRequest(
      DBActions.SUBSCRIPTION_CACHE.UPDATE_SHORTS_WITH_CHANNEL_PAGE_SHORTS_BY_CHANNEL,
      { channelId, entries }
    )
  }

  static updateCommunityPostsByChannelId(channelId, entries, timestamp) {
    return queueSubscriptionFeedUpdate({ channelId, field: 'communityPosts', entries, timestamp })
  }

  static deleteMultipleChannels(channelIds) {
    return subscriptionCacheRequest(DBActions.GENERAL.DELETE_MULTIPLE, channelIds)
  }

  static deleteAll() {
    return subscriptionCacheRequest(DBActions.GENERAL.DELETE_ALL)
  }
}
installDatastoreProxy(SubscriptionCache, datastoreApi.subscriptionCache, subscriptionCacheRequest)

function compactAllDatastores() {
  return window.ftElectron.storage.compactDatabases()
}

// The main process reads backups in a worker, see backupArchiveWorker.js
const backupLibrary = null

export {
  Settings as settings,
  History as history,
  watchStats,
  Profiles as profiles,
  Playlists as playlists,
  SearchHistory as searchHistory,
  SubscriptionCache as subscriptionCache,
  feedCache,
  commentPins,
  channelIndex,
  accountRatings,
  compactAllDatastores,
  backupLibrary,
}
