import store from '../store/index'
import { canMarkHistoryEntryAsWatched } from '../../history.js'
import { getLocalFileId } from '../../localFiles.js'
import { localFiles } from '../platform/localFiles'
import { isExternalMediaHistoryId } from './externalMediaHistory'
import { getLocalFilePosition, markLocalFilePlayed } from './localFiles'
import { openInExternalPlayer } from './utils'

const savesProgress = () => ['auto', 'semi-auto'].includes(store.getters.getWatchedProgressSavingMode)

/**
 * Files of this device never join the history, so they resume from the recent files.
 * @param {string} id
 * @param {string} url
 * @param {boolean} incognito
 */
async function openLocalFileInExternalPlayer(id, url, incognito) {
  const file = await localFiles.open(id)
  const resumes = file !== null && savesProgress()
  const opened = await openInExternalPlayer({
    url,
    startTime: resumes ? getLocalFilePosition(file) ?? 0 : 0,
    playbackRate: store.getters.getDefaultPlayback,
  })
  if (opened && file !== null) markLocalFilePlayed(file, incognito)
  return opened
}

/**
 * Opens media from another site in the external player where its saved
 * progress left off. Like YouTube videos, it counts as watched once the
 * player has started.
 * @param {{ videoId: string, isLive?: boolean } & Record<string, unknown>} video
 *   a history record of the media, which is keyed by its address
 * @param {boolean} incognito whether it opens from an incognito tab, which saves nothing
 * @returns {Promise<boolean>} whether the player started
 */
export async function openExternalMediaInExternalPlayer(video, incognito) {
  const localFileId = getLocalFileId(video.videoId)
  if (localFileId !== null) return await openLocalFileInExternalPlayer(localFileId, video.videoId, incognito)
  await store.dispatch('ensureHistoryEntries', [video.videoId])
  const history = store.getters.getHistoryCacheById[video.videoId]
  const live = video.isLive === true
  const opened = await openInExternalPlayer({
    url: video.videoId,
    startTime: savesProgress() && !live ? history?.watchProgress ?? 0 : 0,
    playbackRate: live ? null : store.getters.getDefaultPlayback,
  })
  if (opened && store.getters.getRememberHistory && !incognito && canMarkHistoryEntryAsWatched(video)) {
    store.dispatch('updateHistory', {
      published: 0,
      description: '',
      lengthSeconds: 0,
      isLive: false,
      isUpcoming: false,
      ...video,
      ...history,
      watchProgress: history?.watchProgress ?? 0,
      isWatched: true,
      timeWatched: history?.timeWatched ?? Date.now(),
      type: 'video',
    })
  }
  return opened
}

/** @param {MouseEvent} event */
export function isPlainLeftClick(event) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

/**
 * Whether a watch queue item is media from another site that the external
 * player can open.
 * @param {{ videoId: string, route?: { path?: string } } | undefined} item a watch queue item
 */
export function canOpenQueuedMediaInExternalPlayer(item) {
  return process.env.IS_ELECTRON && store.getters.getExternalPlayer !== '' &&
    item?.route?.path === '/external-media' && isExternalMediaHistoryId(item.videoId)
}

/**
 * Like YouTube videos, queued media from other sites opens in the external
 * player when that is the default viewing mode.
 * @param {{ videoId: string, route?: { path?: string } } | undefined} item a watch queue item
 */
export function queuedMediaOpensInExternalPlayer(item) {
  return store.getters.getDefaultViewingMode === 'external_player' && canOpenQueuedMediaInExternalPlayer(item)
}

/**
 * @param {{ videoId: string } & Record<string, unknown>} item a watch queue item
 * @param {boolean} incognito
 * @returns {Promise<boolean>} whether the player started
 */
export function openQueuedItemInExternalPlayer(item, incognito) {
  const { videoId, title, author, authorId, thumbnail, lengthSeconds, isLive } = item
  return openExternalMediaInExternalPlayer({ videoId, title, author, authorId, thumbnail, lengthSeconds, isLive }, incognito)
}

/**
 * Opens queued media from another site in the external player instead of
 * following its link. Run it before the link navigates.
 * @param {{ videoId: string } & Record<string, unknown>} item a watch queue item
 * @param {MouseEvent} event the click or middle click on its link
 * @param {boolean} incognito
 * @returns {Promise<boolean>} whether it played, so that it leaves the queue,
 *   which only a plain left click does
 */
export async function openQueuedMediaInExternalPlayer(item, event, incognito) {
  event.preventDefault()
  const plainLeftClick = isPlainLeftClick(event)
  return await openQueuedItemInExternalPlayer(item, incognito) && plainLeftClick
}
