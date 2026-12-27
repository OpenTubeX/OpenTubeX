import { computed } from 'vue'
import store from '../store/index'
import { parseChannelPreferences } from './channel-preferences'

// Parsed once for all cards
const channelSpeeds = computed(() => store.getters.getEnableChannelSettings
  ? parseChannelPreferences(store.getters.getChannelPlaybackSpeeds, 'channelPlaybackSpeeds')
  : {})

/**
 * How many seconds a video takes at the speed it starts at, which is the speed saved for its
 * channel or the default one, and normal speed for music. While "Show durations at the default
 * playback speed" is off, or for a length that isn't a number, this returns the length unchanged.
 * @template T
 * @param {{ lengthSeconds: T, authorId?: string | null, isMusic?: boolean }} video
 * @returns {T | number}
 */
export function getSecondsAtStartingSpeed({ lengthSeconds, authorId, isMusic }) {
  if (!store.getters.getShowDurationsAtPlaybackSpeed || typeof lengthSeconds !== 'number' || isMusic === true) {
    return lengthSeconds
  }
  const channelSpeed = Number.parseFloat(channelSpeeds.value[authorId])
  return lengthSeconds / (channelSpeed > 0 ? channelSpeed : store.getters.getDefaultPlayback)
}
