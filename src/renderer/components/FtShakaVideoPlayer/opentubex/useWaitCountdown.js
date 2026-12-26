import { computed, ref, shallowRef, watch } from 'vue'
import { MANIFEST_TYPE_SABR } from '../../../helpers/player/SabrManifestParser'

const COUNTDOWN_RING_RADIUS = 38

/** @param {() => void} [onEnd] runs once the time is up */
function createCountdown(onEnd) {
  const remainingMs = ref(0)
  const durationMs = ref(0)
  /** @type {number | null} */
  let intervalId = null

  function clear() {
    clearInterval(intervalId)
    remainingMs.value = 0
    durationMs.value = 0
  }

  /** @param {number} delayMs */
  function start(delayMs) {
    clearInterval(intervalId)
    const endsAt = Date.now() + delayMs
    durationMs.value = delayMs
    remainingMs.value = delayMs
    intervalId = setInterval(() => {
      remainingMs.value = Math.max(0, endsAt - Date.now())
      if (remainingMs.value === 0) {
        clear()
        onEnd?.()
      }
    }, 100)
  }

  return { remainingMs, durationMs, start, clear }
}

/**
 * The countdown shown while YouTube makes the player wait, before a video's first segments or during a backoff.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackIntent: import('./usePlaybackIntent').PlaybackIntent,
 *   getIgnoreErrors: () => boolean,
 * }} options
 */
export function useWaitCountdown({ props, t, tabId, video, playbackIntent, getIgnoreErrors }) {
  const sabrBackoff = createCountdown(requestTabPreviewRefresh)
  const preRoll = createCountdown()

  const countdownRemainingMs = computed(() => sabrBackoff.remainingMs.value || preRoll.remainingMs.value)
  const countdownDurationMs = computed(() => sabrBackoff.remainingMs.value > 0 ? sabrBackoff.durationMs.value : preRoll.durationMs.value)
  const showCountdownOverlay = computed(() => countdownRemainingMs.value > 0)
  // A countdown shows the wait itself and keeps the play button to cancel autoplay.
  const autoplayLoading = computed(() => playbackIntent.autoplayPending.value && !showCountdownOverlay.value)
  const countdownTimeSeconds = computed(() => +(countdownRemainingMs.value / 1000).toFixed(1))
  const countdownTimeLabel = computed(() => `${countdownTimeSeconds.value}s`)
  const countdownAriaLabel = computed(() => {
    // Whole seconds, so the live region doesn't change on every 100 ms tick.
    const remindingTimeSeconds = Math.ceil(countdownRemainingMs.value / 1000)
    if (sabrBackoff.remainingMs.value > 0) {
      return t('Video.Watch.Remaining SABR backoff time: {remindingTimeSeconds}s', { remindingTimeSeconds })
    }

    return t('Video.Watch.Remaining preroll-ad time: {remindingTimeSeconds}s', { remindingTimeSeconds })
  })

  const countdownRingCircumference = 2 * Math.PI * COUNTDOWN_RING_RADIUS
  const countdownRingDashoffset = computed(() => {
    if (countdownDurationMs.value <= 0) {
      return countdownRingCircumference
    }

    const progress = 1 - (countdownRemainingMs.value / countdownDurationMs.value)
    const clampedProgress = Math.min(1, Math.max(0, progress))
    return countdownRingCircumference * (1 - clampedProgress)
  })
  // The countdown ticks every 100 ms. Binding these in the template rendered the
  // whole player again on each tick, so they are written to the overlay directly.
  const countdownOverlay = shallowRef(null)
  watch([countdownOverlay, countdownAriaLabel], ([overlay, label]) => {
    overlay?.setAttribute('aria-label', label)
  }, { flush: 'post' })
  watch([countdownOverlay, countdownRingDashoffset], ([overlay, offset]) => {
    overlay?.querySelector('.countdownRingProgress')?.setAttribute('stroke-dashoffset', String(offset))
  }, { flush: 'post' })

  function requestTabPreviewRefresh() {
    if (process.env.IS_ELECTRON) window.ftElectron.tabs.requestPreviewRefresh({ tabId, delayMs: 150 })
  }

  function clearSabrBackoffTimer({ refreshPreview = false } = {}) {
    sabrBackoff.clear()
    if (refreshPreview) requestTabPreviewRefresh()
  }

  function startSabrBackoffTimer(backoffMs) {
    if (props.localFilePlayback || props.manifestMimeType !== MANIFEST_TYPE_SABR || getIgnoreErrors() || video.value?.ended || backoffMs <= 0) {
      clearSabrBackoffTimer({ refreshPreview: true })
      return
    }

    sabrBackoff.start(backoffMs)
    requestTabPreviewRefresh()
  }

  return {
    showCountdownOverlay,
    autoplayLoading,
    countdownTimeLabel,
    countdownRingCircumference,
    countdownOverlay,
    clearSabrBackoffTimer,
    clearPreRollTimer: preRoll.clear,
    startSabrBackoffTimer,
    startPreRollTimer: preRoll.start,
  }
}

/** @typedef {ReturnType<typeof useWaitCountdown>} WaitCountdown */
