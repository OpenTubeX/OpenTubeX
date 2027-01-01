// @ts-check

/** The statuses of downloads that can still complete */
export const UNFINISHED_DOWNLOAD_STATUSES = new Set(['queued', 'preparing', 'downloading', 'processing', 'pausing', 'paused'])

/** Whether files of the download can be shared, opened or removed. @param {any} download */
export function hasDownloadFiles(download) {
  return (download.status === 'completed' || (Boolean(process.env.IS_CAPACITOR) && download.status === 'failed')) &&
    Boolean(download.destination) && download.availability !== 'missing'
}

/** Files that the app didn't download are the user's own, so the list only forgets them. @param {any} download */
export const canRemoveDownloadFiles = download => hasDownloadFiles(download) && download.imported !== true
