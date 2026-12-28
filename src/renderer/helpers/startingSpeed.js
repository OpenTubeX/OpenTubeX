import { computed } from 'vue'
import store from '../store/index'
import { parseChannelPreferences } from './channel-preferences'
import { isMusicVideo } from './player/musicMediaType'

// Parsed once for all cards
const channelSpeeds = computed(() => store.getters.getEnableChannelSettings
  ? parseChannelPreferences(store.getters.getChannelPlaybackSpeeds, 'channelPlaybackSpeeds')
  : {})

/**
 * How many seconds a video takes at the speed it starts at, which is the speed saved for its
 * channel or the default one, and normal speed for music and in Music Mode. While "Show durations
 * at the default playback speed" is off, or for a length that isn't a number, this returns the
 * length unchanged.
 * @template T
 * @param {{ lengthSeconds: T, author?: string | null, authorId?: string | null, isMusic?: boolean }} video
 * @param {string} tabId the tab that opens the video
 * @param {() => { _id: string, musicMode?: boolean } | null | undefined} [getPlaylist] the user playlist it opens with
 * @returns {T | number}
 */
export function getSecondsAtStartingSpeed(video, tabId, getPlaylist) {
  const { lengthSeconds, authorId } = video
  if (!store.getters.getShowDurationsAtPlaybackSpeed || typeof lengthSeconds !== 'number' || isMusicVideo(video) ||
    store.getters.getTabStartsMusicMode(tabId, getPlaylist?.())) {
    return lengthSeconds
  }
  const channelSpeed = Number.parseFloat(channelSpeeds.value[authorId])
  return lengthSeconds / (channelSpeed > 0 ? channelSpeed : store.getters.getDefaultPlayback)
}
