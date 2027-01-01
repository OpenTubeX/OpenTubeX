import store from '../store/index'
import { refreshDownloadRecords } from './downloadPlayback'
import { canRemoveDownloadFiles } from './downloadStatuses'
import { ytDlp } from './ytDlp'

// Each batch saves the download history once, and the list shows its removals when it is done.
const REMOVAL_BATCH_SIZE = 50

/**
 * What to ask before removing the files of downloads. Those without files that can be removed stay.
 * @param {any[]} downloads
 * @param {boolean} hasTrash whether the user can choose the trash instead of deleting permanently
 * @param {(key: string, ...parameters: any[]) => string} t
 */
export function downloadRemovalQuestion(downloads, hasTrash, t) {
  const removable = downloads.filter(canRemoveDownloadFiles)
  const count = removable.length
  const title = removable[0]?.title
  const messages = count > 1
    ? [hasTrash ? t('Downloads.Remove Files Choice') : t('Downloads.Remove Files Permanently Warning')]
    : [hasTrash ? t('Downloads.Remove File Choice', { title }) : t('Downloads.Remove File Permanently Warning', { title })]
  if (count < downloads.length) messages.push(t('Downloads.Downloads Without Removable Files Stay'))
  return {
    ids: removable.map(({ id }) => id),
    title: count > 1 ? t('Downloads.Remove Files Confirmation', { count }, count) : t('Downloads.Remove File Confirmation'),
    messages,
    action: count > 1 ? t('Downloads.Remove Files') : t('Downloads.Remove File'),
  }
}

/**
 * Removes the files of downloads, which then leave the list. One that fails doesn't keep the others.
 * @param {number[]} ids
 * @param {boolean} permanent whether to skip the trash, which Android and iOS don't have
 * @param {(key: string) => string} t
 * @returns {Promise<string | null>} what went wrong, for the user
 */
export async function removeDownloads(ids, permanent, t) {
  const failed = []
  for (let start = 0; start < ids.length; start += REMOVAL_BATCH_SIZE) {
    const batch = ids.slice(start, start + REMOVAL_BATCH_SIZE)
    const removed = new Set()
    try {
      for (const id of await ytDlp.ytDlpRemoveDownloads(batch, permanent)) removed.add(id)
    } catch (error) {
      console.error('Could not remove downloads', error)
    }
    for (const id of batch) {
      if (removed.has(id)) store.commit('removeYtDlpDownload', id)
      else failed.push(id)
    }
  }
  if (failed.length === 0) return null
  try {
    const filesRemain = (await refreshDownloadRecords(ytDlp, store, failed))
      .some(record => failed.includes(record.id) && ['available', 'partial'].includes(record.availability))
    if (!filesRemain) return t('Downloads.File Not Found')
  } catch (error) {
    console.error('Could not check the files of downloads', error)
  }
  return ids.length > 1 ? t('Downloads.Remove Files Failed') : t('Downloads.Remove File Failed')
}
