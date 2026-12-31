import { computed, onActivated, watch } from 'vue'
import store from '../../../store/index'
import { showToast } from '../../../helpers/utils'
import { usePlaybackRate } from './usePlaybackRate'
import { getPlaybackRatePresets } from '../../../helpers/player/playbackRates'
import { remembersPlaybackSpeed, rememberPlaybackSpeed } from '../../../helpers/player/rememberedPlaybackSpeed'

/**
 * The playback rate, with the channel's saved rate, and the related settings of the controls.
 * @param {import('./playerContext').PlayerContext & {
 *   sponsorBlock: import('./useSponsorBlockSegments').SponsorBlockSegments,
 *   valueChangePopup: import('./useValueChangePopup').ValueChangePopup,
 *   configurePlayerControls: (configure: () => void) => void,
 *   holdPlaybackRateMultiplier: import('vue').ComputedRef<number>,
 *   musicMode: import('vue').ComputedRef<any>,
 *   quickPlaybackSpeedBarOptions: import('vue').ComputedRef<{ speed: number; name: string; }[]>,
 *   savedChannelPlaybackRate: import('vue').ComputedRef<number | null>,
 *   updatePendingPlaybackRateMenu: () => void,
 *   videoPlaybackRateInterval: import('vue').ComputedRef<number>,
 * }} options
 */
export function usePlayerPlaybackRate({
  props,
  emit,
  t,
  events,
  video,
  isLive,
  hasLoaded,
  seekingIsPossible,
  shortsNavigationSuspended,
  getPlayer,
  getUi,
  sponsorBlock,
  valueChangePopup,
  configurePlayerControls,
  holdPlaybackRateMultiplier,
  musicMode,
  quickPlaybackSpeedBarOptions,
  savedChannelPlaybackRate,
  updatePendingPlaybackRateMenu,
  videoPlaybackRateInterval,
}) {
  /** @type {import('vue').ComputedRef<number>} */
  const defaultPlaybackRate = computed(() => {
    return store.getters.getDefaultPlayback
  })

  watch(defaultPlaybackRate, (newValue) => {
    if (video.value) {
      video.value.defaultPlaybackRate = getDefaultPlaybackRateForVideo(newValue)
    }
  })

  const maxVideoPlaybackRate = computed(() => {
    return store.getters.getMaxVideoPlaybackRate
  })

  watch(maxVideoPlaybackRate, (maximum) => {
    configurePlayerControls(() => getUi().configure({
      playbackRateSliderMax: maximum,
      playbackRates: getPlaybackRatePresets(maximum),
    }))
  })

  const showPlaybackRateControls = computed(() => {
    // DVR playback supports speed changes after seeking behind the live edge.
    // The seeking check confirms a DVR window for HLS, but assumes DASH is seekable.
    const liveDvrIsConfirmed = props.isLive && seekingIsPossible.value &&
      (props.isLiveDvrEnabled === true || props.manifestMimeType === 'application/x-mpegurl')
    return (!isLive.value && !props.isLive) || liveDvrIsConfirmed
  })

  // The watch pages only offer to save a channel's playback speed when it can be changed.
  watch(showPlaybackRateControls, shown => emit('playback-rate-controls-change', shown), { immediate: true })
  // Retained Shorts players share the page's value with the other players
  onActivated(() => emit('playback-rate-controls-change', showPlaybackRateControls.value))

  watch(
    [
      () => store.getters.getUseQuickPlaybackSpeedBar,
      () => store.getters.getEnableChannelSettings,
      () => store.getters.getAutoUpdateChannelPlaybackSpeeds,
      savedChannelPlaybackRate,
      quickPlaybackSpeedBarOptions,
      () => props.channelId
    ],
    () => {
      events.dispatchEvent(new CustomEvent('quickPlaybackRateBarStateChanged'))
    }
  )

  const playbackRate = usePlaybackRate({
    video,
    getPlayer: () => getPlayer(),
    hasLoaded,
    isLive,
    musicMode,
    hasSponsorBlockMusicOfftopicSegment: sponsorBlock.hasSponsorBlockMusicOfftopicSegment,
    shortsNavigationSuspended,
    props,
    defaultPlaybackRate,
    maxVideoPlaybackRate,
    videoPlaybackRateInterval,
    savedChannelPlaybackRate,
    holdPlaybackRateMultiplier,
    onPlaybackRateUpdated: rate => emit('playback-rate-updated', rate),
    onPlaybackRateUserSet: rate => {
      emit('playback-rate-user-set', rate)
      if (!shouldUseNormalPlaybackRateByDefault.value) rememberPlaybackSpeed(store, props.channelId, rate)
    },
    updatePendingPlaybackRateMenu,
    showValueChange: valueChangePopup.showValueChange,
    showToast,
    t,
  })
  const { getDefaultPlaybackRateForVideo, shouldUseNormalPlaybackRateByDefault } = playbackRate

  /**
   * The rate that resetting returns to. The default one is the last pick while that is remembered.
   * @returns {number}
   */
  function getResetPlaybackRate() {
    return getDefaultPlaybackRateForVideo(remembersPlaybackSpeed(store) ? 1 : undefined)
  }

  return { ...playbackRate, getResetPlaybackRate, maxVideoPlaybackRate, showPlaybackRateControls }
}

/** @typedef {ReturnType<typeof usePlayerPlaybackRate>} PlayerPlaybackRate */
