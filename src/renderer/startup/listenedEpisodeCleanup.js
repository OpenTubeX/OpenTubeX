import { toRaw } from 'vue'

import { refreshDownloadRecords } from '../helpers/downloadPlayback'
import { getExternalMediaHistoryId } from '../helpers/externalMediaHistory'
import {
  canRemoveListenedEpisode,
  DOWNLOAD_FILE_LOCK_PREFIX,
  findEpisodeDownloadIds,
  isListenedEpisodeCleanupEnabled,
  newlyWatchedHistoryIds
} from '../helpers/listenedEpisodeDownloads'
import { showToast } from '../helpers/utils'
import { ytDlp } from '../helpers/ytDlp'

/**
 * Downloads waiting to be removed, kept across restarts, as a file that
 * plays when the app quits is only removed on the next start
 */
const PENDING_STORAGE_KEY = 'listenedEpisodeCleanupPending'

/** @returns {number[]} */
function readPending() {
  try {
    const ids = JSON.parse(localStorage.getItem(PENDING_STORAGE_KEY) ?? '[]')
    return Array.isArray(ids) ? ids.filter(Number.isInteger) : []
  } catch {
    return []
  }
}

/** @param {(ids: number[]) => number[]} update */
function updatePending(update) {
  try {
    const ids = [...new Set(update(readPending()))]
    if (ids.length === 0) localStorage.removeItem(PENDING_STORAGE_KEY)
    else localStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify(ids))
  } catch (error) {
    console.warn('Could not save the episode downloads to remove', error)
  }
}

let started = false

/**
 * Removes the downloads of RSS episodes once they were listened to, when the
 * setting is on. Only the window whose write marked the episode as watched
 * removes them, so other windows and synced devices don't remove a download
 * the viewer kept for later. Downloads that play wait until they stop.
 * @param {import('vuex').Store} store
 * @param {{ global: { t: (key: string, params?: Record<string, unknown>) => string } }} i18n
 */
export function startListenedEpisodeCleanup(store, i18n) {
  if (started) return
  started = true

  /** @type {Set<number>} the downloads this window waits to remove */
  const waiting = new Set()

  /** @param {number} id */
  async function removeWhenUnused(id) {
    const remove = async () => {
      const download = (await refreshDownloadRecords(ytDlp, store)).find(record => record.id === id)
      const historyId = download ? getExternalMediaHistoryId(download.retryPayload?.externalUrl) : null
      if (historyId !== null) await store.dispatch('ensureHistoryEntries', [historyId])
      if (!canRemoveListenedEpisode(download, store.getters.getHistoryCacheById[historyId], isListenedEpisodeCleanupEnabled(store.getters))) {
        updatePending(ids => ids.filter(pending => pending !== id))
        return
      }
      // Desktop systems move the file to their trash, from where it can come back
      const removed = await ytDlp.ytDlpRemoveDownload(id, false)
      updatePending(ids => ids.filter(pending => pending !== id))
      if (!removed) {
        console.warn(`Could not remove the listened episode download ${id}`)
        return
      }
      store.commit('removeYtDlpDownload', id)
      showToast({
        // The history names the episode like its feed
        message: i18n.global.t('Downloads.Removed Listened Episode', { title: store.getters.getHistoryCacheById[historyId]?.title || download.title }),
        icon: ['fas', 'trash']
      })
    }

    if (waiting.has(id)) return
    waiting.add(id)
    try {
      await (navigator.locks
        ? navigator.locks.request(`${DOWNLOAD_FILE_LOCK_PREFIX}${id}`, { mode: 'exclusive' }, remove)
        : remove())
    } catch (error) {
      console.error(`Failed to remove the listened episode download ${id}`, error)
    } finally {
      waiting.delete(id)
    }
  }

  /** @param {number[]} ids */
  function removeListened(ids) {
    if (ids.length === 0) return
    updatePending(pending => [...pending, ...ids])
    ids.forEach(removeWhenUnused)
  }

  /** The entries before each history write, by its payload */
  const historyBefore = new WeakMap()
  store.subscribeAction({
    before: (action, state) => {
      if (action.type !== 'updateSubscriptionHistory' || !Array.isArray(action.payload?.records) ||
        action.payload.records.length !== 1 || !isListenedEpisodeCleanupEnabled(store.getters)) return
      const cache = toRaw(state.history.historyCacheById)
      historyBefore.set(action.payload, Object.fromEntries(action.payload.records.map(record => {
        const entry = cache[record.videoId]
        return [record.videoId, entry ? { ...toRaw(entry) } : undefined]
      })))
    },
    after: (action, state) => {
      const before = historyBefore.get(action.payload)
      if (!before) return
      historyBefore.delete(action.payload)
      const watched = newlyWatchedHistoryIds(Object.keys(before), before, toRaw(state.history.historyCacheById))
      removeListened(findEpisodeDownloadIds(store.getters.getYtDlpDownloads, watched))
    },
    error: (action) => {
      historyBefore.delete(action.payload)
    }
  })

  // The episodes that a window was still playing or removing when the app quit,
  // once the settings loaded
  store.watch((_, getters) => isListenedEpisodeCleanupEnabled(getters), enabled => {
    if (enabled) readPending().forEach(removeWhenUnused)
  }, { immediate: true })
}
