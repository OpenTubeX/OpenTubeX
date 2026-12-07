import { toRaw } from 'vue'
import { getContinueWatchingCandidates } from '../../helpers/homeSections'
import { DBHistoryHandlers, getDataScope } from '../../../datastores/handlers/index'
import { readLegacyExternalMediaPositions, removeLegacyExternalMediaPositions } from '../../helpers/externalMediaHistory'
import {
  canMarkHistoryEntryAsWatched,
  compareHistoryRecordsNewestFirst,
  getRetentionCutoff,
  migrateLegacyHistoryRecord,
} from '../../helpers/history'

// The datastore cannot index `timeWatched`, so its cleanup query reads every
// record. Records without a watch time never match it.
function hasExpiredHistory(records, cutoff) {
  return records.some(record => record.timeWatched < cutoff)
}

const continueWatchingCache = new WeakMap()
// Progress and last-viewed playlist saves keep every record's identity, channel
// and watched status. Views derived from those skip the frequent playback saves.
const PLAYBACK_MUTATIONS = new Set([
  'updateRecordWatchProgressInHistoryCache',
  'updateRecordLastViewedPlaylistIdInHistoryCache',
  'unsetRecordsLastViewedPlaylistIdInHistoryCache',
  'unsetRecordsLastViewedPlaylistIdsInHistoryCache',
])
const CONTINUE_WATCHING_MUTATIONS = new Set([
  'setHistoryCacheSorted',
  'upsertToHistoryCache',
  'updateRecordWatchProgressInHistoryCache',
  'removeFromHistoryCacheById',
  'removeMultipleFromHistoryCache',
  'applyHistorySyncChanges',
])

