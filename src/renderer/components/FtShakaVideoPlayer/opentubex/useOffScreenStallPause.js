import { onBeforeUnmount, watch } from 'vue'
import { videoOffScreen } from '../../../helpers/player/offScreenVideo'

// Long enough for a dead zone on a train
const MAX_STALL_MS = 10 * 60_000

/**
 * Pauses a video that found no data for a long time while the Android app is
 * off screen. A stalled video still counts as playing, so the playback service
 * would keep the CPU awake until the connection returns, even for a whole night.
 * @param {import('./playerContext').PlayerContext & {
 *   bufferingSpinner: import('./useBufferingSpinner').BufferingSpinner,
 *   playbackIntent: import('./usePlaybackIntent').PlaybackIntent,
 * }} options
 */
export function useOffScreenStallPause({ playerPaused, bufferingSpinner, playbackIntent }) {
  let timer
  watch(() => videoOffScreen.value && !playerPaused.value &&
    (bufferingSpinner.isBuffering.value || bufferingSpinner.mediaWaiting.value), stalled => {
    clearTimeout(timer)
    if (stalled) timer = setTimeout(() => playbackIntent.pause(), MAX_STALL_MS)
  })
  onBeforeUnmount(() => clearTimeout(timer))
}
