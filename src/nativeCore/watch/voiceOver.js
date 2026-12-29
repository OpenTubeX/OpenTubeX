// @ts-check
// Asks for the voice-over translation of the video and waits until it is
// ready. The native player plays the translated track beside the video.
import { computed, onScopeDispose, ref, watch } from 'vue'
import i18n from '../../renderer/i18n/index'
import { showToast } from '../../renderer/helpers/utils'
import { requestVoiceOverTranslation, supportsVoiceOverTranslation } from '../../renderer/helpers/voiceOverTranslation.js'
import store from '../../renderer/store/index'

// As in the WebView player, see useVoiceOverTranslation.js.
const MAX_VIDEO_DURATION_SECONDS = 4 * 60 * 60
const MIN_POLL_DELAY_SECONDS = 5
const MAX_POLL_DELAY_SECONDS = 60
const MAX_POLL_ATTEMPTS = 30
const PARTIAL_CONTENT_STATUS = 5

/** @param {unknown} value percent @param {number} fallback */
function toGain(value, fallback) {
  const gain = Number(value) / 100
  return Number.isFinite(gain) ? Math.min(1, Math.max(0, gain)) : fallback
}

/**
 * @param {object} options
 * @param {Record<string, any>} options.props of the player
 * @param {import('./playerState.js').PlayerReport} options.report
 */
export function useVoiceOver({ props, report }) {
  /** @type {any} */
  const t = i18n.global.t
  /** @type {import('vue').Ref<'idle' | 'loading' | 'ready' | 'error'>} */
  const state = ref('idle')
  /** Whether the viewer asked for it, rather than the setting that prepares it. */
  const requested = ref(false)
  const enabled = ref(false)
  const url = ref(/** @type {string | null} */ (null))
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let pollTimer
  let generation = 0
  let attempts = 0
  /** The generation that asks once the video's length is known. */
  let waiting = -1

  const available = computed(() => supportsVoiceOverTranslation && !props.offline && !props.isLive && props.videoId !== '' &&
    store.getters.getUseVoiceOverTranslation)
  const preparesInBackground = computed(() => available.value && store.getters.getVoiceOverTranslationPrepareInBackground)
  const language = computed(() => {
    const saved = store.getters.getVoiceOverTranslationLanguage
    return /** @type {'ru' | 'en' | 'kk'} */ (['ru', 'en', 'kk'].includes(saved) ? saved : 'en')
  })

  /** @param {Error} error */
  function fail(error) {
    generation++
    clearTimeout(pollTimer)
    console.error('Voice-over translation failed', error)
    const wasRequested = requested.value
    enabled.value = false
    state.value = wasRequested ? 'error' : 'idle'
    if (!wasRequested) return
    showToast({
      message: error instanceof RangeError
        ? t('Video.Player.Voice-over Translation.Duration Error')
        : t('Video.Player.Voice-over Translation.Error'),
      icon: ['fas', 'circle-exclamation'],
    })
  }

  /**
   * @param {number} current
   * @param {number | undefined} remainingTime
   */
  function poll(current, remainingTime) {
    if (attempts >= MAX_POLL_ATTEMPTS) {
      // A part of the track that already plays stays
      if (url.value === null) fail(new Error('The voice-over translation was not prepared in time'))
      return
    }
    attempts++
    const seconds = Math.min(MAX_POLL_DELAY_SECONDS, Math.max(MIN_POLL_DELAY_SECONDS, Number.isFinite(remainingTime) ? Number(remainingTime) : 0))
    clearTimeout(pollTimer)
    pollTimer = setTimeout(() => ask(current), seconds * 1000)
  }

  /** @param {number} current */
  async function ask(current) {
    const { duration } = report
    if (duration === null || !Number.isFinite(duration)) {
      waiting = current
      return
    }
    if (duration <= 0 || duration > MAX_VIDEO_DURATION_SECONDS) {
      fail(new RangeError('Voice-over translation only supports videos up to four hours long'))
      return
    }
    try {
      const result = await requestVoiceOverTranslation({ videoId: props.videoId, duration, responseLanguage: language.value })
      if (current !== generation) return
      if (!result?.translated || typeof result.url !== 'string') {
        poll(current, result?.remainingTime)
        return
      }
      const isFirst = url.value === null
      url.value = result.url
      state.value = 'ready'
      if (isFirst) enabled.value = requested.value
      // A long video's track starts with its first part
      if (result.status === PARTIAL_CONTENT_STATUS) poll(current, result.remainingTime)
    } catch (error) {
      if (current !== generation) return
      if (url.value !== null) poll(current, undefined)
      else fail(error)
    }
  }

  function start() {
    attempts = 0
    state.value = 'loading'
    ask(++generation)
  }

  function reset() {
    generation++
    clearTimeout(pollTimer)
    state.value = 'idle'
    requested.value = false
    enabled.value = false
    url.value = null
  }

  function prepare() {
    const { duration } = report
    if (preparesInBackground.value && state.value === 'idle' && duration !== null && duration > 0 && duration <= MAX_VIDEO_DURATION_SECONDS) start()
  }

  watch([() => props.videoId, language], reset)
  watch(available, isAvailable => { if (!isAvailable) reset() })
  watch(preparesInBackground, prepare)
  onScopeDispose(reset)

  return {
    /** The player knows the video's length now. */
    handleLoaded() {
      // It was asked for before the length was known, or while another format loaded
      if (waiting === generation) {
        waiting = -1
        ask(generation)
      } else {
        prepare()
      }
    },
    /** The menu entry: starts, cancels, retries, or turns the translation on and off. */
    toggle() {
      if (!available.value) return
      if (state.value === 'ready') {
        enabled.value = !enabled.value
      } else if (state.value === 'loading' && requested.value) {
        reset()
      } else {
        const preparing = state.value === 'loading'
        requested.value = true
        if (!preparing) start()
      }
    },
    /** The translated track could not be played. */
    handlePlaybackError() {
      requested.value = true
      url.value = null
      fail(new Error('The translated audio track could not be played'))
    },
    view: computed(() => ({
      available: available.value,
      // Preparing it without being asked shows nothing
      state: state.value === 'loading' && !requested.value ? 'idle' : state.value,
      enabled: enabled.value,
      url: url.value,
      volume: toGain(store.getters.getVoiceOverTranslationVolume, 1),
      originalVolume: toGain(store.getters.getVoiceOverTranslationOriginalVolume, 0.1),
    })),
  }
}
