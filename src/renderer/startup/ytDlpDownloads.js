import { ytDlp } from '../helpers/ytDlp'
import { releaseAutomaticDownloadSchedule } from '../helpers/automaticDownloads'
import { recordNotification, removeDownloadNotifications, withThumbnail } from '../helpers/notificationHistory'
import { getDownloadTarget } from '../../notificationHistory'
import { showToast } from '../helpers/utils'
import { consumeYtDlpDownloadEvents, isBufferingYtDlpDownloadEvents } from './ytDlpDownloadEvents'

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

  const handleStatus = (download) => {
    store.commit('upsertYtDlpDownload', download)
    releaseAutomaticDownloadSchedule(download)

    if ((download.status === 'completed' || download.status === 'failed') && download.automatic !== true) {
      const completed = download.status === 'completed'
      const message = completed
        ? i18n.global.t('Downloads.Download Complete Template', { title: download.title })
        : download.errorMessage === 'ENOENT'
          ? i18n.global.t('Downloads.yt-dlp Not Found')
          : i18n.global.t('Downloads.Download Failed Template', { title: download.title })
      showToast({ message, icon: completed ? ['fas', 'download'] : ['fas', 'circle-exclamation'] })
      // The desktop app's main process keeps these in the bell, once for every tab.
      if (process.env.IS_CAPACITOR) {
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
      store.commit('removeYtDlpDownload', id)
    }
  }

  if (isBufferingYtDlpDownloadEvents()) {
    consumeYtDlpDownloadEvents({
      downloadStatus: handleStatus,
      downloadsRemoved: result => handleRemoved(result.ids),
    })
  } else {
    ytDlp.handleYtDlpDownloadStatus(handleStatus)
    ytDlp.handleYtDlpDownloadsRemoved(handleRemoved)
  }

  ytDlp.ytDlpListDownloads().then(downloads => {
    for (const download of downloads) {
      if (!removedDownloadIds.has(download.id)) store.commit('upsertYtDlpDownload', download)
    }
    store.commit('setYtDlpDownloadsLoaded')
  }).catch(error => console.warn('Could not load download history', error))
}
