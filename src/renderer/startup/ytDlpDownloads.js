import { ytDlp } from '../helpers/ytDlp'
import { keepAutomaticDownloadRemoved, releaseAutomaticDownloadSchedule } from '../helpers/automaticDownloads'
import { recordNotification, removeDownloadNotifications, withThumbnail } from '../helpers/notificationHistory'
import { getDownloadTarget } from '../../notificationHistory'
import { showToast } from '../helpers/utils'
import { consumeYtDlpDownloadEvents } from './ytDlpDownloadEvents'
import { startWatchedDownloadCleanup } from './watchedDownloadCleanup'

let started = false

/**
 * Attaches yt-dlp download listeners and loads the existing download list once.
 * @param {import('vuex').Store} store
 * @param {{ global: { t: (key: string, params?: Record<string, unknown>) => string } }} i18n
 */
export function startYtDlpDownloads(store, i18n) {
  if (started) return
  started = true

  const removedDownloadIds = new Set()

  // Every running download reports its progress twice per second, each at its
  // own time. Progress waits briefly, so the reports of several downloads
  // update the lists built from all downloads together instead of one by one.
  // Other changes, such as a download finishing, show at once.
  const DOWNLOAD_PROGRESS_BATCH_MS = 200
  /** @type {Map<number, object>} */
  const pendingDownloadProgress = new Map()
  let downloadProgressTimer = null

  function flushDownloadProgress() {
    clearTimeout(downloadProgressTimer)
    downloadProgressTimer = null
    const downloads = store.getters.getYtDlpDownloads
    for (const download of pendingDownloadProgress.values()) {
      // A refresh can have stored a newer status meanwhile.
      if (downloads[download.id]?.status === download.status) store.commit('upsertYtDlpDownload', download)
    }
    pendingDownloadProgress.clear()
  }

  const handleStatus = (download) => {
    const previous = pendingDownloadProgress.get(download.id) ?? store.getters.getYtDlpDownloads[download.id]
    // Only running downloads report progress. Queue moves and other changes
    // keep their status too, but show at once.
    if (download.status === 'downloading' && previous?.status === 'downloading' && previous.files?.length === download.files?.length) {
      pendingDownloadProgress.set(download.id, download)
      downloadProgressTimer ??= setTimeout(flushDownloadProgress, DOWNLOAD_PROGRESS_BATCH_MS)
    } else {
      pendingDownloadProgress.delete(download.id)
      store.commit('upsertYtDlpDownload', download)
    }
    releaseAutomaticDownloadSchedule(download)
    // Android keeps the news of a failure that a feed refresh retries on its own, which isn't announced again.
    if (previous?.status === 'failed' && ['queued', 'paused'].includes(download.status) && download.failureNotified !== true) {
      removeDownloadNotifications([download.id])
    }

    if ((download.status === 'completed' || download.status === 'failed') && download.automatic !== true && download.imported !== true) {
      const completed = download.status === 'completed'
      const message = completed
        ? i18n.global.t('Downloads.Download Complete Template', { title: download.title })
        : download.errorMessage === 'ENOENT'
          ? i18n.global.t('Downloads.yt-dlp Not Found')
          : i18n.global.t('Downloads.Download Failed Template', { title: download.title })
      showToast({ message, icon: completed ? ['fas', 'download'] : ['fas', 'circle-exclamation'] })
      // The desktop app's main process and Android keep these in the bell, also without this page.
      if (process.env.IS_IOS) {
        recordNotification({
          ...getDownloadTarget(completed ? 'completed' : 'failed', download.videoId, download.id, download.mode),
          title: completed ? i18n.global.t('Downloads.Download Complete') : i18n.global.t('Downloads.Download Failed'),
          body: message,
          ...(typeof download.videoId === 'string' && download.videoId ? withThumbnail(download.videoId) : {})
        })
      }
    }
  }

  const handleRemoved = (ids) => {
    // Their entries lead nowhere now, and a retried download has a new ID.
    removeDownloadNotifications(ids)
    for (const id of ids) {
      removedDownloadIds.add(id)
      pendingDownloadProgress.delete(id)
      keepAutomaticDownloadRemoved(store.getters.getYtDlpDownloads[id])
      store.commit('removeYtDlpDownload', id)
    }
  }

  consumeYtDlpDownloadEvents({
    downloadStatus: handleStatus,
    downloadsRemoved: result => handleRemoved(result.ids),
  })

  ytDlp.ytDlpListDownloads().then(downloads => {
    for (const download of downloads) {
      if (!removedDownloadIds.has(download.id)) store.commit('upsertYtDlpDownload', download)
    }
    store.commit('setYtDlpDownloadsLoaded')
  }).catch(error => {
    console.warn('Could not load download history', error)
    store.commit('setYtDlpDownloadsLoadFailed')
  })
  startWatchedDownloadCleanup(store, i18n)
}
