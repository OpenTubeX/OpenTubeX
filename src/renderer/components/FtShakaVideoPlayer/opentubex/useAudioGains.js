import { computed, onActivated, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import store from '../../../store/index'
import { autoSaveChannelPreference, getSavedChannelPreference, savesChannelPreferenceAutomatically } from '../../../helpers/channel-preferences'
import { DEFAULT_VOLUME_BOOST, sanitizeVolumeBoost } from '../../../helpers/player/volumeBoost'
import { getActiveAudioLoudnessDb, getLoudnessNormalizationGain } from '../../../helpers/player/loudnessNormalization'

/**
 * The audio processing that viewers can choose: volume boost, mono audio and normalized loudness.
 * @param {import('./playerContext').PlayerContext & {
 *   playerAudioOutput: ReturnType<typeof import('./usePlayerAudioOutput').usePlayerAudioOutput>,
 *   showMonoAudioToggle: import('vue').ComputedRef<any>,
 * }} options
 */
export function useAudioGains({ props, emit, mediaTabId, shortsNavigationSuspended, getPlayer, playerAudioOutput, showMonoAudioToggle }) {
  // Like skip silence, this needs Web Audio processing, which the player does
  // not use on iOS.
  const volumeBoostPossible = computed(() => !process.env.IS_IOS && store.getters.getShowVolumeBoostToggle)

  // The page empties the channel before it replaces the player
  let boostChannelId = props.channelId
  let boostPicked = false
  /**
   * The boost of the video's channel, `null` while the video uses the one of its tab.
   * @type {import('vue').Ref<number | null>}
   */
  const channelBoost = ref(getInitialChannelBoost())
  const volumeBoost = computed(() => volumeBoostPossible.value
    ? channelBoost.value ?? sanitizeVolumeBoost(store.getters.getTabVolumeBoost(mediaTabId))
    : DEFAULT_VOLUME_BOOST)

  function getSavedBoost() {
    return getSavedChannelPreference(store, boostChannelId, 'volumeBoost')
  }

  function usesChannelBoost() {
    return !!boostChannelId && (savesChannelPreferenceAutomatically(store, 'volumeBoost') || getSavedBoost() !== undefined)
  }

  function getInitialChannelBoost() {
    // A channel without a saved boost starts without one instead of getting the previous channel's
    return usesChannelBoost() ? sanitizeVolumeBoost(getSavedBoost()) : null
  }

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let saveBoostTimer

  function saveChannelBoost() {
    clearTimeout(saveBoostTimer)
    saveBoostTimer = undefined
    autoSaveChannelPreference(store, boostChannelId, 'volumeBoost', channelBoost.value)
  }

  /**
   * @param {number} value
   */
  function updateVolumeBoost(value) {
    const boost = sanitizeVolumeBoost(value)
    boostPicked = true
    if (!usesChannelBoost()) {
      channelBoost.value = null
      store.commit('setTabVolumeBoost', { tabId: mediaTabId, value: boost })
      return
    }
    channelBoost.value = boost
    // Dragging the slider changes it continuously
    clearTimeout(saveBoostTimer)
    saveBoostTimer = setTimeout(saveChannelBoost, 500)
  }

  onBeforeUnmount(() => {
    if (saveBoostTimer !== undefined) saveChannelBoost()
  })

  // The streams can arrive before the metadata with the channel
  watch(() => props.channelId, channelId => {
    if (!channelId || boostChannelId) return
    boostChannelId = channelId
    if (!boostPicked) {
      channelBoost.value = getInitialChannelBoost()
    } else if (usesChannelBoost()) {
      updateVolumeBoost(volumeBoost.value)
    }
  })

  // Turning the toggle back on must not resume an earlier boost that wasn't saved
  watch(volumeBoostPossible, possible => {
    if (!possible) channelBoost.value = getInitialChannelBoost()
  })

  watch(volumeBoost, value => playerAudioOutput.setGain('boost', value))

  function reportVolumeBoost() {
    emit('volume-boost-updated', volumeBoostPossible.value ? volumeBoost.value : null)
  }

  onMounted(reportVolumeBoost)
  // Retained Shorts players share the page's value with the other players
  onActivated(reportVolumeBoost)
  watch([volumeBoost, volumeBoostPossible], () => {
    if (!shortsNavigationSuspended.value) reportVolumeBoost()
  })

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
