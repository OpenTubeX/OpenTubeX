import { computed } from 'vue'
import store from '../store/index'
import { parseChannelPreferences } from '../helpers/channel-preferences'
import { isMusicVideo } from '../helpers/player/musicMediaType'
import { useTabContext } from '../tabs/TabContext'

// Parsed once for all cards
const channelSpeeds = computed(() => store.getters.getEnableChannelSettings
  ? parseChannelPreferences(store.getters.getChannelPlaybackSpeeds, 'channelPlaybackSpeeds')
  : {})

/**
 * @param {() => { _id: string, musicMode?: boolean } | null | undefined} [getPlaylist] the user playlist the videos open with
 */
export function useStartingSpeed(getPlaylist) {
  const { tabId } = useTabContext()

  /**
   * How many seconds a video takes at the speed it starts at, which is the speed saved for its
   * channel or the default one, and normal speed for music and in Music Mode. While "Show durations
   * at the default playback speed" is off, or for a length that isn't a number, this returns the
   * length unchanged.
   * @template T
   * @param {{ lengthSeconds: T, author?: string | null, authorId?: string | null, isMusic?: boolean }} video
   * @returns {T | number}
   */
  function getSecondsAtStartingSpeed(video) {
    const { lengthSeconds, authorId } = video
    if (!store.getters.getShowDurationsAtPlaybackSpeed || typeof lengthSeconds !== 'number' || isMusicVideo(video) ||
      // Components outside the tabs, like the top navigation, open videos in the active one
      store.getters.getTabStartsMusicMode(tabId ?? store.getters.getActiveTabId ?? 'web', getPlaylist?.())) {
      return lengthSeconds
    }
    const channelSpeed = Number.parseFloat(channelSpeeds.value[authorId])
    return lengthSeconds / (channelSpeed > 0 ? channelSpeed : store.getters.getDefaultPlayback)
  }

  return { getSecondsAtStartingSpeed }
}
