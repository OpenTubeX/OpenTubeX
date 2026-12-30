import { DBWatchStatsHandlers, getDataScope } from '../../../datastores/handlers/index'

import { createWatchStatsReset, replacedWatchStatsDays, savedWatchStatsReset, syncedWatchStatsAvailable, syncedWatchStatsImports } from '../../helpers/sync-watch-stats'
import { addChannelWatchTime, channelWatchDaysFromRecords, normalizeWatchTimeSource } from '../../helpers/watchStatsChannels'
import { channelsWithoutSyncedImports, daysWithoutSyncedImports } from '../../helpers/watchStatsImports'

const state = {
  watchSecondsByDate: {},
  /** @type {Record<string, import('../../helpers/watchStatsChannels').ChannelWatchTime[]>} */
  watchChannelsByDate: {},
  // The days that backups added watch time to
  importedWatchStats: [],
  watchStatsLoaded: false,
  syncedWatchStats: [],
  hasHistoricalWatchTimeEstimate: false,
  historicalWatchTimePlaybackSpeed: null,
  // When the statistics were last cleared in this window, which its views watch
  watchStatsResetAt: 0
}

const getters = {
  // Separate profiles reset their own statistics.
  getActiveWatchStatsReset(_state, _getters, rootState, rootGetters) {
    return savedWatchStatsReset(rootState.settings, rootGetters.getActiveDataScope ?? null)
  },

  getSyncedWatchStatsImports(state, getters, rootState) {
    return state.importedWatchStats.length > 0 && syncedWatchStatsAvailable(getters)
      ? syncedWatchStatsImports(state.importedWatchStats, state.syncedWatchStats, rootState.settings.syncServerDeviceId, getters.getActiveWatchStatsReset)
      : new Map()
  },

  /** Everything saved on this device, including imported time that another synced device counts */
  getSavedWatchSecondsByDate(state) {
    return state.watchSecondsByDate
  },

  /** This device's watch time. Imported time that another synced device counts belongs to that one. */
  getWatchSecondsByDate(state, getters) {
    return daysWithoutSyncedImports(state.watchSecondsByDate, getters.getSyncedWatchStatsImports)
  },

  getWatchChannelsByDate(state, getters) {
    return channelsWithoutSyncedImports(state.watchChannelsByDate, getters.getSyncedWatchStatsImports)
  },

  /** This device's days after replacing a synced one. Only then do its larger totals include imported time. */
  getWatchSecondsAfterReplacing(state, getters, rootState) {
    return (deviceId, overlap) => replacedWatchStatsDays(state.syncedWatchStats, rootState.settings.syncServerDeviceId, deviceId, overlap, {
      days: state.watchSecondsByDate,
      imports: state.importedWatchStats,
      reset: getters.getActiveWatchStatsReset,
    })
  },

  getSyncedWatchStats(state) {
    return state.syncedWatchStats
  },

  getHasHistoricalWatchTimeEstimate(state) {
    return state.hasHistoricalWatchTimeEstimate
  },

  getHistoricalWatchTimePlaybackSpeed(state) {
    return state.historicalWatchTimePlaybackSpeed
  },

  getWatchStatsResetAt(state) {
    return state.watchStatsResetAt
  }
}

