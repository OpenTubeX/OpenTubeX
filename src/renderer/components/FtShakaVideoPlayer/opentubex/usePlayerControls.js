import { createCustomControlRegistry } from './customControlRegistry'
import { computed, toRef, watch } from 'vue'
import shaka from 'shaka-player'
import store from '../../../store/index'
import { KeyboardShortcuts } from '../../../../constants'
import { setAbRepeatContext } from '../player-components/AbRepeatControl'
import { AudioTrackSelection } from '../player-components/AudioTrackSelection'
import { setCopyVideoUrlContext } from '../player-components/CopyVideoUrlButton'
import { setLoopButtonContext } from '../player-components/LoopButton'
import { setQuickPlaybackRateBarContext } from '../player-components/QuickPlaybackRateBar'
import { StatsButton } from '../player-components/StatsButton'
import { TheatreModeButton } from '../player-components/TheatreModeButton'
import { AutoplayToggle } from '../player-components/AutoplayToggle'
import { SkipButton } from '../player-components/SkipButton'
import { enterAndroidPictureInPicture } from '../../../helpers/androidUi'
import { appendTimestamp, getInvidiousVideoUrl, getYoutubeVideoShareUrl } from '../../../helpers/share'
import { removeChannelPreference } from '../../../helpers/channel-preferences'
import { registerOwnElements } from './ownElements'
import { normalizePlaybackRate } from './usePlaybackRate'
import { findMatchingTextTrack } from './useCaptionTracks'
import { resetCaptionSettings } from './useCaptionDisplay'

/** @param {boolean} value */
function updateAmbientMode(value) {
  store.dispatch('updateAmbientMode', value)
}

/** @param {boolean} value */
function updateMusicVisualizer(value) {
  store.dispatch('updateMusicVisualizer', value)
}

export const { ContextMenu: shakaContextMenu, Controls: shakaControls, OverflowMenu: shakaOverflowMenu } = shaka.ui

/**
 * Registers the player's own controls with Shaka and connects them to the player's features.
 * @param {import('./playerContext').PlayerContext & {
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
 * }} options
 */
