import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { requestVoiceOverTranslation } from '../../../helpers/voiceOverTranslation.js'

const MAX_VIDEO_DURATION_SECONDS = 4 * 60 * 60
const MIN_POLL_DELAY_SECONDS = 5
const MAX_POLL_DELAY_SECONDS = 60
const MAX_POLL_ATTEMPTS = 30
const PARTIAL_CONTENT_STATUS = 5
const MAX_AUDIO_DRIFT_SECONDS = 0.75
const AUDIO_DRIFT_DEADBAND_SECONDS = 0.05
const MAX_AUDIO_RATE_ADJUSTMENT = 0.05
const AUDIO_SYNC_GAIN = 0.25

/**
 * Smoothly correct voice-over drift without seeking for ordinary scheduling jitter.
 *
 * @param {number} playbackRate
 * @param {number} drift difference between the video and voice-over positions
 * @returns {number | null} the corrected rate, or null when a seek is required
 */
export function getVoiceOverPlaybackRate(playbackRate, drift) {
  const wallClockDrift = drift / playbackRate

  if (Math.abs(wallClockDrift) > MAX_AUDIO_DRIFT_SECONDS) {
    return null
  }

  if (Math.abs(wallClockDrift) <= AUDIO_DRIFT_DEADBAND_SECONDS) {
    return playbackRate
  }

  const adjustment = Math.max(
    -MAX_AUDIO_RATE_ADJUSTMENT,
    Math.min(MAX_AUDIO_RATE_ADJUSTMENT, wallClockDrift * AUDIO_SYNC_GAIN)
  )
  return playbackRate * (1 + adjustment)
}

/**
 * Keep a translated audio track synchronized with the player video.
 *
 * @param {{
 *   video: import('vue').Ref<HTMLVideoElement | null>,
 *   videoId: import('vue').ComputedRef<string>,
 *   responseLanguage: import('vue').ComputedRef<'ru' | 'en' | 'kk'>,
 *   autoPrepare: import('vue').ComputedRef<boolean>,
 *   originalVolume: import('vue').ComputedRef<number>,
 *   voiceVolume: import('vue').ComputedRef<number>,
 *   setOutputGain: (value: number) => Promise<void>,
 *   onError: (error: unknown) => void
 * }} options
 */
