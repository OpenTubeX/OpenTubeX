import { onBeforeUnmount, ref, watch } from 'vue'

/**
 * Shows the buffering spinner once loading takes long enough to notice.
 * @param {{
 *   waitCountdown: import('./useWaitCountdown').WaitCountdown,
 * }} options
 */
export function useBufferingSpinner({ waitCountdown }) {
  const isBuffering = ref(false)
  // Shaka stops reporting buffering once its streaming failed, but the
  // media element still reports running out of data.
  const mediaWaiting = ref(false)

  // The spinner takes the center play button's place once it fades in, after
  // the same delay as in bufferSpinner.css, so short buffers while seeking keep it.
  const bufferingSpinnerShown = ref(false)
  let bufferingSpinnerTimeout
  watch(() => isBuffering.value || waitCountdown.autoplayLoading.value, (loading) => {
    clearTimeout(bufferingSpinnerTimeout)
    if (loading) {
      bufferingSpinnerTimeout = setTimeout(() => { bufferingSpinnerShown.value = true }, 400)
    } else {
      bufferingSpinnerShown.value = false
    }
  })
  onBeforeUnmount(() => clearTimeout(bufferingSpinnerTimeout))

  return { isBuffering, mediaWaiting, bufferingSpinnerShown }
}

/** @typedef {ReturnType<typeof useBufferingSpinner>} BufferingSpinner */
