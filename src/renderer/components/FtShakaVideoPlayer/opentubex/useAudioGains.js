import { computed, ref, watch } from 'vue'
import store from '../../../store/index'
import { getActiveAudioLoudnessDb, getLoudnessNormalizationGain } from '../../../helpers/player/loudnessNormalization'
import { useVolumeBoost } from './useVolumeBoost'

/**
 * The audio processing that viewers can choose: volume boost, mono audio and normalized loudness.
 * @param {import('./playerContext').PlayerContext & {
 *   playerAudioOutput: ReturnType<typeof import('./usePlayerAudioOutput').usePlayerAudioOutput>,
 *   showMonoAudioToggle: import('vue').ComputedRef<any>,
 * }} options
 */
export function useAudioGains({ props, emit, mediaTabId, shortsNavigationSuspended, getPlayer, playerAudioOutput, showMonoAudioToggle }) {
  const { volumeBoostPossible, volumeBoost, updateVolumeBoost } = useVolumeBoost({ props, emit, mediaTabId, shortsNavigationSuspended })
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
