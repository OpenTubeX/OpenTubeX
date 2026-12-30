import { UNFINISHED_DOWNLOAD_STATUSES } from './downloadStatuses.js'

/** Resolve queue shortcuts against current state without changing menu/button behavior. */
export function queueSwipeAction(actionId, videos, queue, { t, commit, add }) {
  if (!['addToQueue', 'playNext'].includes(actionId) || videos.length === 0) return null
  const matchesVideo = (item, video) => item.videoId === video.videoId &&
    (item.route?.query?.downloadId ?? null) === (video.route?.query?.downloadId ?? null) &&
    (item.route?.query?.downloadFilePath ?? null) === (video.route?.query?.downloadFilePath ?? null)
  const matches = item => videos.some(video => matchesVideo(item, video))
  const queued = queue.filter(matches)
  const remove = actionId === 'playNext' ? matches(queue[0] ?? {}) : queued.length > 0
  return {
    label: remove ? t('Video.Remove from Queue', { title: videos[0].title }) : actionId === 'playNext' ? t('Video.Play Next') : t('Video.Add to Queue'),
    icon: ['fas', remove ? 'trash' : actionId === 'playNext' ? 'play-next' : 'add-to-queue'],
    undo: remove,
    run: () => {
      if (remove) {
        for (const item of queued) commit('removeVideoFromWatchQueue', item.queueItemId)
      } else if (actionId === 'playNext' && queued.length > 0) {
        const ordered = videos.flatMap(video => {
          const existing = queued.filter(item => matchesVideo(item, video))
          if (existing.length > 0) return existing
          const queueItemId = crypto.randomUUID()
          commit('addVideoToWatchQueue', { video, queueItemId })
          return [{ queueItemId }]
        })
        let targetQueueItemId = queue[0].queueItemId
        for (const item of ordered.toReversed()) {
          commit('moveVideoInWatchQueue', { queueItemId: item.queueItemId, targetQueueItemId })
          targetQueueItemId = item.queueItemId
        }
      } else {
        return add(actionId === 'playNext')
      }
    }
  }
}

/**
 * @param {Record<string, object>} downloads
 * @param {string} videoId
 * @param {string} [externalUrl] the address of media from another site, whose downloads have no video ID
 */
export function findSwipeDownload(downloads, videoId, externalUrl) {
  // A playlist download owns multiple files; a feed gesture must never delete
  // the entire playlist because one of its videos happens to match.
  return Object.values(downloads)
    .filter(download => download.videoId === videoId && !download.playlistId &&
      (externalUrl === undefined || download.retryPayload?.externalUrl === externalUrl) &&
      (UNFINISHED_DOWNLOAD_STATUSES.has(download.status) ||
        (download.status === 'completed' && download.destination && download.availability !== 'missing')))
    .sort((a, b) => Number(UNFINISHED_DOWNLOAD_STATUSES.has(b.status)) - Number(UNFINISHED_DOWNLOAD_STATUSES.has(a.status)) || b.id - a.id)[0]
}

export function downloadSwipeAction(download, { t, cancel, remove }) {
  if (!download) return null
  const active = UNFINISHED_DOWNLOAD_STATUSES.has(download.status)
  // Files that the app didn't download can't be removed here
  if (!active && (download.imported === true || !download.destination || download.availability === 'missing')) return null
  return {
    label: active ? t('Downloads.Cancel Download') : t('Downloads.Remove File'),
    icon: ['fas', active ? 'xmark' : 'trash'],
    undo: true,
    run: () => active ? cancel(download) : remove(download),
  }
}
