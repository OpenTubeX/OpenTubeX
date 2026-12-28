// @ts-check
import { isHistoryEntryWatched } from '../../renderer/helpers/history'
import store from '../../renderer/store/index'

/** How far the profile watched a video. @param {string} videoId */
export function getHistoryProgress(videoId) {
  const entry = store.getters.getHistoryCacheById[videoId]
  return { watched: isHistoryEntryWatched(entry), seconds: Number(entry?.watchProgress) || 0 }
}
