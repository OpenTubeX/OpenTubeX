import { markRaw } from 'vue'

import {
  AI_SLOP_LIST_MAX_AGE_MS,
  AI_SLOP_LIST_URLS,
  isOnAiSlopList,
  loadCachedAiSlopList,
  parseAiSlopList,
  removeCachedAiSlopList,
  saveCachedAiSlopList
} from '../../helpers/aiSlopList'
import { fetchWithTimeout } from '../../helpers/utils'
import { isAppHidden } from '../../helpers/appVisibility'

const EMPTY_SET = markRaw(new Set())

/** @type {Promise<void> | null} */
let pendingLoad = null
let refreshListenersAdded = false
let refreshAfterPendingLoad = false
// Counts how often the lists were cleared, so that a read from before that is dropped
let clears = 0

const state = {
  aiSlopBlockedChannels: EMPTY_SET,
  aiSlopWarnedChannels: EMPTY_SET,
  aiSlopListFetchedAt: null,
  aiSlopListLoadFailed: false,
}

const getters = {
  /** The channels to hide */
  getAiSlopBlockedChannels(state, _getters, _rootState, rootGetters) {
    return rootGetters.getUseAiSlopList && !rootGetters.getLabelAiSlopInsteadOfHiding
      ? state.aiSlopBlockedChannels
      : EMPTY_SET
  },

  /** Whether to label a video or channel. The blocklist is too large to merge the lists into one set. */
  getIsAiSlopLabeled(state, _getters, _rootState, rootGetters) {
    if (!rootGetters.getUseAiSlopList) return () => false

    const lists = rootGetters.getLabelAiSlopInsteadOfHiding
      ? [state.aiSlopBlockedChannels, state.aiSlopWarnedChannels]
      : [state.aiSlopWarnedChannels]
    return video => lists.some(list => isOnAiSlopList(list, video))
  },

  getAiSlopLabeledCount(state, _getters, _rootState, rootGetters) {
    if (!rootGetters.getUseAiSlopList) return 0

    const { aiSlopBlockedChannels: blocked, aiSlopWarnedChannels: warned } = state
    if (!rootGetters.getLabelAiSlopInsteadOfHiding) return warned.size

    let count = blocked.size
    for (const id of warned) {
      if (!blocked.has(id)) count++
    }
    return count
  },

  getAiSlopListFetchedAt(state) {
    return state.aiSlopListFetchedAt
  },

  getAiSlopListLoadFailed(state) {
    return state.aiSlopListLoadFailed
  },
}

/**
 * @param {string} url
 */
async function fetchList(url) {
  const response = await fetchWithTimeout(30_000, url, { cache: 'no-cache', credentials: 'omit' })

  if (!response.ok) {
    throw new Error(`${url} returned HTTP ${response.status}`)
  }

  return parseAiSlopList(await response.text())
}

const actions = {
  loadAiSlopList({ commit, dispatch, state, rootGetters }) {
    if (!refreshListenersAdded) {
      refreshListenersAdded = true
      // Retry a failed download, and refresh an outdated list, when the app
      // comes back online or into view. Fresh lists return without a request.
      const refresh = () => {
        if (!rootGetters.getUseAiSlopList || isAppHidden()) return
        // A download that started before the connection came back may still fail
        if (pendingLoad) {
          refreshAfterPendingLoad = true
        } else {
          dispatch('loadAiSlopList')
        }
      }
      window.addEventListener('online', refresh)
      document.addEventListener('visibilitychange', refresh)
    }

    const isFresh = () => state.aiSlopListFetchedAt !== null && Date.now() - state.aiSlopListFetchedAt < AI_SLOP_LIST_MAX_AGE_MS

    if (pendingLoad || isFresh()) {
      return pendingLoad
    }

    pendingLoad = (async () => {
      try {
        if (state.aiSlopListFetchedAt === null) {
          const clearsBefore = clears
          const cached = await loadCachedAiSlopList()
          // The list may have been disabled while it was read
          if (!rootGetters.getUseAiSlopList) return
          if (cached && clears === clearsBefore) commit('setAiSlopListEntries', cached)
          if (isFresh()) return
        }

        const [blocked, warned] = await Promise.all([
          fetchList(AI_SLOP_LIST_URLS.blocked),
          fetchList(AI_SLOP_LIST_URLS.warned),
        ])
        // The list may have been disabled while it was downloading
        if (!rootGetters.getUseAiSlopList) {
          return
        }

        const lists = { fetchedAt: Date.now(), blocked, warned }

        commit('setAiSlopListEntries', lists)
        saveCachedAiSlopList(lists)
      } catch (error) {
        console.error('Failed to download the AiSList channel lists', error)
        commit('setAiSlopListLoadFailed', true)
      } finally {
        pendingLoad = null
        if (refreshAfterPendingLoad) {
          refreshAfterPendingLoad = false
          // A hidden app retries once it is shown again.
          if (rootGetters.getUseAiSlopList && !isAppHidden()) dispatch('loadAiSlopList')
        }
      }
    })()

    return pendingLoad
  },

  clearAiSlopList({ commit }) {
    clears++
    removeCachedAiSlopList()
    commit('setAiSlopListEntries', { fetchedAt: null, blocked: [], warned: [] })
  },
}

const mutations = {
  setAiSlopListEntries(state, { fetchedAt, blocked, warned }) {
    state.aiSlopBlockedChannels = blocked.length === 0 ? EMPTY_SET : markRaw(new Set(blocked))
    state.aiSlopWarnedChannels = warned.length === 0 ? EMPTY_SET : markRaw(new Set(warned))
    state.aiSlopListFetchedAt = fetchedAt
    state.aiSlopListLoadFailed = false
  },

  setAiSlopListLoadFailed(state, value) {
    state.aiSlopListLoadFailed = value
  },
}

export default {
  state,
  getters,
  actions,
  mutations
}
