import { onBeforeUnmount, watch } from 'vue'
import { allowAndroidIdleRefreshRate } from '../../../helpers/androidUi'

const IDLE_REFRESH_RATE = 60

/**
 * Whether a 60 Hz display shows every frame of a video equally long. 24, 25,
 * and 50 fps videos stutter there and look smoother at 120 Hz.
 * @param {number | null | undefined} frameRate unknown for some sources, such as downloads
 * @returns {boolean}
 */
export function fitsIdleRefreshRate(frameRate) {
  if (!frameRate) return false
  const refreshesPerFrame = IDLE_REFRESH_RATE / frameRate
  // Tolerates 29.97 and 59.94 fps, and the rounded rates YouTube reports.
  return refreshesPerFrame > 0.9 && Math.abs(refreshesPerFrame - Math.round(refreshesPerFrame)) < 0.1
}

/**
 * Lets Android slow the display down to 60 Hz while the player is open and nobody uses the app.
 * @param {import('./playerContext').PlayerContext & {
 *   activeLegacyFormat: import('vue').Ref<{ fps?: number | null } | null>,
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   videoHidden: import('vue').ComputedRef<boolean>,
 * }} options
 */
export function useAndroidIdleRefreshRate({
  props,
  video,
  isActiveTab,
  hasLoaded,
  playerPaused,
  getPlayer,
  activeLegacyFormat,
  musicAudio,
  videoHidden,
}) {
  const id = {}

  function syncIdleRefreshRate() {
    if (!process.env.IS_ANDROID) return
    allowAndroidIdleRefreshRate(id, isActiveTab.value && hasLoaded.value && pictureFits())
  }

  function pictureFits() {
    // Without a moving picture, only the page changes.
    if (playerPaused.value || musicAudio.audioOnlyMedia.value || videoHidden.value) return true
    const player = getPlayer()
    const frameRate = props.format === 'legacy'
      ? activeLegacyFormat.value?.fps
      : player?.getVariantTracks().find(track => track.active)?.frameRate
    // Shaka updates its own rate after this handles the element's change, and
    // sets the element's to 0 while it buffers.
    return fitsIdleRefreshRate(frameRate * (video.value?.playbackRate || player?.getPlaybackRate()))
  }

  watch([isActiveTab, hasLoaded, playerPaused, activeLegacyFormat, musicAudio.audioOnlyMedia, videoHidden],
    syncIdleRefreshRate, { immediate: true })
  onBeforeUnmount(() => allowAndroidIdleRefreshRate(id, false))

  return { syncIdleRefreshRate }
}

/** @typedef {ReturnType<typeof useAndroidIdleRefreshRate>} AndroidIdleRefreshRate */
