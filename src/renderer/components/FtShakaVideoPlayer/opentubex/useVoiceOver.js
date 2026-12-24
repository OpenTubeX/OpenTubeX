import { computed, watch } from 'vue'
import store from '../../../store/index'
import { supportsVoiceOverTranslation } from '../../../helpers/voiceOverTranslation'
import { showToast } from '../../../helpers/utils'
import { useVoiceOverTranslation } from './useVoiceOverTranslation'

/**
 * Connects the voice-over translation to its settings and to the video.
 * @param {import('./playerContext').PlayerContext & {
 *   playerAudioOutput: ReturnType<typeof import('./usePlayerAudioOutput').usePlayerAudioOutput>,
 * }} options
 */
export function useVoiceOver({ props, t, video, isLive, playerAudioOutput }) {
  const useVoiceOverTranslationSetting = computed(() => {
    return store.getters.getUseVoiceOverTranslation
  })
  const voiceOverTranslationLanguage = computed(() => {
    const language = store.getters.getVoiceOverTranslationLanguage
    return ['ru', 'en', 'kk'].includes(language) ? language : 'en'
  })
  const voiceOverTranslationVolume = computed(() => {
    const volume = Number(store.getters.getVoiceOverTranslationVolume) / 100
    return Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1
  })
  const voiceOverTranslationOriginalVolume = computed(() => {
    const volume = Number(store.getters.getVoiceOverTranslationOriginalVolume) / 100
    return Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.1
  })
  const voiceOverTranslationAvailable = computed(() => {
    return !props.offline && supportsVoiceOverTranslation &&
      useVoiceOverTranslationSetting.value &&
      props.videoId !== '' &&
      !isLive.value
  })
  const voiceOverTranslationAutoPrepare = computed(() => {
    return voiceOverTranslationAvailable.value &&
      store.getters.getVoiceOverTranslationPrepareInBackground
  })

  const voiceOverTranslation = useVoiceOverTranslation({
    video,
    videoId: computed(() => props.videoId),
    responseLanguage: voiceOverTranslationLanguage,
    autoPrepare: voiceOverTranslationAutoPrepare,
    originalVolume: voiceOverTranslationOriginalVolume,
    voiceVolume: voiceOverTranslationVolume,
    setOutputGain: value => playerAudioOutput.setGain('voiceOver', value),
    onError: error => {
      const message = error instanceof RangeError
        ? t('Video.Player.Voice-over Translation.Duration Error')
        : t('Video.Player.Voice-over Translation.Error')
      console.error('Voice-over translation failed', error)
      showToast({ message, icon: ['fas', 'circle-exclamation'] })
    }
  })

  watch(voiceOverTranslationLanguage, () => voiceOverTranslation.reset())
  watch([voiceOverTranslationAvailable, voiceOverTranslationAutoPrepare], ([available, autoPrepare]) => {
    if (!available) {
      voiceOverTranslation.reset()
    } else if (autoPrepare && video.value?.readyState >= HTMLMediaElement.HAVE_METADATA) {
      voiceOverTranslation.prepare()
    }
  })

  return { voiceOverTranslationAvailable, voiceOverTranslation }
}

/** @typedef {ReturnType<typeof useVoiceOver>} VoiceOver */
