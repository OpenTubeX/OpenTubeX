import { computed, onBeforeUnmount, watch } from 'vue'
import store from '../../../store/index'
import { createPauseWhenMutedController } from '../../../helpers/player/pauseWhenMuted'
import { watchDeviceMediaVolumeMuted } from '../../../helpers/androidMediaSession'

/**
 * Pauses while the player or the device is muted, if the Pause When Muted setting is on.
 * @param {import('./playerContext').PlayerContext & {
 *   isPlaybackIntended: () => boolean,
 *   pause: () => void,
 *   play: () => any,
 * }} options
 */
export function usePauseWhenMuted({ video, isPlaybackIntended, pause, play }) {
  /** @type {import('vue').ComputedRef<boolean>} */
  const pauseWhenMutedEnabled = computed(() => store.getters.getPauseWhenMuted)
  const pauseWhenMuted = createPauseWhenMutedController({
    isEnabled: () => pauseWhenMutedEnabled.value,
    getMedia: () => video.value,
    isPlaybackIntended,
    pause,
    play,
  })
  let stopWatchingDeviceVolume = null
  watch(pauseWhenMutedEnabled, (enabled) => {
    stopWatchingDeviceVolume?.()
    stopWatchingDeviceVolume = enabled ? watchDeviceMediaVolumeMuted(pauseWhenMuted.setDeviceMuted) : null
  }, { immediate: true })
  onBeforeUnmount(() => {
    stopWatchingDeviceVolume?.()
    pauseWhenMuted.cancelResume()
  })

  return { pauseWhenMuted }
}