export function usePlayerControls({
  props,
  emit,
  t,
  mediaTabId,
  mediaKey,
  events,
  video,
  isLive,
  getUi,
  abRepeat,
  audioGains,
  audioTracks,
  captionDisplay,
  captionTracks,
  chaptersOverlay,
  fullscreenPanels,
  musicAudio,
  playbackSpeed,
  playerStats,
  presentation,
  rotationFullscreen,
  secondaryCaptions,
  seekHistoryNavigation,
  shortsControls,
  sponsorBlock,
  touchControlsLock,
  videoLoop,
  videoZoomGestures,
  voiceOver,
  addTimestampMarker,
  chaptersAvailable,
  hideVideo,
  lightsOff,
  mirrorVideo,
  musicMode,
  quickPlaybackSpeedBarOptions,
  savedChannelPlaybackRate,
  setVideoRotation,
  showPlaybackRateAdjustedTimestamp,
  sleepTimer,
  takeTimestampNote,
  videoRotation,
}) {
  const currentChapterTitle = computed(() => {
    return props.chapters[props.currentChapterIndex]?.title ?? t('Chapters.Chapters')
  })

  const shareablePlaylistId = computed(() => {
    return props.playlistId && store.getters.getPlaylist(props.playlistId) == null
      ? props.playlistId
      : ''
  })

  const ambientMode = computed(() => {
    return store.getters.getAmbientMode
  })

  /** @type {import('vue').ComputedRef<boolean>} */
  const canManuallySaveChannelPlaybackRate = computed(() => {
    return store.getters.getEnableChannelSettings && !store.getters.getAutoUpdateChannelPlaybackSpeeds && props.channelId !== ''
  })

  const currentChapterEndSeconds = computed(() => {
    if (isLive.value) return null
    const currentTime = sponsorBlock.sponsorBlockCurrentTime.value
    const chapter = props.chapters.find(({ startSeconds, endSeconds }) =>
      startSeconds <= currentTime && currentTime < endSeconds)
    return Number.isFinite(chapter?.endSeconds) ? chapter.endSeconds : null
  })

  const {
    registerOwnElement,
    registerOwnBigElement,
    activateOwnControls,
    hasOwnControls,
    rebuildOwnControls,
    releaseOwnControls,
  } = createCustomControlRegistry()

  /**
   * Connects OpenTubeX's own controls to this player and registers them from
   * the table in `ownElements.js`. FreeTube's controls keep their own register
   * functions, here or with their feature.
   */
  function registerOwnControls() {
    events.addEventListener('setChaptersOverlay', chaptersOverlay.handleSetChaptersOverlay)
    events.addEventListener('setSleepTimerDuration', (/** @type {CustomEvent} */ event) => {
      sleepTimer.startDuration(event.detail)
    })
    events.addEventListener('setSleepTimerEndOfVideo', () => {
      sleepTimer.startEndOfVideo()
    })
    events.addEventListener('setSleepTimerEndOfChapter', (/** @type {CustomEvent} */ event) => {
      sleepTimer.startEndOfChapter(event.detail)
    })
    events.addEventListener('cancelSleepTimer', () => {
      sleepTimer.cancel()
    })
    events.addEventListener('seekHistorySelect', seekHistoryNavigation.selectSeekHistoryEntry)
    if (process.env.IS_ANDROID) {
      events.addEventListener('enterAndroidPictureInPicture', () => {
        enterAndroidPictureInPicture(video.value).catch(error => {
          console.error('Failed to enter Android Picture-in-Picture:', error)
        })
      })
      events.addEventListener('lockTouchControls', touchControlsLock.lockTouchControls)
    }
    if (process.env.IS_CAPACITOR) events.addEventListener('rotateScreen', rotationFullscreen.rotateScreen)
    events.addEventListener('toggleVideoInfo', () => {
      if (props.shortsPlayer) emit('toggle-shorts-metadata')
      else if (props.shortsPhonePanels) shortsControls.requestShortsPhonePanel('metadata')
      else fullscreenPanels.setDockedPanel('metadata', !fullscreenPanels.dockedPanels.metadata.shown)
    })
    events.addEventListener('takeTimestampNote', () => {
      takeTimestampNote()
    })
    events.addEventListener('addTimestampMarker', () => {
      addTimestampMarker()
    })
    events.addEventListener('startSponsorBlockSegment', () => {
      sponsorBlock.startSponsorBlockDraft()
    })
    events.addEventListener('endSponsorBlockSegment', () => {
      sponsorBlock.endSponsorBlockDraft()
    })
    events.addEventListener('toggleSponsorBlockSubmissionMenu', () => {
      if (sponsorBlock.sponsorBlockSubmissionMenuOpen.value) {
        sponsorBlock.closeSponsorBlockSubmissionMenu()
      } else {
        sponsorBlock.openSponsorBlockSubmissionMenu()
      }
    })
    events.addEventListener('cancelSponsorBlockSegment', () => {
      sponsorBlock.cancelCurrentSponsorBlockDraft()
    })
    events.addEventListener('clearSponsorBlockSegments', () => {
      sponsorBlock.clearSponsorBlockDrafts()
    })
    events.addEventListener('skipToSponsorBlockHighlight', () => {
      sponsorBlock.skipToSponsorBlockHighlight()
    })

    provideAbRepeatContexts()
    provideCopyVideoUrlContext()
    setUpQuickPlaybackRateBar()

    registerOwnElements({
      events,
      props,
      mediaTabId,
      mediaKey,
      isLive,
      isFullscreenOrFullWindow: presentation.isFullscreenOrFullWindow,
      isPlayerFullscreenOrFullWindow: presentation.isPlayerFullscreenOrFullWindow,
      // Android's rotation fullscreen and iOS's fullscreen are full window.
      rotateScreenAvailable: presentation.fullscreenOrFullWindow,
      findMatchingTextTrack,
      selectCaptionTranslation: captionTracks.selectCaptionTranslation,
      isShownAsMainCaption: secondaryCaptions.isShownAsMainCaption,
      getSecondaryCaption: secondaryCaptions.getSecondaryCaption,
      selectSecondaryCaption: secondaryCaptions.selectSecondaryCaption,
      loadLocalCaption: captionTracks.loadLocalCaption,
      getCaptionTimingOffset: () => captionDisplay.getCaptionTimingOffset(),
      updateCaptionTiming: captionDisplay.updateCaptionTiming,
      resetCaptionSettings,
      toggleCaptions: captionTracks.toggleCaptions,
      currentChapterTitle,
      chaptersAvailable,
      showChaptersOverlay: chaptersOverlay.showChaptersOverlay,
      currentChapterEndSeconds,
      ambientMode,
      updateAmbientMode,
      musicVisualizer: musicAudio.musicVisualizer,
      updateMusicVisualizer,
      musicMode,
      videoZoom: videoZoomGestures.videoZoom,
      updateVideoZoom: videoZoomGestures.updateVideoZoom,
      volumeBoost: audioGains.volumeBoost,
      updateVolumeBoost: audioGains.updateVolumeBoost,
      monoAudio: audioGains.monoAudio,
      lightsOff,
      hideVideo,
      updateHideVideo,
      mirrorVideo,
      videoRotation,
      setVideoRotation,
      skipSilence: musicAudio.skipSilence,
      updateSkipSilence: musicAudio.updateSkipSilence,
      voiceOverTranslation: voiceOver.voiceOverTranslation,
      sleepTimer,
      seekHistory: seekHistoryNavigation.seekHistory,
      seekHistoryChapters: seekHistoryNavigation.seekHistoryChapters,
      getSponsorBlockHighlightState: sponsorBlock.getSponsorBlockHighlightState,
      showPlaybackRateAdjustedTimestamp,
    }, registerOwnElement)

    sponsorBlock.updateSponsorBlockSubmissionState()
    sponsorBlock.updateSponsorBlockHighlightState()
  }

  function registerAudioTrackSelection() {
    /** @implements {shaka.extern.IUIElement.Factory} */
    class AudioTrackSelectionFactory {
      create(rootElement, controls) {
        return new AudioTrackSelection(rootElement, controls, audioTracks.handleAudioTrackPicked)
      }
    }

    const audioTrackSelectionFactory = new AudioTrackSelectionFactory()

    registerOwnElement(shakaControls, 'ft_audio_tracks', audioTrackSelectionFactory)
    registerOwnElement(shakaOverflowMenu, 'ft_audio_tracks', audioTrackSelectionFactory)
  }

  function registerAutoplayToggle() {
    events.addEventListener('toggleAutoplay', () => {
      emit('toggle-autoplay')
    })

    /**
     * @implements {shaka.extern.IUIElement.Factory}
     */
    class AutoplayToggleFactory {
      create(rootElement, controls) {
        return new AutoplayToggle(props.autoplayToggleEnabled, events, rootElement, controls)
      }
    }

    const autoplayToggleFactory = new AutoplayToggleFactory()

    registerOwnElement(shakaControls, 'ft_autoplay_toggle', autoplayToggleFactory)
    registerOwnElement(shakaOverflowMenu, 'ft_autoplay_toggle', autoplayToggleFactory)
  }

  function registerTheatreModeButton() {
    events.addEventListener('toggleTheatreMode', () => {
      emit('toggle-theatre-mode')
    })

    /**
     * @implements {shaka.extern.IUIElement.Factory}
     */
    class TheatreModeButtonFactory {
      create(rootElement, controls) {
        return new TheatreModeButton(props.useTheatreMode, events, rootElement, controls)
      }
    }

    const theatreModeButtonFactory = new TheatreModeButtonFactory()

    registerOwnElement(shakaControls, 'ft_theatre_mode', theatreModeButtonFactory)
    registerOwnElement(shakaOverflowMenu, 'ft_theatre_mode', theatreModeButtonFactory)
  }

  function registerStatsButton() {
    events.addEventListener('setStatsVisibility', (/** @type {CustomEvent} */ event) => {
      playerStats.showStats.value = event.detail

      if (playerStats.showStats.value) {
        playerStats.gatherInitialStatsValues()
      }
    })

    /**
     * @implements {shaka.extern.IUIElement.Factory}
     */
    class StatsButtonFactory {
      create(rootElement, controls) {
        return new StatsButton(playerStats.showStats.value, events, rootElement, controls)
      }
    }

    registerOwnElement(shakaContextMenu, 'ft_stats', new StatsButtonFactory())
  }

  function updateHideVideo(value) {
    store.commit('setTabHideVideo', { tabId: mediaTabId, value })
  }

  /** @type {(() => void) | null} */
  let removeAbRepeatContext = null
  /** @type {(() => void) | null} */
  let removeLoopButtonContext = null

  /** Lets this player's A-B repeat and loop controls resolve its state, see setAbRepeatContext(). */
  function provideAbRepeatContexts() {
    const controls = getUi()?.getControls()
    if (controls) {
      removeAbRepeatContext?.()
      removeAbRepeatContext = setAbRepeatContext(controls, {
        start: abRepeat.abRepeatStart,
        end: abRepeat.abRepeatEnd,
        enabled: abRepeat.abRepeatEnabled,
        validation: abRepeat.abRepeatValidation,
        validationMessage: abRepeat.abRepeatValidationMessage,
        setCurrentBoundary: abRepeat.setCurrentAbRepeatBoundary,
        toggle: abRepeat.toggleAbRepeat,
        clear: abRepeat.clearAbRepeat,
        getShortcut: action => ({
          start: KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SET_AB_REPEAT_START,
          end: KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SET_AB_REPEAT_END,
          clear: KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.CLEAR_AB_REPEAT,
        })[action],
      })
      removeLoopButtonContext?.()
      removeLoopButtonContext = setLoopButtonContext(controls, {
        isEnabled: () => videoLoop.loopActive.value,
        // The A-B repeat entry replaces the loop entry in the menu while a
        // range exists, unless it is hidden.
        isVisible: location => location !== 'overflow' || !abRepeat.abRepeatAvailable.value ||
          store.getters.getHiddenPlayerMenuControls.includes('abRepeat'),
        subscribe: callback => watch([abRepeat.abRepeatAvailable, abRepeat.abRepeatEnabled], callback),
        toggle: videoLoop.toggleLoop,
      })
    }
  }

  /** @type {(() => void) | null} */
  let removeCopyVideoUrlContext = null

  /** @type {(() => void) | null} */
  let removeQuickPlaybackRateBarContext = null

  function provideCopyVideoUrlContext() {
    /**
     * @returns {number}
     */
    function getCurrentTimestamp() {
      const currentTime = Math.floor(video.value?.currentTime ?? 0)
      return Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0
    }

    /**
     * @param {'youtube' | 'invidious'} backend
     * @param {boolean} includeTimestamp
     * @returns {string}
     */
    function getVideoUrl(backend, includeTimestamp) {
      if (props.externalUrl) return includeTimestamp ? appendTimestamp(props.externalUrl, getCurrentTimestamp()) : props.externalUrl
      const videoUrl = backend === 'invidious'
        ? getInvidiousVideoUrl(store.getters.getCurrentInvidiousInstanceUrl, props.videoId, shareablePlaylistId.value)
        : getYoutubeVideoShareUrl(props.videoId, shareablePlaylistId.value)

      if (!includeTimestamp) {
        return videoUrl
      }

      return appendTimestamp(videoUrl, getCurrentTimestamp())
    }

    /**
     * @param {'youtube' | 'invidious'} backend
     * @param {boolean} includeTimestamp
     * @returns {string | null}
     */
    function getCopySuccessMessage(backend, includeTimestamp) {
      if (includeTimestamp) {
        return t('Share.Timestamp Link Copied')
      }

      if (props.externalUrl) return null
      return backend === 'invidious'
        ? t('Share.Invidious URL copied to clipboard')
        : t('Share.YouTube URL copied to clipboard')
    }

    /**
     * @param {'youtube' | 'invidious'} backend
     * @param {boolean} includeTimestamp
     * @returns {string}
     */
    function getCopyLabel(backend, includeTimestamp) {
      const baseLabel = props.externalUrl
        ? t('Share.Copy Link')
        : backend === 'invidious'
          ? t('Video.Copy Invidious Link')
          : t('Video.Copy YouTube Link')

      if (!includeTimestamp) {
        return baseLabel
      }

      return `${baseLabel} (${t('Share.Include Timestamp')})`
    }

    // The button factory is registered on shaka's renderer-global element
    // registry, so it can't close over this instance's state. Expose this
    // instance's URL/label resolvers keyed by its own `Controls` object, which
    // the button resolves at click time (see CopyVideoUrlButton).
    const controls = getUi()?.getControls()
    if (controls) {
      removeCopyVideoUrlContext?.()
      removeCopyVideoUrlContext = setCopyVideoUrlContext(controls, {
        getVideoUrl,
        getLabel: getCopyLabel,
        getSuccessMessage: getCopySuccessMessage
      })
    }
  }

  function registerSkipButtons() {
    // Only offer skipping where there actually is a video to skip to. The watch
    // view knows where those come from, a playlist or the watch queue.
    const canSkipNext = toRef(props, 'canSkipNext')
    const canSkipPrevious = toRef(props, 'canSkipPrevious')

    // skip to next video button
    events.addEventListener('nextVideo', () => {
      emit('skip-to-next')
    })

    class SkipNextButtonFactory {
      create(rootElement, controls) {
        return new SkipButton(events, canSkipNext, rootElement, controls, 'next')
      }
    }

    const skipNextButtonFactory = new SkipNextButtonFactory()

    registerOwnElement(shakaControls, 'ft_skip_next', skipNextButtonFactory)
    registerOwnBigElement('ft_skip_next', skipNextButtonFactory)
    registerOwnElement(shakaOverflowMenu, 'ft_skip_next', skipNextButtonFactory)

    // skip to previous video button
    events.addEventListener('previousVideo', () => {
      emit('skip-to-prev')
    })

    class SkipPreviousButtonFactory {
      create(rootElement, controls) {
        return new SkipButton(events, canSkipPrevious, rootElement, controls, 'previous')
      }
    }

    const skipPreviousButtonFactory = new SkipPreviousButtonFactory()

    registerOwnElement(shakaControls, 'ft_skip_previous', skipPreviousButtonFactory)
    registerOwnBigElement('ft_skip_previous', skipPreviousButtonFactory)
    registerOwnElement(shakaOverflowMenu, 'ft_skip_previous', skipPreviousButtonFactory)
  }

  function setUpQuickPlaybackRateBar() {
    events.addEventListener('quickPlaybackRateUserSet', (/** @type {CustomEvent} */ event) => {
      const playbackRate = normalizePlaybackRate(event.detail)

      if (playbackRate === null) {
        return
      }

      playbackSpeed.setPlaybackRate(playbackRate)
    })

    events.addEventListener('removeChannelPlaybackSpeed', () => {
      removeChannelPreference(store, props.channelId, 'playbackSpeed')
    })

    events.addEventListener('saveChannelPlaybackSpeed', () => {
      emit('save-channel-playback-speed')
    })

    const controls = getUi()?.getControls()
    if (controls) {
      removeQuickPlaybackRateBarContext?.()
      removeQuickPlaybackRateBarContext = setQuickPlaybackRateBarContext(controls, {
        getPlaybackRateOptions: () => quickPlaybackSpeedBarOptions.value,
        getDisplayedPlaybackRate: playbackSpeed.getCurrentPlaybackRate,
        getSavedChannelPlaybackRate: () => savedChannelPlaybackRate.value,
        getCanSaveChannelPlaybackSpeed: () => canManuallySaveChannelPlaybackRate.value,
        events
      })
    }
  }

  /**
   * As shaka-player doesn't let you unregister custom control factories,
   * overwrite them with `null` instead so the referenced objects
   * (e.g. {@linkcode events}, {@linkcode fullWindowEnabled}) can get garbage collected
   */
  function cleanUpCustomPlayerControls() {
    removeAbRepeatContext?.()
    removeAbRepeatContext = null

    removeLoopButtonContext?.()
    removeLoopButtonContext = null

    removeCopyVideoUrlContext?.()
    removeCopyVideoUrlContext = null

    removeQuickPlaybackRateBarContext?.()
    removeQuickPlaybackRateBarContext = null

    releaseOwnControls()
  }

  return {
    registerOwnElement,
    activateOwnControls,
    hasOwnControls,
    rebuildOwnControls,
    registerOwnControls,
    registerAudioTrackSelection,
    registerAutoplayToggle,
    registerTheatreModeButton,
    registerStatsButton,
    updateHideVideo,
    registerSkipButtons,
    cleanUpCustomPlayerControls,
  }
}

/** @typedef {ReturnType<typeof usePlayerControls>} PlayerControls */
