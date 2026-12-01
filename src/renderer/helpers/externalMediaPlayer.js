import store from '../store/index'
import { canMarkHistoryEntryAsWatched } from '../../history.js'
import { openInExternalPlayer } from './utils'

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
  const history = store.getters.getHistoryCacheById[video.videoId]
  const saveProgress = ['auto', 'semi-auto'].includes(store.getters.getWatchedProgressSavingMode)
  const live = video.isLive === true
  const opened = await openInExternalPlayer({
    url: video.videoId,
    startTime: saveProgress && !live ? history?.watchProgress ?? 0 : 0,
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
