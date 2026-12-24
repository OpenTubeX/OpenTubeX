import { computed, ref, shallowRef, watch } from 'vue'
import { MANIFEST_TYPE_SABR } from '../../../helpers/player/SabrManifestParser'

const SABR_BACKOFF_PREVIEW_REFRESH_DELAY_MS = 150

const COUNTDOWN_RING_RADIUS = 38

/**
 * The countdown shown while YouTube makes the player wait, before a video's first segments or during a backoff.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackIntent: import('./usePlaybackIntent').PlaybackIntent,
 *   getIgnoreErrors: () => boolean,
 * }} options
 */
export function useWaitCountdown({ props, t, tabId, video, playbackIntent, getIgnoreErrors }) {
  const sabrBackoffRemainingMs = ref(0)
  const sabrBackoffDurationMs = ref(0)
  /** @type {number|null} */
  let sabrBackoffIntervalId = null

  const preRollRemainingMs = ref(0)
  const preRollDurationMs = ref(0)
  /** @type {number|null} */
  let preRollIntervalId = null

  const countdownRemainingMs = computed(() => sabrBackoffRemainingMs.value || preRollRemainingMs.value)
  const countdownDurationMs = computed(() => sabrBackoffRemainingMs.value > 0 ? sabrBackoffDurationMs.value : preRollDurationMs.value)
  const showCountdownOverlay = computed(() => countdownRemainingMs.value > 0)
  // A countdown shows the wait itself and keeps the play button to cancel autoplay.
  const autoplayLoading = computed(() => playbackIntent.autoplayPending.value && !showCountdownOverlay.value)
  const countdownTimeSeconds = computed(() => +(countdownRemainingMs.value / 1000).toFixed(1))
  const countdownTimeLabel = computed(() => `${countdownTimeSeconds.value}s`)
  const countdownAriaLabel = computed(() => {
    // Whole seconds, so the live region doesn't change on every 100 ms tick.
    const remindingTimeSeconds = Math.ceil(countdownRemainingMs.value / 1000)
    if (sabrBackoffRemainingMs.value > 0) {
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

  function requestTabPreviewRefresh(delayMs = SABR_BACKOFF_PREVIEW_REFRESH_DELAY_MS) {
    if (
      !process.env.IS_ELECTRON ||
      typeof window.ftElectron?.tabs?.requestPreviewRefresh !== 'function'
    ) {
      return
    }

    window.ftElectron.tabs.requestPreviewRefresh({ tabId, delayMs })
  }

  function clearSabrBackoffTimer({ refreshPreview = false } = {}) {
    if (sabrBackoffIntervalId !== null) {
      clearInterval(sabrBackoffIntervalId)
      sabrBackoffIntervalId = null
    }

    sabrBackoffRemainingMs.value = 0
    sabrBackoffDurationMs.value = 0

    if (refreshPreview) {
      requestTabPreviewRefresh()
    }
  }

  function clearPreRollTimer() {
    if (preRollIntervalId !== null) {
      clearInterval(preRollIntervalId)
      preRollIntervalId = null
    }

    preRollRemainingMs.value = 0
    preRollDurationMs.value = 0
  }

  function startSabrBackoffTimer(backoffMs) {
    if (props.localFilePlayback || props.manifestMimeType !== MANIFEST_TYPE_SABR || getIgnoreErrors() || video.value?.ended || backoffMs <= 0) {
      clearSabrBackoffTimer({ refreshPreview: true })
      return
    }

    const endsAt = Date.now() + backoffMs
    sabrBackoffDurationMs.value = backoffMs

    const updateRemainingMs = () => {
      const remainingMs = Math.max(0, endsAt - Date.now())
      sabrBackoffRemainingMs.value = remainingMs

      if (remainingMs === 0) {
        clearSabrBackoffTimer({ refreshPreview: true })
      }
    }

    if (sabrBackoffIntervalId !== null) {
      clearInterval(sabrBackoffIntervalId)
    }

    updateRemainingMs()
    requestTabPreviewRefresh()
    sabrBackoffIntervalId = setInterval(updateRemainingMs, 100)
  }

  function startPreRollTimer(delayMs) {
    if (delayMs <= 0) {
      clearPreRollTimer()
      return
    }

    const endsAt = Date.now() + delayMs
    preRollDurationMs.value = delayMs

    const updateRemainingMs = () => {
      const remainingMs = Math.max(0, endsAt - Date.now())
      preRollRemainingMs.value = remainingMs

      if (remainingMs === 0) {
        clearPreRollTimer()
      }
    }

    if (preRollIntervalId !== null) {
      clearInterval(preRollIntervalId)
    }

    updateRemainingMs()
    preRollIntervalId = setInterval(updateRemainingMs, 100)
  }

  return {
    showCountdownOverlay,
    autoplayLoading,
    countdownTimeLabel,
    countdownRingCircumference,
    countdownOverlay,
    clearSabrBackoffTimer,
    clearPreRollTimer,
    startSabrBackoffTimer,
    startPreRollTimer,
  }
}

/** @typedef {ReturnType<typeof useWaitCountdown>} WaitCountdown */
