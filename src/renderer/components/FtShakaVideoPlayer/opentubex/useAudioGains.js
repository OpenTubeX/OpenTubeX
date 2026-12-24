import { computed, ref, watch } from 'vue'
import store from '../../../store/index'
import { DEFAULT_VOLUME_BOOST, sanitizeVolumeBoost } from '../../../helpers/player/volumeBoost'
import { getActiveAudioLoudnessDb, getLoudnessNormalizationGain } from '../../../helpers/player/loudnessNormalization'

/**
 * The audio processing that viewers can choose: volume boost, mono audio and normalized loudness.
 * @param {import('./playerContext').PlayerContext & {
 *   playerAudioOutput: ReturnType<typeof import('./usePlayerAudioOutput').usePlayerAudioOutput>,
 *   showMonoAudioToggle: import('vue').ComputedRef<any>,
 * }} options
 */
export function useAudioGains({ props, mediaTabId, getPlayer, playerAudioOutput, showMonoAudioToggle }) {
  // Like skip silence, this needs Web Audio processing, which the player does
  // not use on iOS.
  const volumeBoostPossible = computed(() => !process.env.IS_IOS && store.getters.getShowVolumeBoostToggle)
  const volumeBoost = computed(() => {
    return volumeBoostPossible.value ? sanitizeVolumeBoost(store.getters.getTabVolumeBoost(mediaTabId)) : DEFAULT_VOLUME_BOOST
  })

  /**
   * @param {number} value
   */
  function updateVolumeBoost(value) {
    store.commit('setTabVolumeBoost', { tabId: mediaTabId, value: sanitizeVolumeBoost(value) })
  }

  watch(volumeBoost, value => playerAudioOutput.setGain('boost', value))

  // Downmixing to mono shares volume boost's Web Audio graph, so it is not available on iOS either.
  const monoAudio = computed(() => showMonoAudioToggle.value && store.getters.getTabMonoAudio(mediaTabId))
  watch(monoAudio, value => playerAudioOutput.setMono(value))

  /** @type {import('vue').Ref<string | null>} */
  const activeAudioId = ref(null)

  function updateActiveAudioId() {
    activeAudioId.value = getPlayer()?.getVariantTracks().find(track => track.active)?.originalAudioId ?? null
  }

  const loudnessGain = computed(() => !process.env.IS_IOS && store.getters.getNormalizeLoudness
    ? getLoudnessNormalizationGain(
        (activeAudioId.value !== null ? getActiveAudioLoudnessDb(props.audioFormatLoudnessDb, activeAudioId.value) : undefined) ?? props.loudnessDb
      )
    : 1)
  watch(loudnessGain, value => playerAudioOutput.setGain('loudness', value))

  return {
    volumeBoostPossible,
    volumeBoost,
    updateVolumeBoost,
    monoAudio,
    activeAudioId,
    updateActiveAudioId,
    loudnessGain,
  }
}

/** @typedef {ReturnType<typeof useAudioGains>} AudioGains */
