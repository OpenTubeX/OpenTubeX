import { getFocusedControlPath, restoreControlFocus } from '../../../helpers/player/controlFocus'
import { isRebuildingControls } from './customControlRegistry'
import { computed, nextTick, ref, watch } from 'vue'
import shaka from 'shaka-player'
import store from '../../../store/index'
import { usesInvidiousInstance } from '../../../../apiBackends'
import {
  CONTROL_BAR_BUTTON_DEFINITIONS,
  DEFAULT_CONTROL_BAR_BUTTONS,
  getRemovedControlBarButtons,
} from '../../../helpers/controlBarButtons'
import { removeFromArrayIfExists } from '../../../helpers/utils'
import { CAPTION_FONT_FAMILIES } from '../../../helpers/player/caption-settings'
import {
  PLAYBACK_RATE_SLIDER_MIN,
  PLAYBACK_RATE_SLIDER_STEP,
  getPlaybackRatePresets,
} from '../../../helpers/player/playbackRates'
import { hasCoarsePointer, hasTouchScreen } from '../../../helpers/touchScreen'
import { isMobilePlayer } from './useMobileFullscreenGestures'

const TrackLabelFormat = shaka.ui.Overlay.TrackLabelFormat

function getBigButtons(showPlayButton, mobile) {
  if (!mobile && !showPlayButton) return []
  // The skip buttons hide themselves while there is nothing to skip to.
  return ['ft_skip_previous', 'play_pause', 'ft_skip_next']
}

const OVERFLOW_MENU_BUTTON_SELECTOR = '.shaka-overflow-menu-button'

/**
 * Decides which controls the player offers, in the control bar, the menus and on the video, and rebuilds them when that changes.
 * @param {import('./playerContext').PlayerContext & {
 *   audioGains: import('./useAudioGains').AudioGains,
 *   captionTracks: import('./useCaptionTracks').CaptionTracks,
 *   controlBarWidth: import('./useControlBarWidth').ControlBarWidth,
 *   controlIcons: import('./useControlStateIcons').ControlStateIcons,
 *   controlPanelLayout: ReturnType<typeof import('./useAdaptiveControlPanelLayout').useAdaptiveControlPanelLayout>,
 *   fullscreenOrientation: import('./useFullscreenOrientation').FullscreenOrientation,
 *   mediaSession: import('./useMediaSession').MediaSession,
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   overflowMenuLayout: import('./useOverflowMenuLayout').OverflowMenuLayout,
 *   playbackSpeed: import('./usePlayerPlaybackRate').PlayerPlaybackRate,
 *   playerConfig: import('./usePlayerConfig').PlayerConfig,
 *   seekHistoryNavigation: import('./useSeekHistory').SeekHistory,
 *   sponsorBlock: import('./useSponsorBlockSegments').SponsorBlockSegments,
 *   videoZoomGestures: ReturnType<typeof import('./useVideoZoom').useVideoZoom>,
 *   voiceOver: import('./useVoiceOver').VoiceOver,
 *   getAndroidFullscreenHost: () => any,
 *   hasMultipleAudioTracks: import('vue').Ref<boolean>,
 *   hasOwnControls: () => boolean,
 *   mirrorVideoPossible: import('vue').ComputedRef<any>,
 *   rebuildOwnControls: (rebuild: () => void) => void,
 *   rotateVideoPossible: import('vue').ComputedRef<any>,
 *   showMonoAudioToggle: import('vue').ComputedRef<any>,
 *   videoVolumeMouseScroll: import('vue').ComputedRef<boolean>,
 * }} options
 */
