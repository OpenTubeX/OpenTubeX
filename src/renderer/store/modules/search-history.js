import { toRaw } from 'vue'
import { MIXED_SEARCH_HISTORY_ENTRIES_DISPLAY_LIMIT } from '../../../constants'
import { DBSearchHistoryHandlers, getDataScope, withDataScope } from '../../../datastores/handlers/index'
import { getRetentionCutoff } from '../../../history'
import { searchHistoryMarksScope, searchHistorySyncMarks } from '../../helpers/sync-search-history'
import {
  getSearchHistoryEntryKeyFromEntry,
  getSearchHistoryEntryQuery,
  mergeSearchHistoryEntries,
  normalizeSearchHistoryEntry,
  resolveSearchHistoryEntry,
  searchHistoryEntryMatches,
  sortSearchHistoryByLastUpdatedAt,
} from '../../../search-history'

const state = {
  searchHistoryEntries: []
}

/**
 * Removals and clears go to the account while search history sync is off too,
 * once it holds this device's searches, so turning sync back on does not bring
 * removed searches back. Until then, no removed query stays behind as a mark.
 * @param {{ syncServerEnabled: boolean, syncServerToken: string, syncServerSyncSearchHistory: boolean }} settings
 * @param {string} scope The `searchHistoryMarksScope`
 */
function recordsSyncMarks(settings, scope) {
  return settings.syncServerEnabled && settings.syncServerToken !== '' &&
    (settings.syncServerSyncSearchHistory || searchHistorySyncMarks.hasSynced(scope))
}

