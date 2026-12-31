import { computed, onActivated, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import store from '../../../store/index'
import { autoSaveChannelPreference, getSavedChannelPreference, savesChannelPreferenceAutomatically } from '../../../helpers/channel-preferences'
import { DEFAULT_VOLUME_BOOST, sanitizeVolumeBoost } from '../../../helpers/player/volumeBoost'

/**
 * The volume boost that a player starts with and saves: the one of the video's channel, or the one of its tab.
 * @param {Pick<import('./playerContext').PlayerContext, 'props' | 'emit' | 'mediaTabId' | 'shortsNavigationSuspended'>} options
 */
export function useVolumeBoost({ props, emit, mediaTabId, shortsNavigationSuspended }) {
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

  function reportVolumeBoost() {
    emit('volume-boost-updated', volumeBoostPossible.value ? volumeBoost.value : null)
  }

  onMounted(reportVolumeBoost)
  // Retained Shorts players share the page's value with the other players
  onActivated(reportVolumeBoost)
  watch([volumeBoost, volumeBoostPossible], () => {
    if (!shortsNavigationSuspended.value) reportVolumeBoost()
  })

  return { volumeBoostPossible, volumeBoost, updateVolumeBoost }
}