export function usePlayerUiConfiguration({
  props,
  container,
  video,
  isLive,
  hasLoaded,
  seekingIsPossible,
  getPlayer,
  getUi,
  audioGains,
  captionTracks,
  controlBarWidth,
  controlIcons,
  controlPanelLayout,
  fullscreenOrientation,
  mediaSession,
  musicAudio,
  overflowMenuLayout,
  playbackSpeed,
  playerConfig,
  seekHistoryNavigation,
  sponsorBlock,
  videoZoomGestures,
  voiceOver,
  getAndroidFullscreenHost,
  hasMultipleAudioTracks,
  hasOwnControls,
  mirrorVideoPossible,
  rebuildOwnControls,
  rotateVideoPossible,
  showMonoAudioToggle,
  videoVolumeMouseScroll,
}) {
  const showRotateScreenButton = computed(() => !!process.env.IS_CAPACITOR && store.getters.getShowRotateScreenButton)

  // Set when a UI reconfigure is requested while the player is not loaded, so
  // it can be flushed once loading finishes (see configureUI).
  let pendingUiReconfigure = false
  // Serialized uiConfig last passed to ui.configure. Every configure rebuilds
  // all controls, so unchanged configurations are not applied again.
  let appliedUiConfigKey = ''

  const showSkipSilenceButton = computed(() => {
    return !process.env.IS_IOS && store.getters.getShowSkipSilenceButton
  })

  const showInvidiousShareOptions = computed(() => {
    return usesInvidiousInstance(store.getters.getBackendPreference, store.getters.getBackendFallback)
  })

  const contextMenuElements = computed(() => {
    const elements = [
      'ft_loop',
      'ft_copy_youtube_video_url'
    ]

    // A moment of a live stream doesn't stay where the link names it
    if (props.externalUrl) return [...elements, ...(props.isLive ? [] : ['ft_copy_youtube_video_url_at_current_time']), 'ft_stats']

    elements.push('ft_copy_youtube_video_url_at_current_time')

    if (showInvidiousShareOptions.value) {
      elements.push(
        'ft_copy_invidious_video_url',
        'ft_copy_invidious_video_url_at_current_time'
      )
    }

    elements.push('ft_stats')

    return elements
  })

  /**
   * Shaka's double-click fullscreen option also covers double taps, which
   * toggle fullscreen by accident while tapping to show the controls. Keep it
   * only where a mouse is the main input.
   * @param {boolean} mobile
   */
  function isDoubleClickForFullscreenEnabled(mobile) {
    return !props.shortsPlayer && !mobile && !hasCoarsePointer()
  }

  const uiConfig = computed(() => {
    const mobile = isMobilePlayer()
    // Shorts keep their own top controls, which rely on the default buttons.
    const controlBarButtons = props.shortsPlayer ? DEFAULT_CONTROL_BAR_BUTTONS : store.getters.getControlBarButtons
    const controlPanelElements = [
      ...(!mobile ? ['ft_skip_previous', 'play_pause', 'ft_skip_next', 'mute', 'volume'] : []),
      'time_and_duration',
      'ft_playback_adjusted_time',
      // Chapters often arrive after the controls are built, so the button
      // hides itself while there are none instead of forcing a rebuild.
      // On the control bar, the button sits next to the time.
      ...((!controlBarWidth.onlyUseOverFlowMenu.value || mobile) && !props.shortsPlayer && controlBarButtons.includes('chapters') ? ['ft_chapters'] : []),
      'ft_sponsorblock_highlight',
      'spacer'
    ]

    /** @type {shaka.extern.UIConfiguration} */
    const uiConfig = {
      addSeekBar: seekingIsPossible.value,
      controlPanelElements: controlPanelElements,
      bigButtons: getBigButtons(store.getters.getDisplayVideoPlayButton, mobile),
      // Shaka's mobile defaults turn the spinner off for their buffering play
      // button, which our center play button replaces.
      showBufferingSpinner: true,
      // Mobile audio artwork uses the same tap-to-toggle controls as video.
      showUIAlwaysOnAudioOnly: !mobile,
      topControlPanelElements: [],
      overflowMenuButtons: [],
      contextMenuElements: contextMenuElements.value,
      customContextMenu: !mobile,
      // Shorts have interactive controls over nearly the entire video
      // surface. Do not let Shaka interpret rapid control clicks as a
      // request to enter fullscreen.
      doubleClickForFullscreen: isDoubleClickForFullscreenEnabled(mobile),
      // Side double taps on touch screens. In the mobile player,
      // useMobileFullscreenGestures.js handles the taps and reuses Shaka's
      // seek indicators.
      seekOnTaps: store.getters.getEnableDoubleTapSeek && hasTouchScreen(),

      // only set this to label when we actually have labels, so that the warning doesn't show up
      // about it being set to labels, but that the audio tracks don't have labels
      trackLabelFormat: hasMultipleAudioTracks.value ? TrackLabelFormat.LABEL : TrackLabelFormat.LANGUAGE_ROLE,
      // Only set it to label if we added the captions ourselves,
      // some live streams come with subtitles in the DASH manifest, but without labels
      textTrackLabelFormat: props.captions.length > 0 || captionTracks.localCaptions.value.length > 0
        ? TrackLabelFormat.LABEL
        : TrackLabelFormat.LANGUAGE,
      displayInVrMode: playerConfig.useVrMode.value,
      // VR180 streams show a half sphere. Their initialization segments tell whether the eyes
      // are side by side and give the mesh, see applyVrLayout, which replaces this default.
      defaultVrProjectionMode: props.vrProjection === 'VR180' ? 'halfequirectangular' : 'equirectangular',
      defaultVrStereoLayout: props.vrProjection === 'VR180' ? 'left-right' : 'mono',
      enableVrPad: false,

      // The player has its own ones, see usePlaybackRate.js and useUpNextPrompt.js.
      holdToSpeedUpRate: 0,
      showUpNext: false,

      // Only the options that the caption settings can save, see caption-settings.js.
      captionsFontStyles: Object.values(CAPTION_FONT_FAMILIES).map(fontFamily => ({ fontFamily })),
      captionsStyleElements: [
        'captions-font-family',
        'captions-font-color',
        'captions-size',
        'captions-background-color',
        'captions-background-opacity',
        'captions-character-edge-style',
        'captions-font-opacity',
        'captions-position',
        'captions-style-reset',
      ],
    }

    const pictureInPictureElement = process.env.IS_ANDROID
      ? 'ft_android_picture_in_picture'
      : 'ft_picture_in_picture'
    const qualityElement = props.format === 'legacy' ? 'ft_legacy_quality' : 'quality'
    const controlBarElements = {
      quality: qualityElement,
      audioTracks: 'ft_audio_tracks',
      playbackRate: 'playback_rate',
      loop: 'ft_loop',
      screenshot: 'ft_screenshot',
      timestampNote: 'ft_timestamp_note',
      timestampMarker: 'ft_timestamp_marker',
      autoplay: 'ft_autoplay_toggle',
      hideVideo: 'ft_hide_video',
      captions: 'ft_caption_toggle',
      menu: 'overflow_menu',
      pictureInPicture: pictureInPictureElement,
      theatreMode: 'ft_theatre_mode',
      fullWindow: 'ft_full_window',
      rotateScreen: 'ft_rotate_screen',
      fullscreen: 'fullscreen',
    }
    const hiddenMenuControls = new Set(store.getters.getHiddenPlayerMenuControls)
    const menuElements = {
      ...controlBarElements,
      // The caption toggle on the control bar keeps the caption menu.
      captions: 'captions',
      sleepTimer: 'ft_sleep_timer',
      seekHistory: 'ft_seek_history',
      chapters: 'ft_chapters',
      skipSilence: 'ft_skip_silence',
      voiceOverTranslation: 'ft_voice_over_translation',
      musicVisualizer: 'ft_music_visualizer',
      musicMode: 'ft_music_mode',
      ambientMode: 'ft_ambient_mode',
      lightsOff: 'ft_lights_off',
      videoZoom: 'ft_video_zoom',
      mirrorVideo: 'ft_mirror_video',
      rotateVideo: 'ft_rotate_video',
      volumeBoost: 'ft_volume_boost',
      monoAudio: 'ft_mono_audio',
      abRepeat: 'ft_ab_repeat',
      lockControls: 'ft_lock_controls',
    }
    // Without the full screen title, which opens the video information, the
    // menu offers it instead. It only shows in full screen and full window.
    const showVideoInfoMenuItem = props.shortsPlayer || (store.getters.getHideFullscreenVideoTitle && !props.externalUrl)
    /** @param {(id: string) => boolean} include */
    const menuControls = include => store.getters.getPlayerMenuControls
      .filter(id => !hiddenMenuControls.has(id) && include(id))
      .map(id => menuElements[id])

    // Shorts always use their custom top controls and hide Shaka's standard
    // control panel. Keep every applicable action in the overflow menu even
    // when full-window mode makes the player wide enough for the desktop
    // control layout.
    if (controlBarWidth.onlyUseOverFlowMenu.value || props.shortsPlayer) {
      // The overflow menu holds the other buttons.
      const compactButtons = ['timestampMarker', 'captions', 'menu', 'rotateScreen', 'fullscreen', ...(mobile && !props.shortsPlayer ? ['pictureInPicture'] : [])]
      // The compact controls of phones keep the chapters next to the time,
      // so the menu leaves them out. A narrow phone control bar hides its
      // picture in picture, caption, and Rotate Screen buttons
      // (`useAdaptiveControlPanelLayout`), so the menu keeps those, as it keeps
      // the marker button.
      const chaptersNextToTime = mobile && !props.shortsPlayer && controlBarButtons.includes('chapters')
      uiConfig.overflowMenuButtons = [
        ...(showVideoInfoMenuItem ? ['ft_video_info'] : []),
        ...menuControls(id => id !== 'theatreMode' && !(id === 'chapters' && chaptersNextToTime) &&
          !(id === 'autoplay' && props.shortsPlayer) &&
          !(id === 'fullWindow' && process.env.IS_CAPACITOR)),
        'recenter_vr',
        'toggle_stereoscopic',
      ]

      uiConfig.controlPanelElements.push(
        ...((props.shortsPlayer || mobile) && store.getters.getUseQuickPlaybackSpeedBar && playbackSpeed.showPlaybackRateControls.value
          ? ['ft_quick_playback_rate_bar']
          : []),
        ...controlBarButtons.filter(id => compactButtons.includes(id)).map(id => controlBarElements[id])
      )
    } else {
      uiConfig.controlPanelElements.push(
        ...(store.getters.getUseQuickPlaybackSpeedBar && playbackSpeed.showPlaybackRateControls.value ? ['ft_quick_playback_rate_bar'] : []),
        'ft_sponsorblock_open_menu',
        'ft_sponsorblock_clear',
        'ft_sponsorblock_start',
        'ft_sponsorblock_cancel',
        'ft_sponsorblock_end',
        ...controlBarButtons.filter(id => id !== 'chapters').map(id => controlBarElements[id])
      )

      // Buttons removed from the control bar join the overflow menu. The
      // caption menu stays with the caption toggle.
      const controlBarIds = new Set(CONTROL_BAR_BUTTON_DEFINITIONS.map(({ id }) => id))
      const removedButtons = new Set(getRemovedControlBarButtons(controlBarButtons))
      uiConfig.overflowMenuButtons.push(
        ...(showVideoInfoMenuItem ? ['ft_video_info'] : []),
        ...menuControls(id => id === 'captions' || !controlBarIds.has(id) || removedButtons.has(id)),
        'recenter_vr',
        'toggle_stereoscopic',
      )
    }

    if (!playbackSpeed.showPlaybackRateControls.value) {
      removeFromArrayIfExists(uiConfig.controlPanelElements, 'playback_rate')
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'playback_rate')
    }

    if (!store.getters.getEnableScreenshot || musicAudio.audioOnlyMedia.value) {
      removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_screenshot')
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_screenshot')
    }

    // A live stream has no stable time to link to
    if (!store.getters.getEnableTimestampNotes || isLive.value) {
      for (const element of ['ft_timestamp_note', 'ft_timestamp_marker']) {
        removeFromArrayIfExists(uiConfig.controlPanelElements, element)
        removeFromArrayIfExists(uiConfig.overflowMenuButtons, element)
      }
    }

    if (props.externalUrl) {
      for (const element of [
        'ft_sponsorblock_highlight',
        'ft_sponsorblock_open_menu',
        'ft_sponsorblock_clear',
        'ft_sponsorblock_start',
        'ft_sponsorblock_cancel',
        'ft_sponsorblock_end'
      ]) {
        removeFromArrayIfExists(uiConfig.controlPanelElements, element)
      }
    }

    // Keep the control mounted when a panel can make theatre mode available.
    if (!props.liveChatAvailable && !props.theatrePossible && props.chapters.length === 0 && (props.externalUrl || !sponsorBlock.useSponsorBlock.value)) {
      removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_theatre_mode')
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_theatre_mode')
    }

    if (!props.autoplayPossible) {
      removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_autoplay_toggle')
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_autoplay_toggle')
    }

    if (musicAudio.audioOnlyMedia.value) {
      removeFromArrayIfExists(uiConfig.controlPanelElements, pictureInPictureElement)
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, pictureInPictureElement)
    }

    if (musicAudio.audioOnlyMedia.value || playerConfig.useVrMode.value) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_ambient_mode')
    }

    if (!store.getters.getShowHideVideoToggle || playerConfig.useVrMode.value) {
      removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_hide_video')
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_hide_video')
    }

    if (!musicAudio.audioPlayerMode.value) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_music_visualizer')
    }

    if (!videoZoomGestures.videoZoomPossible.value) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_video_zoom')
    }

    if (!audioGains.volumeBoostPossible.value) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_volume_boost')
    }

    if (!showMonoAudioToggle.value) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_mono_audio')
    }

    if (!store.getters.getShowLightsOffToggle) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_lights_off')
    }

    if (!mirrorVideoPossible.value) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_mirror_video')
    }

    if (!rotateVideoPossible.value) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_rotate_video')
    }

    // Shorts swipe between videos instead of entering full screen.
    if (!process.env.IS_ANDROID || props.shortsPlayer) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_lock_controls')
    }

    if (!showRotateScreenButton.value || props.shortsPlayer) {
      removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_rotate_screen')
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_rotate_screen')
    }

    if (!store.getters.getShowMusicModeToggle) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_music_mode')
    }

    if (!showSkipSilenceButton.value || isLive.value) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_skip_silence')
    }

    if (!voiceOver.voiceOverTranslationAvailable.value) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_voice_over_translation')
    }

    if (isLive.value) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'loop')
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_loop')
      removeFromArrayIfExists(uiConfig.controlPanelElements, 'ft_loop')
    }

    if (isLive.value || store.getters.getDisableAbRepeat) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_ab_repeat')
    }

    if (!seekHistoryNavigation.seekHistoryAvailable.value) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'ft_seek_history')
    }

    if (!playerConfig.useVrMode.value) {
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'recenter_vr')
      removeFromArrayIfExists(uiConfig.overflowMenuButtons, 'toggle_stereoscopic')
    }

    return uiConfig
  })

  /**
   * For the first call we want to set initial values for options that may change later,
   * as well as setting the options that we won't change again.
   *
   * For all subsequent calls we only want to reconfigure the options that have changed.
   * e.g. due to the active format changing or the user changing settings
   * @param {boolean} firstTime
   */
  function configureUI(firstTime = false) {
    configurePlayerControls(focusPath => applyUIConfiguration(firstTime, focusPath))
  }

  /** @param {(focusPath: ReturnType<typeof getFocusedControlPath>) => void} configure */
  function configurePlayerControls(configure) {
    // DASH and audio start loading before this player registers its controls.
    // A rebuild in that gap would use another player's factories, whose
    // controls need context this player has not set yet. The first
    // configureUI(true) applies the current configuration once they exist.
    if (!getUi() || !getPlayer() || !hasOwnControls()) return
    if (isRebuildingControls()) {
      nextTick(() => {
        configurePlayerControls(configure)
      })
      return
    }
    // The rebuild replaces the focused control, and the focus would fall to the
    // page, where a TV remote's center press pauses the video instead.
    const focusPath = getFocusedControlPath(container.value)
    rebuildOwnControls(() => configure(focusPath))

    restoreControlFocus(container.value, focusPath, OVERFLOW_MENU_BUTTON_SELECTOR)
  }

  /** Whether the player built its own controls, which stay hidden until then */
  const controlsBuilt = ref(false)

  /**
   * Fades in the controls once they are first built, like Shaka does when it
   * shows them again. Runs after the callbacks that add the icons in the same frame.
   */
  function fadeInControls() {
    controlsBuilt.value = true
    requestAnimationFrame(() => {
      const controlsContainer = getUi()?.getControls()?.getControlsContainer()
      if (!controlsContainer?.hasAttribute('shown')) return

      // The icons scheduled another layout, which shows the glass behind the right buttons
      controlPanelLayout.flushControlPanelLayout()

      // Give the controls the style of hidden ones to fade from. They are shown
      // again before anything observes it, so Shaka needs no `showingui` event.
      controlsContainer.classList.add('ft-controls-without-transitions')
      controlsContainer.removeAttribute('shown')
      controlsContainer.getBoundingClientRect()
      controlsContainer.classList.remove('ft-controls-without-transitions')
      controlsContainer.setAttribute('shown', 'true')
    })
  }

  /**
   * @param {boolean} firstTime
   * @param {ReturnType<typeof getFocusedControlPath>} [focusPath]
   */
  function applyUIConfiguration(firstTime, focusPath = null) {
    // Shaka rebuilds every control element on configure, and several of them
    // dereference the attached player immediately (e.g. the playback rate
    // selection reads player.getPlaybackRate()). While the player is detached
    // or mid-(re)load — the async mount gap, a format switch, or a SABR reload
    // (LOAD_INTERRUPTED) — that rebuild throws synchronously. Because these
    // reconfigures run inside Vue reactive effects, the exception reaches the
    // tab's error boundary and takes the whole tab down. Defer any non-initial
    // reconfigure until the player is loaded again, then flush it once.
    if (!firstTime && (!getPlayer() || !hasLoaded.value)) {
      pendingUiReconfigure = true
      return
    }

    // This rebuild applies any reconfigure deferred while unloaded.
    pendingUiReconfigure = false
    appliedUiConfigKey = JSON.stringify(uiConfig.value)

    const reopenPhoneOptions = !firstTime && !!container.value?.querySelector('.phonePlayerOptions[open]')

    if (firstTime) {
      /** @type {shaka.extern.UIConfiguration} */
      const firstTimeConfig = {
        customContextMenu: true,
        contextMenuElements: contextMenuElements.value,
        enableTooltips: true,
        seekBarColors: {
          // shaka-player's chapter markers only show up part of the time for the DASH and audio formats
          // the issue is clearly on the FreeTube side as shaka-player's demo page works fine and they show up all the time for the legacy formats.
          // As I have spent way too much time debugging it and still cannot make sense of it, we'll stick with FreeTube's own chapter markers for now.
          chapters: 'transparent',
          played: 'var(--seekbar-played-color, var(--primary-color))'
        },
        showAudioCodec: false,
        // Paused media needs a visible way to resume on both desktop and touch devices.
        showUIOnPaused: true,
        // YouTube offers the same resolutions in several codecs, which shaka-player lists
        // separately, so show the codec for both playback engines.
        showVideoCodec: true,
        volumeBarColors: {
          level: 'var(--primary-color)'
        },
        mediaSession: {
          // The WatchVideoInfo component handles that
          handleMetadata: false,
          // Need to override the default list so it doesn't override the next and previous video handlers in the WatchVideoPlaylist component.
          supportedActions: [
            'pause',
            'play',
            'seekbackward',
            'seekforward',
            'seekto'
          ]
        },

        // these have their own watchers
        enableFullscreenOnRotation: fullscreenOrientation.shakaFullscreenOnRotationEnabled.value,
        fullScreenElement: getAndroidFullscreenHost() ?? container.value,
        // Android rotation is owned by the native orientation preference.
        // A second WebView lock races it and ignores portrait-only fullscreen.
        forceLandscapeOnFullscreen: !process.env.IS_ANDROID,
        playbackRateSliderMax: playbackSpeed.maxVideoPlaybackRate.value,
        // The slider is finer than the interval, which the - and + buttons use.
        playbackRateSliderMin: PLAYBACK_RATE_SLIDER_MIN,
        playbackRateSliderStep: PLAYBACK_RATE_SLIDER_STEP,
        playbackRates: getPlaybackRatePresets(playbackSpeed.maxVideoPlaybackRate.value),
        tapSeekDistance: store.getters.getDefaultSkipInterval,

        // we have our own ones (shaka-player's ones are quite limited)
        enableKeyboardPlaybackControls: false,

        // TODO: enable this when electron gets document PiP support
        // https://github.com/electron/electron/issues/39633
        documentPictureInPicture: {
          enabled: false
        }
      }

      if (document.pictureInPictureEnabled) {
        firstTimeConfig.mediaSession.supportedActions.push('enterpictureinpicture')
      }

      // Combine the config objects so we only need to do one configure call
      // as shaka-player recreates the UI when you call configure
      Object.assign(firstTimeConfig, uiConfig.value)

      getUi().configure(firstTimeConfig)
    } else {
      getUi().configure(uiConfig.value)
    }

    if (reopenPhoneOptions) {
      requestAnimationFrame(() => {
        const controlsContainer = getUi()?.getControls().getControlsContainer()
        const menu = controlsContainer?.querySelector('.shaka-overflow-menu')
        if (menu?.classList.contains('shaka-hidden')) {
          getUi().getControls().showUI()
          // The sheet then keeps the focus in the menu instead of focusing its close button.
          if (focusPath) menu.dataset.ftMenuKeepFocus = ''
          controlsContainer.querySelector(OVERFLOW_MENU_BUTTON_SELECTOR)?.click()
          // Opening the menu focuses its first item.
          restoreControlFocus(container.value, focusPath)
        }
      })
    }

    // Shaka recreates its media-session handlers on configure. Re-apply the
    // logical-tab owner handlers so an inactive player cannot take them over.
    mediaSession.registerMediaSessionHandlers()

    // Shaka recreates the controls on configure, but its quality badge is not populated
    // until the next player or submenu event.
    if (hasLoaded.value) {
      getUi().getControls().dispatchEvent(new shaka.util.FakeEvent('submenuclose'))
    }

    controlIcons.syncPlayPauseControlIcons()
    controlIcons.syncMuteControlIcons(video.value.muted || video.value.volume === 0)
    controlIcons.syncPipToggleState(document.pictureInPictureElement === video.value)

    if (firstTime) fadeInControls()
  }

  watch(uiConfig, (newValue) => {
    if (getUi() && JSON.stringify(newValue) !== appliedUiConfigKey) {
      configureUI()
    }
  })

  watch(() => store.getters.getAppFont, async () => {
    if (!getUi()) return
    // Resolve the new font before waiting for its glyphs to finish loading.
    container.value?.getBoundingClientRect()
    await document.fonts.ready
    const controlPanel = container.value?.querySelector('.shaka-controls-button-panel')
    if (controlPanel instanceof HTMLElement) {
      controlPanelLayout.scheduleControlPanelLayout(controlPanel)
    }
    if (overflowMenuLayout.getOverflowMenuElement()) {
      overflowMenuLayout.scheduleOverflowMenuLabelTitles(overflowMenuLayout.getOverflowMenuElement())
    }
  }, { flush: 'post' })

  // Reapply any reconfigure that was deferred while the player was unloaded,
  // now that it is loaded again and rebuilding the controls is safe.
  watch(hasLoaded, (loaded) => {
    if (loaded && pendingUiReconfigure && getUi() && getPlayer()) {
      pendingUiReconfigure = false
      configureUI()
    }
  })

  watch(videoVolumeMouseScroll, (newValue, oldValue) => {
    if (newValue !== oldValue && getUi()) {
      configureUI()
    }
  })

  watch(() => store.getters.getVideoPlaybackRateMouseScroll, (newValue, oldValue) => {
    if (newValue !== oldValue && getUi()) {
      configureUI()
    }
  })

  watch(() => store.getters.getVideoSkipMouseScroll, (newValue, oldValue) => {
    if (newValue !== oldValue && getUi()) {
      configureUI()
    }
  })

  return { controlsBuilt, configureUI, configurePlayerControls }
}

/** @typedef {ReturnType<typeof usePlayerUiConfiguration>} PlayerUiConfiguration */