const actions = {
  async grabWatchStats({ commit }) {
    try {
      const scope = getDataScope()
      const hasHistoricalEstimate = await DBWatchStatsHandlers.migrateHistory()
      const [records, historicalAdjustment] = await Promise.all([
        DBWatchStatsHandlers.find(),
        DBWatchStatsHandlers.getHistoricalAdjustment(),
      ])
      // A switch to another profile's data started meanwhile.
      if (scope !== getDataScope()) return
      commit('setWatchStats', records)
      commit('setHasHistoricalWatchTimeEstimate', hasHistoricalEstimate)
      commit('setHistoricalWatchTimePlaybackSpeed', historicalAdjustment?.defaultSpeed ?? null)
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  /**
   * @param {{ commit: Function }} context
   * @param {{ date: string, seconds: number, source?: import('../../helpers/watchStatsChannels').WatchTimeSource | null }} payload
   *   Zero seconds only mark the source's video as completed.
   */
  async recordWatchTime({ commit }, { date, seconds, source = null }) {
    source = normalizeWatchTimeSource(source)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(seconds) || seconds < 0 ||
      (seconds === 0 && !source?.completed)) {
      return
    }

    try {
      await DBWatchStatsHandlers.addWatchTime(date, seconds, source)
      commit('addWatchTime', { date, seconds, source })
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  async clearWatchStats({ commit, dispatch, rootState, state }) {
    try {
      // A separate profile's statistics have their own reset.
      const scope = getDataScope()
      const previous = savedWatchStatsReset(rootState.settings, scope)
      // Windows order clears by this time, so it grows even when the clock moved back
      const at = Math.max(Date.now(), (previous?.at ?? 0) + 1)
      const reset = createWatchStatsReset(state.syncedWatchStats, rootState.settings.syncServerDeviceId, at)
      await dispatch('updateWatchStatsReset', { scope, reset })
      // Confirm this marker persisted, not just that the write did not fail: a newer
      // write can supersede it. A failed save must not lose local history.
      if (savedWatchStatsReset(rootState.settings, scope)?.id !== reset.id) return false
      try {
        await DBWatchStatsHandlers.deleteAll(reset.at)
      } catch (error) {
        // Another window may have saved a newer reset meanwhile.
        await dispatch('updateWatchStatsReset', { scope, reset: previous, replacingId: reset.id })
        throw error
      }
      commit('resetWatchStats', reset.at)
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  async adjustHistoricalWatchTime({ commit }, { defaultSpeed, channelPlaybackSpeeds }) {
    try {
      const result = await DBWatchStatsHandlers.adjustHistoricalWatchTime(
        defaultSpeed,
        channelPlaybackSpeeds
      )
      commit('setWatchStats', result.records)
      commit('setHistoricalWatchTimePlaybackSpeed', result.defaultSpeed)
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  }
}

const mutations = {
  setWatchStats(state, records) {
    state.watchSecondsByDate = Object.fromEntries(
      records.map(({ date, seconds }) => [date, seconds])
    )
    state.watchChannelsByDate = channelWatchDaysFromRecords(records)
    state.importedWatchStats = records.flatMap(({ date, imports }) => imports ? [{ date, imports }] : [])
    state.watchStatsLoaded = true
  },

  setSyncedWatchStats(state, devices) {
    state.syncedWatchStats = devices
  },

  addWatchTime(state, { date, seconds, source = null }) {
    // Like the datastore, only completing a video does not start a day.
    if (seconds > 0 || Object.hasOwn(state.watchSecondsByDate, date)) {
      state.watchSecondsByDate[date] = (state.watchSecondsByDate[date] ?? 0) + seconds
    }
    if (source && Object.hasOwn(state.watchSecondsByDate, date)) {
      state.watchChannelsByDate[date] = addChannelWatchTime(state.watchChannelsByDate[date], seconds, source)
    }
  },

  setHasHistoricalWatchTimeEstimate(state, value) {
    state.hasHistoricalWatchTimeEstimate = value
  },

  setHistoricalWatchTimePlaybackSpeed(state, value) {
    state.historicalWatchTimePlaybackSpeed = value
  },

  /** Until the statistics of the profile switched to load */
  clearWatchStats(state) {
    state.watchSecondsByDate = {}
    state.watchChannelsByDate = {}
    state.importedWatchStats = []
    state.watchStatsLoaded = false
    state.hasHistoricalWatchTimeEstimate = false
    state.historicalWatchTimePlaybackSpeed = null
  },

  resetWatchStats(state, resetAt) {
    state.watchSecondsByDate = {}
    state.watchChannelsByDate = {}
    state.importedWatchStats = []
    state.hasHistoricalWatchTimeEstimate = false
    state.historicalWatchTimePlaybackSpeed = null
    state.watchStatsResetAt = resetAt
  }
}

export default {
  state,
  getters,
  actions,
  mutations
}
