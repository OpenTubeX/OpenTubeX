import { toRaw } from 'vue'

import { isRssEpisodeDownload, refreshDownloadRecords } from '../helpers/downloadPlayback'
import {
  MEDIA_LOCK_PREFIX,
  findWatchedDownloadIds,
  getCleanupKinds,
  getDownloadHistoryId,
  isCleanupEnabled,
  newlyWatchedHistoryIds,
  watchedDownloadAction
} from '../helpers/watchedDownloads'
import { showToast } from '../helpers/utils'
import { ytDlp } from '../helpers/ytDlp'

/**
 * Downloads waiting to be removed, kept across restarts, as the download of a
 * video or episode that plays or still downloads when the app quits, or that
 * failed to be removed, is only removed on a later start. Each has a key of its own, so
 * windows that add and remove different downloads at once keep each other's.
 */
const PENDING_STORAGE_PREFIX = 'listenedEpisodeCleanupPending:'

/** @returns {number[]} */
function readPending() {
  try {
    return Object.keys(localStorage)
      .filter(key => key.startsWith(PENDING_STORAGE_PREFIX))
      .map(key => Number(key.slice(PENDING_STORAGE_PREFIX.length)))
      .filter(Number.isInteger)
  } catch {
    return []
  }
}

/**
 * @param {number} id
 * @param {boolean} pending
 */
function setPending(id, pending) {
  try {
    if (pending) localStorage.setItem(`${PENDING_STORAGE_PREFIX}${id}`, '1')
    else localStorage.removeItem(`${PENDING_STORAGE_PREFIX}${id}`)
  } catch (error) {
    console.warn('Could not save the episode downloads to remove', error)
  }
}

let started = false

/**
 * Removes the downloads of RSS episodes once they were listened to, and those
 * of videos and other media once they were watched, when their settings are
 * on. Only the window whose write marked the media as watched removes them, so
 * other windows and synced devices don't remove a download the viewer kept for
 * later. Downloads of media that a page shows wait until it leaves them, and
 * those that still download until they complete.
 * @param {import('vuex').Store} store
 * @param {{ global: { t: (key: string, params?: Record<string, unknown>) => string } }} i18n
 */
export function startWatchedDownloadCleanup(store, i18n) {
  if (started) return
  started = true

  /** @type {Set<number>} the downloads this window waits to remove */
  const waiting = new Set()
  /** @type {Set<number>} the downloads of watched media that still download */
  const downloading = new Set()
  /** @type {Set<number>} the downloads to try again once this window's attempt finished */
  const retries = new Set()

  /** @param {number} id */
  async function removeWhenUnused(id) {
    const remove = async () => {
      const download = (await refreshDownloadRecords(ytDlp, store, [id])).find(record => record.id === id)
      const historyId = download ? getDownloadHistoryId(download) : null
      if (historyId !== null) await store.dispatch('ensureHistoryEntries', [historyId])
      const action = watchedDownloadAction(download, store.getters.getHistoryCacheById[historyId], getCleanupKinds(store.getters))
      if (action === 'wait') {
        downloading.add(id)
        return
      }
      if (action === 'keep') {
        setPending(id, false)
        return
      }
      // Desktop systems move the file to their trash, from where it can come back
      const removed = await ytDlp.ytDlpRemoveDownload(id, false)
      if (!removed) {
        // Tried again on a later start, unless its files are gone already
        if (download.availability === 'missing') setPending(id, false)
        console.warn(`Could not remove the watched download ${id}`)
        return
      }
      setPending(id, false)
      store.commit('removeYtDlpDownload', id)
      // The history names the episode like its feed
      const title = store.getters.getHistoryCacheById[historyId]?.title || download.title
      showToast({
        message: isRssEpisodeDownload(download)
          ? i18n.global.t('Downloads.Removed Listened Episode', { title })
          : i18n.global.t('Downloads.Removed Watched Video', { title }),
        icon: ['fas', 'trash']
      })
    }

    if (waiting.has(id)) {
      retries.add(id)
      return
    }
    waiting.add(id)
    try {
      // Pages hold the media while they show it, also while it streams
      const record = store.getters.getYtDlpDownloads[id] ??
        (await refreshDownloadRecords(ytDlp, store, [id])).find(download => download.id === id)
      const historyId = record ? getDownloadHistoryId(record) : null
      await (navigator.locks && historyId !== null
        ? navigator.locks.request(`${MEDIA_LOCK_PREFIX}${historyId}`, { mode: 'exclusive' }, remove)
        : remove())
    } catch (error) {
      console.error(`Failed to remove the watched download ${id}`, error)
    } finally {
      waiting.delete(id)
    }
    // It may have completed while this window read its history entry
    if (store.getters.getYtDlpDownloads[id]?.status === 'completed' && downloading.delete(id)) removeWhenUnused(id)
    // Or the window was focused again while its removal failed
    else if (retries.delete(id) && readPending().includes(id)) removeWhenUnused(id)
  }

  /** @param {number[]} ids */
  function removeWatched(ids) {
    if (ids.length === 0) return
    for (const id of ids) setPending(id, true)
    ids.forEach(removeWhenUnused)
  }

  /** The entries before each history write, by its payload */
  const historyBefore = new WeakMap()
  store.subscribeAction({
    before: (action, state) => {
      // Marking the whole history as watched can write a single entry too
      if (action.type !== 'updateSubscriptionHistory' || !Array.isArray(action.payload?.records) ||
        action.payload.records.length !== 1 || action.payload.bulk === true ||
        !isCleanupEnabled(store.getters)) return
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
      removeWatched(findWatchedDownloadIds(store.getters.getYtDlpDownloads, watched, getCleanupKinds(store.getters)))
    },
    error: (action) => {
      historyBefore.delete(action.payload)
    }
  })

  store.subscribe(mutation => {
    if (mutation.type === 'upsertYtDlpDownload' && mutation.payload.status === 'completed' &&
      downloading.delete(mutation.payload.id)) removeWhenUnused(mutation.payload.id)
  })

  // The media that a window was still playing, downloading or removing when
  // the app quit, once the settings loaded
  store.watch((_, getters) => isCleanupEnabled(getters), enabled => {
    if (enabled) readPending().forEach(removeWhenUnused)
  }, { immediate: true })

  if (process.env.IS_ELECTRON) {
    // The desktop app only removes downloads for a focused window, so those
    // that completed while it was in the background are removed once it is back
    window.addEventListener('focus', () => {
      if (isCleanupEnabled(store.getters)) readPending().forEach(removeWhenUnused)
    })
  }
}