const getters = {
  getSearchHistoryEntries: (state) => {
    return state.searchHistoryEntries
  },

  getLatestSearchHistoryEntries: (state) => {
    return state.searchHistoryEntries
  },

  // `accepts` leaves entries out before they count towards the limit
  getLatestMatchingSearchHistoryEntries: (state) => (query, accepts = () => true) => {
    const matches = []
    const lowerCaseQuery = query.toLowerCase()

    // Changes replace the array, so scan the raw entries.
    for (const entry of toRaw(state.searchHistoryEntries)) {
      if (searchHistoryEntryMatches(entry, query, lowerCaseQuery) && accepts(entry)) {
        matches.push(entry)

        if (matches.length === MIXED_SEARCH_HISTORY_ENTRIES_DISPLAY_LIMIT) {
          break
        }
      }
    }

    // prioritize more concise matches
    return matches.sort((a, b) => {
      return getSearchHistoryEntryQuery(a).length - getSearchHistoryEntryQuery(b).length
    })
  },
}
const actions = {
  // `replace` drops the searches shown until now, which belong to another
  // profile after switching.
  async grabSearchHistoryEntries({ commit, dispatch, rootGetters }, { replace = false } = {}) {
    try {
      const scope = getDataScope()
      const results = await DBSearchHistoryHandlers.find(true)
      if (scope !== getDataScope()) return
      commit(replace ? 'setSearchHistoryEntries' : 'mergeLoadedSearchHistoryEntries', results)
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
    await dispatch('removeSearchHistoryOlderThan', rootGetters.getSearchHistoryRetentionDays)
  },

  async removeSearchHistoryOlderThan({ commit, state }, days) {
    const cutoff = getRetentionCutoff(days)
    // The list mirrors the datastore, so skip the query when nothing expired.
    if (cutoff === null || !state.searchHistoryEntries.some(entry => entry.lastUpdatedAt < cutoff)) return

    try {
      const remaining = await DBSearchHistoryHandlers.deleteOlderThan(cutoff)
      if (remaining !== null) commit('setSearchHistoryEntries', remaining)
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  async updateSearchHistoryEntry({ state, commit }, searchHistoryEntry) {
    try {
      const updatedEntry = resolveSearchHistoryEntry(searchHistoryEntry, state.searchHistoryEntries)
      const persistedEntry = await DBSearchHistoryHandlers.upsert(updatedEntry)
      // The history was cleared or the entry removed after this search was made.
      if (persistedEntry === null) return
      commit('upsertSearchHistoryEntryToList', persistedEntry ?? updatedEntry)
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  /**
   * Merges imported searches with the saved ones, which another window may change meanwhile.
   * @param {any} param0
   * @param {{ _id: string, lastUpdatedAt: number }[]} entries
   */
  async importSearchHistory({ commit }, entries) {
    try {
      commit('setSearchHistoryEntries', await DBSearchHistoryHandlers.mergeImported(entries))
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  /**
   * Applies a merge of the synced search history, see `syncSearchHistory`,
   * to the data scope the sync merged, which a profile switch can replace
   * meanwhile.
   * @param {any} param0
   * @param {Parameters<typeof DBSearchHistoryHandlers.mergeSynced>[0] & { scope: string | null }} merge
   */
  async applySyncedSearchHistory({ commit }, { scope, ...merge }) {
    const merged = await withDataScope(scope, () => DBSearchHistoryHandlers.mergeSynced(merge))
    if (merged !== null && getDataScope() === scope) commit('setSearchHistoryEntries', merged)
  },

  async removeSearchHistoryEntry({ commit, rootState, state }, _id) {
    const entry = state.searchHistoryEntries.find(entry => entry._id === _id)
    // Sync removes it on the other devices too. The mark comes first, so a
    // sync that runs before the removal finishes cannot bring the search back.
    // Both go to the profile shown now, even if another one is shown meanwhile.
    const dataScope = getDataScope()
    const scope = searchHistoryMarksScope(rootState.settings, dataScope)
    try {
      if (entry && recordsSyncMarks(rootState.settings, scope)) {
        // Later than the search, also when the clock went back since
        await searchHistorySyncMarks.remove(scope, getSearchHistoryEntryKeyFromEntry(entry), Math.max(Date.now(), entry.lastUpdatedAt + 1))
      }
      await withDataScope(dataScope, () => DBSearchHistoryHandlers.delete(_id))
      if (getDataScope() === dataScope) commit('removeSearchHistoryEntryFromList', _id)
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  async removeAllSearchHistoryEntries({ commit, rootState, state }) {
    const dataScope = getDataScope()
    const scope = searchHistoryMarksScope(rootState.settings, dataScope)
    try {
      if (recordsSyncMarks(rootState.settings, scope)) {
        // Later than every search shown, also when the clock went back since
        const newest = state.searchHistoryEntries.reduce((at, entry) => Math.max(at, entry.lastUpdatedAt + 1), 0)
        await searchHistorySyncMarks.clear(scope, Math.max(Date.now(), newest))
      }
      await withDataScope(dataScope, () => DBSearchHistoryHandlers.deleteAll())
      if (getDataScope() === dataScope) commit('setSearchHistoryEntries', [])
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },
}

const mutations = {
  mergeLoadedSearchHistoryEntries(state, searchHistoryEntries) {
    // Sorted before it is published, instead of through the reactive proxy
    const entries = mergeSearchHistoryEntries(searchHistoryEntries, toRaw(state.searchHistoryEntries))
    sortSearchHistoryByLastUpdatedAt(entries)
    state.searchHistoryEntries = entries
  },

  setSearchHistoryEntries(state, searchHistoryEntries) {
    state.searchHistoryEntries = searchHistoryEntries.map(normalizeSearchHistoryEntry)
  },

  upsertSearchHistoryEntryToList(state, updatedSearchHistoryEntry) {
    updatedSearchHistoryEntry = normalizeSearchHistoryEntry(updatedSearchHistoryEntry)
    // Edit a raw copy and publish it once, instead of wrapping and shifting
    // every entry through the reactive proxy
    const entries = toRaw(state.searchHistoryEntries).filter((p) => {
      return p._id !== updatedSearchHistoryEntry._id
    })

    // A link save that waited for its title can finish after newer searches.
    const index = entries.findIndex(entry => entry.lastUpdatedAt <= updatedSearchHistoryEntry.lastUpdatedAt)
    entries.splice(index === -1 ? entries.length : index, 0, updatedSearchHistoryEntry)
    state.searchHistoryEntries = entries
  },

  removeSearchHistoryEntryFromList(state, _id) {
    state.searchHistoryEntries = toRaw(state.searchHistoryEntries).filter((searchHistoryEntry) => searchHistoryEntry._id !== _id)
  }
}

export default {
  state,
  getters,
  actions,
  mutations
}
