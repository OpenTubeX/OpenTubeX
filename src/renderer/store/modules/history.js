import { toRaw } from 'vue'
import { getContinueWatchingCandidates } from '../../helpers/homeSections'
import { DBHistoryHandlers, getDataScope, withDataScope } from '../../../datastores/handlers/index'
import { clearLocalFileRecords } from '../../helpers/localFileRecords'
import { readLegacyExternalMediaPositions, removeLegacyExternalMediaPositions } from '../../helpers/externalMediaHistory'
import {
  canMarkHistoryEntryAsWatched,
  compareHistoryRecordsNewestFirst,
  getRetentionCutoff,
  migrateLegacyHistoryRecord,
} from '../../helpers/history'
import { removeWatchedVideoNotifications } from '../../helpers/notificationHistory'
import { clearSeekHistories, forgetSeekHistories } from '../../helpers/player/seekHistory'

// Skips the datastore's cleanup query when nothing has expired. Records
// without a watch time never match it.
function hasExpiredHistory(records, cutoff) {
  return records.some(record => record.timeWatched < cutoff)
}

const continueWatchingCache = new WeakMap()
// Progress and last-viewed playlist saves keep every record's identity, channel
// and watched status. Views derived from those skip the frequent playback saves.
const PLAYBACK_MUTATIONS = new Set([
  'setHistoryDeferred',
  'updateRecordWatchProgressInHistoryCache',
  'updateRecordLastViewedPlaylistIdInHistoryCache',
  'unsetRecordsLastViewedPlaylistIdInHistoryCache',
  'unsetRecordsLastViewedPlaylistIdsInHistoryCache',
])
// Progress saves change the shelf only when they add or remove their record,
// see updateRecordWatchProgressInHistoryCache.
const CONTINUE_WATCHING_MUTATIONS = new Set([
  'setHistoryCacheSorted',
  'upsertToHistoryCache',
  'removeFromHistoryCacheById',
  'removeMultipleFromHistoryCache',
  'applyHistorySyncChanges',
])

const state = {
  historyEntriesRevision: 0,
  continueWatchingRevision: 0,
  historyDeferred: false,
  // Changes when the progress of a Continue watching record changes
  continueWatchingProgressRevision: 0,
  historyCacheSorted: [],

  // Vuex doesn't support Maps, so we have to use an object here instead
  // TODO: switch to a Map during the Pinia migration
  historyCacheById: {}
}

let historyLoadPromise = null
let historyLoadScope

/**
 * Waits until startup's deferred history load replaced the cache, see
 * `ensureHistoryLoaded`.
 * @param {{ dispatch: Function, state: { historyDeferred: boolean } }} context
 */
async function whenHistoryWritable({ dispatch, state }) {
  if (state.historyDeferred) await dispatch('ensureHistoryLoaded')
}

/**
 * Applies the fields a record changed from the entry it was built from to the
 * current entry.
 * @param {object} record
 * @param {object} base the entry the record was built from
 * @param {object | undefined} current
 * @param {string[]} explicitFields fields the record sets even when they equal the entry's
 */
function rebaseHistoryRecord(record, base, current, explicitFields = []) {
  if (!current) return record
  const rebased = { ...current }
  for (const [key, value] of Object.entries(record)) {
    if (explicitFields.includes(key) || JSON.stringify(value) !== JSON.stringify(base[key])) rebased[key] = value
  }
  // Fields the record left out of the entry are removed.
  for (const key of Object.keys(base)) {
    if (!Object.hasOwn(record, key)) delete rebased[key]
  }
  return rebased
}

const getters = {
  // Invalidate through mutations instead of collecting reactive dependencies
  // on tens of thousands of records. Share the result across Home tabs/mounts.
  getContinueWatchingHistory: state => () => {
    const history = toRaw(state.historyCacheSorted)
    let cached = continueWatchingCache.get(history)
    if (!cached || cached.revision !== state.continueWatchingRevision) {
      cached = { revision: state.continueWatchingRevision, candidates: getContinueWatchingCandidates(history), entries: [] }
      continueWatchingCache.set(history, cached)
    }
    // Reopening Home must recheck premieres that started without a history
    // mutation. Keep the unchanged shelf identity for ordinary visits.
    const entries = cached.candidates.filter(canMarkHistoryEntryAsWatched)
    if (entries.length !== cached.entries.length || entries.some((entry, index) => entry !== cached.entries[index])) {
      cached.entries = entries
    }
    return cached.entries
  },

  getHistoryEntriesRevision(state) {
    return state.historyEntriesRevision
  },

  getHistoryCacheSorted(state) {
    return state.historyCacheSorted
  },

  getHistoryCacheById(state) {
    return state.historyCacheById
  }
}