const state = {
  historyEntriesRevision: 0,
  continueWatchingRevision: 0,
  historyCacheSorted: [],

  // Vuex doesn't support Maps, so we have to use an object here instead
  // TODO: switch to a Map during the Pinia migration
  historyCacheById: {}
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
  async grabHistory({ commit, dispatch, rootGetters }) {
    try {
      const scope = getDataScope()
      const cutoff = getRetentionCutoff(rootGetters.getHistoryRetentionDays)
      let results = await DBHistoryHandlers.find(true)
      if (cutoff !== null) {
        if (hasExpiredHistory(results, cutoff)) {
          await DBHistoryHandlers.deleteOlderThan(cutoff)
          // Other windows may have changed history during the cleanup, and the
          // main process keeps expired entries they are playing.
          results = await DBHistoryHandlers.find(true)
        }
      }
      // A switch to another profile's data started meanwhile.
      if (scope !== getDataScope()) return false

      const resultsById = {}
      results.forEach(video => {
        resultsById[video.videoId] = video
      })

      commit('setHistoryCacheSorted', results)
      commit('setHistoryCacheById', resultsById)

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
    }
  },

  async updateSubscriptionHistory({ commit, dispatch }, update) {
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

  async updateHistory({ dispatch }, record) {
    try {
      await dispatch('updateSubscriptionHistory', { records: [record] })
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  /**
   * @param {any} param0
   * @param {Map<string, any>} historyItems
   */
  async overwriteHistory({ commit }, historyItems) {
    try {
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
  async mergeHistoryBackup({ commit }, records) {
    try {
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
  async importHistory({ commit }, { records, rule }) {
    try {
      const updates = await DBHistoryHandlers.importRecords(records, rule)
      commit('applyHistorySyncChanges', { insertions: [], updates, deletions: [] })
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  async applyHistorySyncChanges({ commit, state }, changes) {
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
    const records = state.historyCacheSorted
      .filter(record => record.isWatched !== true && canMarkHistoryEntryAsWatched(record))
      .map(record => ({ ...record, isWatched: true }))
    if (records.length === 0) return 0
    try {
      return await dispatch('updateSubscriptionHistory', { records })
    } catch (errMessage) {
      console.error(errMessage)
      return 0
    }
  },

  async removeFromHistory({ commit }, videoId) {
    try {
      await DBHistoryHandlers.delete(videoId)
      commit('removeFromHistoryCacheById', videoId)
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  async removeHistoryOlderThan({ commit, state }, days) {
    const cutoff = getRetentionCutoff(days)
    if (cutoff === null) {
      return 0
    }

    try {
      // The cache mirrors the datastore, so skip its full scan when nothing expired.
      if (!hasExpiredHistory(toRaw(state.historyCacheSorted), cutoff)) return 0
      const videoIds = await DBHistoryHandlers.deleteOlderThan(cutoff)
      // Every history mutation recomputes Home and History and schedules a sync.
      if (videoIds.length > 0) commit('removeMultipleFromHistoryCache', videoIds)
      return videoIds.length
    } catch (errMessage) {
      console.error(errMessage)
      return 0
    }
  },

  async removeAllHistory({ commit }) {
    try {
      const scope = getDataScope()
      await DBHistoryHandlers.deleteAll()
      // Positions a failed migration kept would otherwise return on the next
      // start. They belong to the shared history.
      if (scope === null) removeLegacyExternalMediaPositions(readLegacyExternalMediaPositions({}, null).keys)
      commit('setHistoryCacheSorted', [])
      commit('setHistoryCacheById', {})
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  async updateWatchProgress({ commit }, { videoId, watchProgress }) {
    try {
      await DBHistoryHandlers.updateWatchProgress(videoId, watchProgress)
      commit('updateRecordWatchProgressInHistoryCache', { videoId, watchProgress })
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  // The saves every few seconds during playback, which sync less often
  updatePlaybackWatchProgress(context, payload) {
    return actions.updateWatchProgress(context, payload)
  },

  async updateLastViewedPlaylist({ commit }, { videoId, lastViewedPlaylistId, lastViewedPlaylistType, lastViewedPlaylistItemId }) {
    try {
      await DBHistoryHandlers.updateLastViewedPlaylist(videoId, lastViewedPlaylistId, lastViewedPlaylistType, lastViewedPlaylistItemId)
      commit('updateRecordLastViewedPlaylistIdInHistoryCache', { videoId, lastViewedPlaylistId, lastViewedPlaylistType, lastViewedPlaylistItemId })
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  async unsetLastViewedPlaylistForVideos({ commit }, { videoIds, lastViewedPlaylistId }) {
    try {
      await DBHistoryHandlers.unsetLastViewedPlaylistForVideos(videoIds, lastViewedPlaylistId)
      commit('unsetRecordsLastViewedPlaylistIdInHistoryCache', { videoIds, lastViewedPlaylistId })
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  async unsetLastViewedPlaylists({ commit }, lastViewedPlaylistIds) {
    try {
      await DBHistoryHandlers.unsetLastViewedPlaylists(lastViewedPlaylistIds)
      commit('unsetRecordsLastViewedPlaylistIdsInHistoryCache', lastViewedPlaylistIds)
    } catch (errMessage) {
      console.error(errMessage)
    }
  },
}

const mutations = {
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
      record.watchProgress = watchProgress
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
  },

  removeMultipleFromHistoryCache(state, videoIds) {
    // Filtering through the proxy would store reactive proxies in the raw array.
    const videoIdSet = new Set(videoIds)
    state.historyCacheSorted = toRaw(state.historyCacheSorted).filter(record => !videoIdSet.has(record.videoId))

    for (const videoId of videoIds) {
      delete state.historyCacheById[videoId]
    }
  },

  applyHistorySyncChanges(state, { insertions, updates, deletions }) {
    const upserts = [...insertions, ...updates]
    const deletedIds = new Set(deletions)
    const upsertsById = new Map(upserts.map(record => [record.videoId, record]))
    const retained = toRaw(state.historyCacheSorted)
      .filter(record => !deletedIds.has(record.videoId))
      .map(record => upsertsById.get(record.videoId) ?? record)
    const retainedIds = new Set(retained.map(record => record.videoId))

    // Replace existing entries in place so stable sorting preserves timestamp ties.
    state.historyCacheSorted = retained
      .concat(upserts.filter(record => !retainedIds.has(record.videoId)))
      .sort(compareHistoryRecordsNewestFirst)

    for (const videoId of deletions) {
      delete state.historyCacheById[videoId]
    }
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
