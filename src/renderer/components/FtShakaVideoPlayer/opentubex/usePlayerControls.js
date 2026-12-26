import { createCustomControlRegistry } from './customControlRegistry'
import { computed } from 'vue'
import store from '../../../store/index'
import { removeChannelPreference } from '../../../helpers/channel-preferences'
import { registerOwnElements } from './ownElements'

/**
 * @typedef {import('./playerContext').PlayerContext & {
 *   abRepeat: ReturnType<typeof import('./useAbRepeat').useAbRepeat>,
 *   audioGains: import('./useAudioGains').AudioGains,
 *   audioTracks: import('./useAudioTracks').AudioTracks,
 *   captionDisplay: import('./useCaptionDisplay').CaptionDisplay,
 *   captionTracks: import('./useCaptionTracks').CaptionTracks,
 *   chaptersOverlay: import('./useChaptersOverlay').ChaptersOverlay,
 *   fullscreenPanels: import('./useFullscreenPanels').FullscreenPanels,
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   playbackSpeed: import('./usePlayerPlaybackRate').PlayerPlaybackRate,
 *   playerStats: import('./usePlayerStats').PlayerStats,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   rotationFullscreen: import('./useAndroidRotationFullscreen').AndroidRotationFullscreen,
 *   secondaryCaptions: ReturnType<typeof import('./useSecondaryCaptions').useSecondaryCaptions>,
 *   seekHistoryNavigation: import('./useSeekHistory').SeekHistory,
 *   shortsControls: import('./useShortsControls').ShortsControls,
 *   sponsorBlock: import('./useSponsorBlockSegments').SponsorBlockSegments,
 *   touchControlsLock: ReturnType<typeof import('./useTouchControlsLock').useTouchControlsLock>,
 *   videoLoop: import('./useVideoLoop').VideoLoop,
 *   videoZoomGestures: ReturnType<typeof import('./useVideoZoom').useVideoZoom>,
 *   voiceOver: import('./useVoiceOver').VoiceOver,
 *   activeLegacyFormat: import('vue').ShallowRef<object | null>,
 *   addTimestampMarker: () => Promise<void>,
 *   chaptersAvailable: import('vue').ComputedRef<boolean>,
 *   hideVideo: import('vue').ComputedRef<any>,
 *   lightsOff: import('vue').ComputedRef<any>,
 *   mirrorVideo: import('vue').ComputedRef<any>,
 *   musicMode: import('vue').ComputedRef<any>,
 *   quickPlaybackSpeedBarOptions: import('vue').ComputedRef<{ speed: number; name: string; }[]>,
 *   savedChannelPlaybackRate: import('vue').ComputedRef<number | null>,
 *   setVideoRotation: (value: number) => void,
 *   showPlaybackRateAdjustedTimestamp: import('vue').ComputedRef<any>,
 *   sleepTimer: ReturnType<typeof import('./useSleepTimer').useSleepTimer>,
 *   takeTimestampNote: () => void,
 *   videoRotation: import('vue').ComputedRef<any>,
 * }} PlayerControlsOptions
 */

/**
 * Registers the player's own controls with Shaka and connects them to the player's features.
 * @param {PlayerControlsOptions} options
 */
export function usePlayerControls(options) {
  const { props, emit, t, events, isLive, fullscreenPanels, playbackSpeed, playerStats, shortsControls, sponsorBlock } = options

  const currentChapterTitle = computed(() => {
    return props.chapters[props.currentChapterIndex]?.title ?? t('Chapters.Chapters')
  })

  const currentChapterEndSeconds = computed(() => {
    if (isLive.value) return null
    const currentTime = sponsorBlock.sponsorBlockCurrentTime.value
    const chapter = props.chapters.find(({ startSeconds, endSeconds }) =>
      startSeconds <= currentTime && currentTime < endSeconds)
    return Number.isFinite(chapter?.endSeconds) ? chapter.endSeconds : null
  })

  /** @type {import('../player-components/QuickPlaybackRateBar').PlaybackRates} */
  const quickPlaybackRates = {
    getOptions: () => options.quickPlaybackSpeedBarOptions.value,
    getCurrent: playbackSpeed.getCurrentPlaybackRate,
    setCurrent: playbackSpeed.setPlaybackRate,
    getSavedForChannel: () => options.savedChannelPlaybackRate.value,
    canSaveForChannel: () => store.getters.getEnableChannelSettings &&
      !store.getters.getAutoUpdateChannelPlaybackSpeeds && props.channelId !== '',
    saveForChannel: () => emit('save-channel-playback-speed'),
    removeForChannel: () => removeChannelPreference(store, props.channelId, 'playbackSpeed'),
  }

  function toggleVideoInfo() {
    if (props.shortsPlayer) emit('toggle-shorts-metadata')
    else if (props.shortsPhonePanels) shortsControls.requestShortsPhonePanel('metadata')
    else fullscreenPanels.setDockedPanel('metadata', !fullscreenPanels.dockedPanels.metadata.shown)
  }

  // What FreeTube's controls ask for
  events.addEventListener('toggleAutoplay', () => emit('toggle-autoplay'))
  events.addEventListener('toggleTheatreMode', () => emit('toggle-theatre-mode'))
  events.addEventListener('nextVideo', () => emit('skip-to-next'))
  events.addEventListener('previousVideo', () => emit('skip-to-prev'))
  events.addEventListener('setStatsVisibility', (/** @type {CustomEvent} */ event) => {
    playerStats.showStats.value = event.detail
    if (playerStats.showStats.value) {
      playerStats.gatherInitialStatsValues()
    }
  })

  const {
    registerOwnElement,
    activateOwnControls,
    hasOwnControls,
    rebuildOwnControls,
    releaseOwnControls,
  } = createCustomControlRegistry()

  function registerOwnControls() {
    registerOwnElements({
      ...options,
      currentChapterEndSeconds,
      currentChapterTitle,
      quickPlaybackRates,
      toggleVideoInfo,
    }, registerOwnElement)
    sponsorBlock.updateSponsorBlockHighlightState()
    activateOwnControls()
  }

  return {
    hasOwnControls,
    rebuildOwnControls,
    registerOwnControls,
    releaseOwnControls,
  }
}