export function useVoiceOverTranslation({
  video,
  videoId,
  responseLanguage,
  autoPrepare,
  originalVolume,
  voiceVolume,
  setOutputGain,
  onError
}) {
  const state = ref('idle')
  const enabled = ref(false)
  const preparationRequested = ref(false)
  const visibleState = computed(() => {
    return state.value === 'loading' && !preparationRequested.value ? 'idle' : state.value
  })

  /** @type {HTMLAudioElement | null} */
  let audio = null
  /** @type {ReturnType<typeof setTimeout> | null} */
  let pollTimeout = null
  let requestGeneration = 0
  let pollAttempts = 0
  let enableOnReady = false

  function updateOriginalVolume() {
    setOutputGain(enabled.value ? originalVolume.value : 1)
  }

  function syncAudioPosition(force = false) {
    const videoElement = video.value
    if (!audio || !videoElement || !Number.isFinite(videoElement.currentTime)) {
      return
    }

    const playbackRate = videoElement.playbackRate
    const drift = videoElement.currentTime - audio.currentTime
    const synchronizedPlaybackRate = getVoiceOverPlaybackRate(playbackRate, drift)

    if (force || synchronizedPlaybackRate === null) {
      audio.currentTime = videoElement.currentTime
      audio.playbackRate = playbackRate
      return
    }

    audio.playbackRate = synchronizedPlaybackRate
  }

  function syncAudioPlayback() {
    if (!audio || !video.value) {
      return
    }

    if (!enabled.value) {
      audio.pause()
      return
    }

    syncAudioPosition()
    audio.volume = Math.min(1, video.value.volume * voiceVolume.value)
    audio.muted = video.value.muted

    if (video.value.paused || video.value.ended) {
      audio.pause()
    } else {
      audio.play().catch(() => {})
    }
  }

  function handleAudioError() {
    requestGeneration++
    pollAttempts = 0
    clearTimeout(pollTimeout)
    enabled.value = false
    state.value = 'error'
    onError(new Error('The translated audio track could not be played'))
  }

  function discardAudio() {
    if (!audio) {
      return
    }

    audio.removeEventListener('error', handleAudioError)
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    audio = null
  }

  function setAudioSource(url, shouldEnable) {
    discardAudio()

    audio = new Audio()
    audio.preload = 'auto'
    audio.addEventListener('error', handleAudioError)
    audio.src = url
    state.value = 'ready'
    enabled.value = shouldEnable
    syncAudioPosition(true)
    syncAudioPlayback()
  }

  function schedulePoll(result, generation, preserveReadyTrack = false) {
    if (pollAttempts >= MAX_POLL_ATTEMPTS) {
      requestGeneration++
      clearTimeout(pollTimeout)
      enabled.value = false
      syncAudioPlayback()
      state.value = 'error'
      onError(new Error('The voice-over translation was not prepared in time'))
      return
    }

    pollAttempts++
    const remainingTime = Number.isFinite(result.remainingTime) ? result.remainingTime : MIN_POLL_DELAY_SECONDS
    const delaySeconds = Math.min(MAX_POLL_DELAY_SECONDS, Math.max(MIN_POLL_DELAY_SECONDS, remainingTime))

    clearTimeout(pollTimeout)
    pollTimeout = setTimeout(() => {
      requestTranslation(generation, preserveReadyTrack)
    }, delaySeconds * 1000)
  }

  async function requestTranslation(generation, preserveReadyTrack = false) {
    if (generation === undefined) {
      generation = ++requestGeneration
      pollAttempts = 0
    }

    const videoElement = video.value
    if (!videoElement) {
      return
    }

    const duration = videoElement.duration
    if (!Number.isFinite(duration)) {
      if (enableOnReady) {
        state.value = 'loading'
      }
      return
    }

    if (duration <= 0 || duration > MAX_VIDEO_DURATION_SECONDS) {
      state.value = 'error'
      onError(new RangeError('Voice-over translation only supports videos up to four hours long'))
      return
    }

    if (!preserveReadyTrack) {
      state.value = 'loading'
    }

    try {
      const result = await requestVoiceOverTranslation({
        videoId: videoId.value,
        duration,
        responseLanguage: responseLanguage.value
      })

      if (generation !== requestGeneration) {
        return
      }

      if (result?.translated && typeof result.url === 'string') {
        setAudioSource(
          result.url,
          preserveReadyTrack ? enabled.value : enableOnReady
        )
        enableOnReady = false

        if (result.status === PARTIAL_CONTENT_STATUS) {
          schedulePoll(result, generation, true)
        }
      } else {
        schedulePoll(result ?? {}, generation, preserveReadyTrack)
      }
    } catch (error) {
      if (generation !== requestGeneration) {
        return
      }

      if (preserveReadyTrack) {
        schedulePoll({}, generation, true)
        return
      }

      enabled.value = false
      if (enableOnReady) {
        state.value = 'error'
        onError(error)
      } else {
        state.value = 'idle'
      }
    }
  }

  function toggle() {
    if (state.value === 'loading') {
      if (preparationRequested.value) {
        requestGeneration++
        enableOnReady = false
        preparationRequested.value = false
        clearTimeout(pollTimeout)
        state.value = 'idle'
        return
      }

      preparationRequested.value = true
      enableOnReady = true
      return
    }

    if (state.value === 'error') {
      discardAudio()
      preparationRequested.value = true
      enableOnReady = true
      requestTranslation()
      return
    }

    if (audio) {
      enabled.value = !enabled.value
      syncAudioPlayback()
      return
    }

    preparationRequested.value = true
    enableOnReady = true
    requestTranslation()
  }

  function prepare() {
    const duration = video.value?.duration
    if (state.value === 'idle' && !audio && Number.isFinite(duration) &&
        duration > 0 && duration <= MAX_VIDEO_DURATION_SECONDS) {
      requestTranslation()
    }
  }

  function reset() {
    requestGeneration++
    pollAttempts = 0
    enableOnReady = false
    preparationRequested.value = false
    clearTimeout(pollTimeout)
    enabled.value = false
    state.value = 'idle'
    discardAudio()
  }

  function pauseAudio() {
    audio?.pause()
  }

  function handleVolumeChange() {
    if (audio && video.value) {
      audio.volume = Math.min(1, video.value.volume * voiceVolume.value)
      audio.muted = video.value.muted
    }
  }

  function handleLoadedMetadata() {
    if (enableOnReady) {
      requestTranslation()
    } else if (autoPrepare.value) {
      prepare()
    }
  }

  const videoListeners = new AbortController()

  function attach(videoElement) {
    for (const [type, listener] of Object.entries({
      play: syncAudioPlayback,
      playing: syncAudioPlayback,
      pause: pauseAudio,
      waiting: pauseAudio,
      seeking: () => syncAudioPosition(true),
      timeupdate: () => { if (enabled.value) syncAudioPosition() },
      ratechange: () => syncAudioPosition(),
      volumechange: handleVolumeChange,
      loadedmetadata: handleLoadedMetadata,
    })) {
      videoElement.addEventListener(type, listener, { signal: videoListeners.signal })
    }
  }

  onBeforeUnmount(() => {
    reset()
    videoListeners.abort()
  })

  watch([enabled, originalVolume], updateOriginalVolume)
  watch(voiceVolume, syncAudioPlayback)

  return {
    state: visibleState,
    enabled,
    attach,
    prepare,
    reset,
    toggle
  }
}