const actions = {
  /**
   * Loads the full history when startup deferred it. Every write waits for
   * this, as a write built from a missing record would replace the stored one
   * and the load would replace the cache with records read before the write.
   * @returns {Promise<boolean>}
   */
  async ensureHistoryLoaded({ dispatch, state }) {
    if (!state.historyDeferred) return true
    await (historyLoadPromise && historyLoadScope === getDataScope() ? historyLoadPromise : dispatch('grabHistory'))
    // Writes and syncs would treat the unread records as missing or deleted.
    // The next call reads the history again.
    if (state.historyDeferred) throw new Error('The history could not be loaded')
    return true
  },

  /**
   * Loads the history records of the given videos before the deferred full
   * history, so a page can read or update their records right away.
   * @param {any} context
   * @param {string[]} videoIds
   * @returns {Promise<boolean>}
   */
  async ensureHistoryEntries({ dispatch, state }, videoIds) {
    if (!state.historyDeferred) return true
    if (await dispatch('grabHistoryForVideoIds', videoIds)) return true
    return dispatch('ensureHistoryLoaded')
  },

  /**
   * Loads only the history records for the given video IDs through the SQLite
   * videoId index so startup can render accurate watched badges and filter the
   * New feed without waiting for tens of thousands of older records.
   * @returns {Promise<boolean>} false when the records could not be read this way
   */
  async grabHistoryForVideoIds({ commit, state, rootGetters }, videoIds) {
    if (!state.historyDeferred || !Array.isArray(videoIds) || videoIds.length === 0) return true
    if (typeof DBHistoryHandlers.findByVideoIds !== 'function') return false
    const scope = getDataScope()
    const missing = videoIds.filter(id => typeof id === 'string' && !Object.hasOwn(state.historyCacheById, id))
    if (missing.length === 0) return true
    try {
      const cutoff = getRetentionCutoff(rootGetters.getHistoryRetentionDays)
      // The full read deletes expired records first, so leave them out here too.
      const records = (await DBHistoryHandlers.findByVideoIds(missing))
        .filter(record => cutoff === null || !(record.timeWatched < cutoff))
      if (scope !== getDataScope() || !state.historyDeferred) return true
      if (records.length > 0) commit('mergeHistoryEntriesById', records)
      return true
    } catch (error) {
      console.error(error)
      return false
    }
  },

  /**
   * Reads the whole history. A load already running may have read the history
   * before a write its caller waits for, so this one reads it again after it.
   */
  async grabHistory({ commit, dispatch, rootGetters }) {
    const scope = getDataScope()
    const previous = historyLoadPromise
    const load = (async () => {
      await previous?.catch(() => {})
      try {
        const cutoff = getRetentionCutoff(rootGetters.getHistoryRetentionDays)
        let results = await DBHistoryHandlers.find(true)
        if (cutoff !== null && hasExpiredHistory(results, cutoff)) {
          await DBHistoryHandlers.deleteOlderThan(cutoff)
          // Other windows may have changed history during the cleanup, and the
          // main process keeps expired entries they are playing.
          results = await DBHistoryHandlers.find(true)
        }
        // A switch to another profile's data started meanwhile.
        if (scope !== getDataScope()) return false

        const resultsById = {}
        results.forEach(video => {
          resultsById[video.videoId] = video
        })

        commit('setHistoryCacheSorted', results)
        commit('setHistoryCacheById', resultsById)
        commit('setHistoryDeferred', false)

        // Older versions kept these positions for the shared history.
        if (scope !== null) return true
        // Merging sorts the records by watch time and keeps newer saves of the same media.
        const legacyPositions = readLegacyExternalMediaPositions(resultsById, cutoff)
        if (legacyPositions.records.length === 0 || await dispatch('mergeHistoryBackup', legacyPositions.records)) {
          removeLegacyExternalMediaPositions(legacyPositions.keys)
        }
        return true
      } catch (errMessage) {
        console.error(errMessage)
        return false
      } finally {
        if (historyLoadPromise === load) historyLoadPromise = null
      }
    })()
    historyLoadScope = scope
    historyLoadPromise = load
    return load
  },

  async updateSubscriptionHistory({ commit, dispatch, state }, update) {
    await whenHistoryWritable({ dispatch, state })
    const result = await DBHistoryHandlers.updateSubscriptionState(update)
    if (result.records.length === 1) {
      commit('upsertToHistoryCache', result.records[0])
    } else if (result.records.length > 1) {
      commit('applyHistorySyncChanges', { insertions: [], updates: result.records, deletions: [] })
    }
    if (result.seenVideos != null) await dispatch('applySeenMarkChanges', { setting: 'subscriptionSeenVideos', changes: result.seenVideos })
    return update.metadata
      ? { repaired: result.records.length, failed: result.failedCount }
      : result.records.length
  },

  /**
   * @param {any} context
   * @param {object | { record: object, explicitFields: string[] }} payload the record, or the record
   *   with the fields it sets on purpose, such as the progress of marking a video fully watched
   * @returns {Promise<boolean>} whether the record was saved
   */
  async updateHistory({ dispatch, state }, payload) {
    let record = payload.record ?? payload
    const explicitFields = payload.record ? payload.explicitFields : []
    // A record built from an entry read before the deferred history load
    // takes what the load read for the fields it left unchanged, such as
    // progress another window saved meanwhile.
    const base = state.historyDeferred ? state.historyCacheById[record.videoId] : undefined
    const baseFields = base ? { ...base } : null
    try {
      if (baseFields) {
        await whenHistoryWritable({ dispatch, state })
        record = rebaseHistoryRecord(record, baseFields, state.historyCacheById[record.videoId], explicitFields)
      }
      await dispatch('updateSubscriptionHistory', { records: [record] })
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  /**
   * @param {any} param0
   * @param {Map<string, any>} historyItems
   */
  async overwriteHistory({ commit, dispatch, state }, historyItems) {
    try {
      await whenHistoryWritable({ dispatch, state })
      const migratedHistoryItems = new Map(
        Array.from(historyItems, ([videoId, record]) => [videoId, migrateLegacyHistoryRecord(record)])
      )
      const sortedRecords = Array.from(migratedHistoryItems.values())

      // sort before sending saving to the database and passing to other windows
      // so that the other windows can use it as is, without having to sort the array themselves
      sortedRecords.sort(compareHistoryRecordsNewestFirst)

      await DBHistoryHandlers.overwrite(sortedRecords)

      commit('setHistoryCacheSorted', sortedRecords)
      commit('setHistoryCacheById', Object.fromEntries(migratedHistoryItems))
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  /**
   * @param {any} param0
   * @param {object[]} records restored from a backup
   */
  async mergeHistoryBackup({ commit, dispatch, state }, records) {
    try {
      await whenHistoryWritable({ dispatch, state })
      const updates = await DBHistoryHandlers.mergeBackup(records)
      commit('applyHistorySyncChanges', { insertions: [], updates, deletions: [] })
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  /**
   * @param {any} param0
   * @param {{ records: object[], rule: 'replace' | 'takeout' | 'undated' }} payload imported records, which
   *   replace the saved ones or, from Takeout, LibreTube, Invidious and YouTube, only fill what they lack
   */
  async importHistory({ commit, dispatch, state }, { records, rule }) {
    try {
      await whenHistoryWritable({ dispatch, state })
      const updates = await DBHistoryHandlers.importRecords(records, rule)
      commit('applyHistorySyncChanges', { insertions: [], updates, deletions: [] })
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  async applyHistorySyncChanges({ commit, dispatch, state }, changes) {
    await whenHistoryWritable({ dispatch, state })
    const migratedChanges = {
      insertions: changes.insertions.map(migrateLegacyHistoryRecord),
      updates: changes.updates.map(migrateLegacyHistoryRecord),
      deletions: changes.deletions,
    }
    const skipped = new Set(await DBHistoryHandlers.applySyncChanges(migratedChanges, changes.assertActive))
    if (skipped.size > 0) migratedChanges.insertions = migratedChanges.insertions.filter(record => !skipped.has(record.videoId))
    if (changes.overwritesEdit?.()) {
      // An edit committed during the write reached the datastore after it, so
      // the cache keeps it and the sync merges again. The datastore would skip
      // the arrivals as already stored, so add them now.
      const arrivals = migratedChanges.insertions.filter(record => !state.historyCacheById[record.videoId])
      if (arrivals.length > 0) commit('applyHistorySyncChanges', { insertions: arrivals, updates: [], deletions: [] })
      return false
    }
    commit('applyHistorySyncChanges', migratedChanges)
    return true
  },

  async markAllHistoryAsWatched({ dispatch, state }) {
    try {
      await whenHistoryWritable({ dispatch, state })
      const records = toRaw(state.historyCacheSorted)
        .filter(record => record.isWatched !== true && canMarkHistoryEntryAsWatched(record))
        .map(record => ({ ...record, isWatched: true }))
      if (records.length === 0) return 0
      // Tells the listened episode cleanup that this isn't listening
      const markedCount = await dispatch('updateSubscriptionHistory', { records, bulk: true })
      removeWatchedVideoNotifications(records.map(record => record.videoId))
      return markedCount
    } catch (errMessage) {
      console.error(errMessage)
      return 0
    }
  },

  async removeFromHistory({ commit, dispatch, state }, videoId) {
    try {
      await whenHistoryWritable({ dispatch, state })
      await DBHistoryHandlers.delete(videoId)
      commit('removeFromHistoryCacheById', videoId)
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  /**
   * @param {any} context
   * @param {{ stream: object, recording: object | null, nextTimeWatched?: number }} payload the entry of an ended
   *   live stream as it was read, the one of its recording, if there is any, and the watch time of the channel's
   *   next stream, when that took over the entry
   */
  async moveLiveStreamToRecording({ commit, dispatch, state }, { stream, recording, nextTimeWatched }) {
    try {
      await whenHistoryWritable({ dispatch, state })
      const { videoId, timeWatched, watchProgress } = stream
      const changes = await DBHistoryHandlers.moveLiveStream({ videoId, timeWatched, watchProgress }, recording, nextTimeWatched)
      if (changes.updates.length + changes.deletions.length > 0) commit('applyHistorySyncChanges', changes)
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  /** Resolves with how many entries it removed, or null when that failed. */
  async removeHistoryOlderThan({ commit, dispatch, state }, days) {
    const cutoff = getRetentionCutoff(days)
    if (cutoff === null) {
      return 0
    }

    try {
      await whenHistoryWritable({ dispatch, state })
      // The cache mirrors the datastore, so skip its full scan when nothing expired.
      if (!hasExpiredHistory(toRaw(state.historyCacheSorted), cutoff)) return 0
      const videoIds = await DBHistoryHandlers.deleteOlderThan(cutoff)
      // Every history mutation recomputes Home and History and schedules a sync.
      if (videoIds.length > 0) commit('removeMultipleFromHistoryCache', videoIds)
      return videoIds.length
    } catch (errMessage) {
      console.error(errMessage)
      return null
    }
  },

  async removeAllHistory({ commit, dispatch, rootGetters, state }) {
    // Read the scope before waiting, so a profile switch meanwhile can't
    // redirect the deletion.
    const scope = getDataScope()
    try {
      await whenHistoryWritable({ dispatch, state })
      await withDataScope(scope, () => DBHistoryHandlers.deleteAll())
      // Positions a failed migration kept would otherwise return on the next
      // start. They belong to the shared history.
      if (scope === null) removeLegacyExternalMediaPositions(readLegacyExternalMediaPositions({}, null).keys)
      await clearLocalFileRecords(scope, rootGetters.getWatchQueue, rootGetters.getTabs)
      if (scope !== getDataScope()) return true
      commit('setHistoryCacheSorted', [])
      commit('setHistoryCacheById', {})
      clearSeekHistories()
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  async updateWatchProgress({ commit, dispatch, state }, { videoId, watchProgress }) {
    try {
      await whenHistoryWritable({ dispatch, state })
      await DBHistoryHandlers.updateWatchProgress(videoId, watchProgress)
      commit('updateRecordWatchProgressInHistoryCache', { videoId, watchProgress })
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  // The saves every few seconds during playback, which sync less often
  updatePlaybackWatchProgress(context, payload) {
    return actions.updateWatchProgress(context, payload)
  },

  async updateLastViewedPlaylist({ commit, dispatch, state }, { videoId, lastViewedPlaylistId, lastViewedPlaylistType, lastViewedPlaylistItemId }) {
    try {
      await whenHistoryWritable({ dispatch, state })
      await DBHistoryHandlers.updateLastViewedPlaylist(videoId, lastViewedPlaylistId, lastViewedPlaylistType, lastViewedPlaylistItemId)
      commit('updateRecordLastViewedPlaylistIdInHistoryCache', { videoId, lastViewedPlaylistId, lastViewedPlaylistType, lastViewedPlaylistItemId })
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  async unsetLastViewedPlaylistForVideos({ commit, dispatch, state }, { videoIds, lastViewedPlaylistId }) {
    try {
      await whenHistoryWritable({ dispatch, state })
      await DBHistoryHandlers.unsetLastViewedPlaylistForVideos(videoIds, lastViewedPlaylistId)
      commit('unsetRecordsLastViewedPlaylistIdInHistoryCache', { videoIds, lastViewedPlaylistId })
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  async unsetLastViewedPlaylists({ commit, dispatch, state }, lastViewedPlaylistIds) {
    try {
      await whenHistoryWritable({ dispatch, state })
      await DBHistoryHandlers.unsetLastViewedPlaylists(lastViewedPlaylistIds)
      commit('unsetRecordsLastViewedPlaylistIdsInHistoryCache', lastViewedPlaylistIds)
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },
}

const mutations = {
  setHistoryDeferred(state, deferred) {
    state.historyDeferred = deferred
  },

  mergeHistoryEntriesById(state, records) {
    for (const record of records) {
      if (!Object.hasOwn(state.historyCacheById, record.videoId)) {
        state.historyCacheById[record.videoId] = record
      }
    }
  },

  setHistoryCacheSorted(state, historyCacheSorted) {
    state.historyCacheSorted = historyCacheSorted
  },

  setHistoryCacheById(state, historyCacheById) {
    state.historyCacheById = historyCacheById
  },

  upsertToHistoryCache(state, record) {
    // Search and shift the raw array, then publish it once. Splicing through
    // the reactive proxy wrapped and triggered every record it moved.
    const history = toRaw(state.historyCacheSorted)
    const i = history.findIndex((currentRecord) => {
      return record.videoId === currentRecord.videoId
    })

    if (i !== -1) {
      const currentRecord = history[i]

      // Watched-status and other metadata-only updates keep their current position.
      // A newer timeWatched means the video was watched again and should become the
      // most recent history entry, which the playing video usually already is.
      if (i === 0 || record.timeWatched === currentRecord.timeWatched) {
        state.historyCacheSorted.splice(i, 1, record)
        state.historyCacheById[record.videoId] = record
        return
      }
    }

    state.historyCacheSorted = i === -1 ? [record, ...history] : [record, ...history.slice(0, i), ...history.slice(i + 1)]
    state.historyCacheById[record.videoId] = record
  },

  updateRecordWatchProgressInHistoryCache(state, { videoId, watchProgress }) {
    // historyCacheById and historyCacheSorted reference the same object instances,
    // so modifying an existing object in one of them will update both.

    const record = state.historyCacheById[videoId]

    // Don't set, if the item was removed from the watch history, as we don't have any video details
    if (record) {
      const wasCandidate = getContinueWatchingCandidates([toRaw(record)]).length > 0
      record.watchProgress = watchProgress
      // Selecting the shelf scans the whole history, so only redo it when
      // this record joins or leaves it. The shelf holds the record itself.
      const isCandidate = getContinueWatchingCandidates([toRaw(record)]).length > 0
      if (wasCandidate !== isCandidate) state.continueWatchingRevision++
      else if (isCandidate) state.continueWatchingProgressRevision++
    }
  },

  updateRecordLastViewedPlaylistIdInHistoryCache(state, { videoId, lastViewedPlaylistId, lastViewedPlaylistType, lastViewedPlaylistItemId }) {
    // historyCacheById and historyCacheSorted reference the same object instances,
    // so modifying an existing object in one of them will update both.

    const record = state.historyCacheById[videoId]

    // Don't set, if the item was removed from the watch history, as we don't have any video details
    if (record) {
      record.lastViewedPlaylistId = lastViewedPlaylistId
      record.lastViewedPlaylistType = lastViewedPlaylistType
      record.lastViewedPlaylistItemId = lastViewedPlaylistItemId
    }
  },

  unsetRecordsLastViewedPlaylistIdInHistoryCache(state, { videoIds, lastViewedPlaylistId }) {
    for (const videoId of videoIds) {
      // historyCacheById and historyCacheSorted reference the same object instances,
      // so modifying an existing object in one of them will update both.

      const record = state.historyCacheById[videoId]

      // Don't unset if the item was removed from the watch history or if the last viewed playlist does not match
      if (record && record.lastViewedPlaylistId === lastViewedPlaylistId) {
        delete record.lastViewedPlaylistId
        delete record.lastViewedPlaylistType
        delete record.lastViewedPlaylistItemId
      }
    }
  },

  unsetRecordsLastViewedPlaylistIdsInHistoryCache(state, playlistIds) {
    const playlistIdSet = new Set(playlistIds)

    // Read the raw records, so only the changed ones get reactive proxies
    for (const rawRecord of toRaw(state.historyCacheSorted)) {
      // Don't unset if the item was removed from the watch history or if the last viewed playlist does not match
      if (rawRecord && playlistIdSet.has(rawRecord.lastViewedPlaylistId)) {
        const record = state.historyCacheById[rawRecord.videoId] ?? rawRecord
        delete record.lastViewedPlaylistId
        delete record.lastViewedPlaylistType
        delete record.lastViewedPlaylistItemId
      }
    }
  },

  removeFromHistoryCacheById(state, videoId) {
    // Like upsertToHistoryCache, edit the raw array and publish it once.
    const history = toRaw(state.historyCacheSorted)
    const i = history.findIndex(record => record.videoId === videoId)
    if (i !== -1) {
      state.historyCacheSorted = history.slice(0, i).concat(history.slice(i + 1))
    }

    delete state.historyCacheById[videoId]
    forgetSeekHistories([videoId])
  },

  removeMultipleFromHistoryCache(state, videoIds) {
    // Filtering through the proxy would store reactive proxies in the raw array.
    const videoIdSet = new Set(videoIds)
    state.historyCacheSorted = toRaw(state.historyCacheSorted).filter(record => !videoIdSet.has(record.videoId))

    for (const videoId of videoIds) {
      delete state.historyCacheById[videoId]
    }
    forgetSeekHistories(videoIds)
  },

  applyHistorySyncChanges(state, { insertions, updates, deletions }) {
    const upserts = [...insertions, ...updates]
    const deletedIds = new Set(deletions)
    const upsertsById = new Map(upserts.map(record => [record.videoId, record]))
    // Records whose watch time is unchanged keep their place, which also keeps
    // the order of equal times and leaves the sort little to do.
    const kept = []
    const placed = []
    const replacedIds = new Set()
    for (const record of toRaw(state.historyCacheSorted)) {
      if (deletedIds.has(record.videoId)) continue
      const upsert = upsertsById.get(record.videoId)
      let next = record
      if (upsert !== undefined) {
        replacedIds.add(record.videoId)
        if (compareHistoryRecordsNewestFirst(record, upsert) !== 0) {
          placed.push(upsert)
          continue
        }
        next = upsert
      }
      kept.push(next)
    }
    for (const record of upsertsById.values()) {
      if (!replacedIds.has(record.videoId)) placed.push(record)
    }

    state.historyCacheSorted = kept.concat(placed).sort(compareHistoryRecordsNewestFirst)

    for (const videoId of deletions) {
      delete state.historyCacheById[videoId]
    }
    forgetSeekHistories(deletions)
    for (const record of upserts) {
      state.historyCacheById[record.videoId] = record
    }
  }
}

export default {
  state,
  getters,
  actions,
  // Only changes to shelf records invalidate selection. Playlist-only metadata
  // edits cannot affect membership or any details displayed by Home.
  mutations: Object.fromEntries(Object.entries(mutations).map(([name, mutation]) => [name, (state, payload) => {
    mutation(state, payload)
    if (!PLAYBACK_MUTATIONS.has(name)) state.historyEntriesRevision++
    if (CONTINUE_WATCHING_MUTATIONS.has(name)) state.continueWatchingRevision++
  }]))
}
