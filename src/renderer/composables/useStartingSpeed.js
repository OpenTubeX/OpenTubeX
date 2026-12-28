import store from '../store/index'
import { getSecondsAtStartingSpeed } from '../helpers/startingSpeed'
import { useTabContext } from '../tabs/TabContext'

/**
 * @param {() => { _id: string, musicMode?: boolean } | null | undefined} [getPlaylist] the user playlist the videos open with
 */
export function useStartingSpeed(getPlaylist) {
  const { tabId } = useTabContext()

  return {
    /**
     * See `getSecondsAtStartingSpeed` in helpers/startingSpeed.js
     * @template T
     * @param {{ lengthSeconds: T, author?: string | null, authorId?: string | null, isMusic?: boolean }} video
     * @returns {T | number}
     */
    getSecondsAtStartingSpeed: video =>
      // Components outside the tabs, like the top navigation, open videos in the active one
      getSecondsAtStartingSpeed(video, tabId ?? store.getters.getActiveTabId ?? 'web', getPlaylist),
  }
}
