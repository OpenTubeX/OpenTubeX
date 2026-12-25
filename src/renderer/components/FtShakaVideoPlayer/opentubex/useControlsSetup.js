import { watch } from 'vue'
import { mirrorControlStates } from '../../../helpers/player/controlStateAttributes'
import store from '../../../store/index'

/**
 * Shaka moves its sliders itself and cancels their `pointerdown`, so that the
 * browser doesn't move them too. It leaves the press alone while a slider is
 * disabled because the controls are hidden. Lifting the finger shows the
 * controls, and the mouse events that the browser then sends for the tap could
 * reach the slider after it was enabled: the video jumped to the tapped spot.
 * @param {MouseEvent} event
 */
function keepBrowserFromMovingSlider(event) {
  if (event.target instanceof Element && event.target.matches('.shaka-range-element')) event.preventDefault()
}

/**
 * Adds the player's own behavior to Shaka's controls each time Shaka has built them.
 * @param {import('./playerContext').PlayerContext & {
 *   abRepeat: ReturnType<typeof import('./useAbRepeat').useAbRepeat>,
 *   containerClicks: import('./useControlsContainerClicks').ControlsContainerClicks,
 *   controlIcons: import('./useControlStateIcons').ControlStateIcons,
 *   controlPanelLayout: ReturnType<typeof import('./useAdaptiveControlPanelLayout').useAdaptiveControlPanelLayout>,
 *   endedScreen: import('./useEndedScreen').EndedScreen,
 *   fullscreenButtonSync: import('./useFullscreenButton').FullscreenButton,
 *   fullscreenPanels: import('./useFullscreenPanels').FullscreenPanels,
 *   fullscreenTitle: import('./useFullscreenTitle').FullscreenTitle,
 *   gestures: import('./useMobileGestures').MobileGestures,
 *   mouseScroll: import('./useMouseScrollGestures').MouseScrollGestures,
 *   overflowMenuLayout: import('./useOverflowMenuLayout').OverflowMenuLayout,
 *   playerConfig: import('./usePlayerConfig').PlayerConfig,
 *   pointerGestures: import('./useVideoPointerGestures').VideoPointerGestures,
 *   popularityGraph: import('./usePopularityGraph').PopularityGraph,
 *   seekBarMarkers: import('./useSeekBarMarkers').SeekBarMarkers,
 *   seekBarPreview: import('./useSeekBarPreview').SeekBarPreview,
 *   shortsControls: import('./useShortsControls').ShortsControls,
 *   sponsorBlock: import('./useSponsorBlockSegments').SponsorBlockSegments,
 *   sponsorBlockMarkers: import('./useSponsorBlockMarkers').SponsorBlockMarkers,
 *   systemBars: import('./useAndroidSystemBars').AndroidSystemBars,
 *   timestampNotes: import('./useTimestampNotes').TimestampNotes,
 *   videoVolumeMouseScroll: import('vue').ComputedRef<boolean>,
 * }} options
 */
export function useControlsSetup({
  props,
  t,
  container,
  hasLoaded,
  getUi,
  abRepeat,
  containerClicks,
  controlIcons,
  controlPanelLayout,
  endedScreen,
  fullscreenButtonSync,
  fullscreenPanels,
  fullscreenTitle,
  gestures,
  mouseScroll,
  overflowMenuLayout,
  playerConfig,
  pointerGestures,
  popularityGraph,
  seekBarMarkers,
  seekBarPreview,
  shortsControls,
  sponsorBlock,
  sponsorBlockMarkers,
  systemBars,
  timestampNotes,
  videoVolumeMouseScroll,
}) {
  function updateMouseScrollListeners() {
    const controlsContainer = getUi()?.getControls()?.getControlsContainer()
    if (!controlsContainer) return

    controlsContainer.removeEventListener('wheel', mouseScroll.handleControlsContainerWheel)
    controlsContainer.removeEventListener('click', containerClicks.handleControlsContainerClick, true)
    if (playerConfig.useVrMode.value) return

    if (videoVolumeMouseScroll.value || store.getters.getVideoSkipMouseScroll || store.getters.getVideoPlaybackRateMouseScroll) {
      controlsContainer.addEventListener('wheel', mouseScroll.handleControlsContainerWheel)
    }

    if (store.getters.getVideoPlaybackRateMouseScroll) {
      controlsContainer.addEventListener('click', containerClicks.handleControlsContainerClick, true)
    }
  }

  watch([
    videoVolumeMouseScroll,
    () => store.getters.getVideoSkipMouseScroll,
    () => store.getters.getVideoPlaybackRateMouseScroll,
  ], updateMouseScrollListeners)

  function addUICustomizations() {
    /** @type {HTMLDivElement} */
    const controlsContainer = getUi().getControls().getControlsContainer()
    systemBars.observeFullscreenControlsVisibility(controlsContainer)
    controlIcons.syncPlaybackRateToggleState()

    const controls = getUi().getControls()
    controls.removeEventListener('submenuopen', systemBars.handleSubMenuOpen)
    controls.removeEventListener('submenuclose', systemBars.handleSubMenuClose)
    controls.addEventListener('submenuopen', systemBars.handleSubMenuOpen)
    controls.addEventListener('submenuclose', systemBars.handleSubMenuClose)
    cleanupControlStates?.()
    cleanupControlStates = mirrorControlStates(container.value, controlsContainer)

    controlsContainer.removeEventListener('pointerdown', pointerGestures.handleTemporaryPlaybackRatePointerDown, true)
    controlsContainer.removeEventListener('pointerleave', pointerGestures.handleTemporaryPlaybackRatePointerLeave)
    controlsContainer.removeEventListener('click', pointerGestures.handleTemporaryPlaybackRateClick, true)
    controlsContainer.removeEventListener('mousedown', containerClicks.handleFullscreenTitleMouseDown, true)
    controlsContainer.removeEventListener('mousedown', keepBrowserFromMovingSlider, true)
    controlsContainer.removeEventListener('dblclick', containerClicks.handleControlsContainerDoubleClick, true)

    controlsContainer.addEventListener('pointerdown', pointerGestures.handleTemporaryPlaybackRatePointerDown, true)
    controlsContainer.addEventListener('pointerleave', pointerGestures.handleTemporaryPlaybackRatePointerLeave)
    controlsContainer.addEventListener('click', pointerGestures.handleTemporaryPlaybackRateClick, true)
    controlsContainer.addEventListener('mousedown', containerClicks.handleFullscreenTitleMouseDown, true)
    controlsContainer.addEventListener('mousedown', keepBrowserFromMovingSlider, true)
    controlsContainer.addEventListener('dblclick', containerClicks.handleControlsContainerDoubleClick, true)

    updateMouseScrollListeners()

    // Chromium moves a touch onto the nearest element within the finger's reach
    // that responds to taps, unless the touched element responds itself. Over
    // the video, the touched element is the controls container, which contains
    // the seek bar, so a touch just above the seek bar of a short player seeked
    // instead of starting a swipe. This surface below the controls responds to
    // taps itself, which keeps such touches on the video. Its events bubble to
    // the controls container like before.
    controlsContainer.querySelector(':scope > .playerTouchSurface')?.remove()
    const touchSurface = document.createElement('div')
    touchSurface.className = 'playerTouchSurface'
    touchSurface.addEventListener('click', () => {})
    controlsContainer.prepend(touchSurface)

    // title overlay when the video fills the screen or window
    // placing this inside the controls container so that we can fade it in and out at the same time as the controls
    fullscreenTitle.setFullscreenTitleOverlay(document.createElement('h1'))
    fullscreenTitle.getFullscreenTitleOverlay().textContent = fullscreenTitle.shownTitle.value
    fullscreenTitle.getFullscreenTitleOverlay().className = 'playerFullscreenTitleOverlay shaka-no-propagation shaka-show-controls-on-mouse-over'
    fullscreenTitle.getFullscreenTitleOverlay().dir = 'auto'
    if (props.externalUrl) {
      fullscreenTitle.getFullscreenTitleOverlay().classList.add('passiveTitle')
    } else {
      fullscreenTitle.getFullscreenTitleOverlay().role = 'button'
      fullscreenTitle.getFullscreenTitleOverlay().tabIndex = 0
      fullscreenTitle.getFullscreenTitleOverlay().ariaLabel = `${t('Video.Metadata', 'Video information')}: ${fullscreenTitle.shownTitle.value}`
      fullscreenTitle.getFullscreenTitleOverlay().ariaExpanded = String(fullscreenPanels.dockedPanels.metadata.shown)

      const toggleFullscreenMetadata = (event) => {
        event.stopPropagation()
        if (event instanceof MouseEvent) {
          if (gestures.consumeMobileTitleClickSuppression()) {
            event.preventDefault()
            return
          }
          containerClicks.rememberFullscreenTitleClick(event)
        }
        if (props.shortsPhonePanels) shortsControls.requestShortsPhonePanel('metadata')
        else fullscreenPanels.setDockedPanel('metadata', !fullscreenPanels.dockedPanels.metadata.shown)
      }
      fullscreenTitle.getFullscreenTitleOverlay().addEventListener('click', toggleFullscreenMetadata)
      fullscreenTitle.getFullscreenTitleOverlay().addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') {
          return
        }
        event.preventDefault()
        toggleFullscreenMetadata(event)
      })
    }
    controlsContainer.appendChild(fullscreenTitle.getFullscreenTitleOverlay())

    if (hasLoaded.value && props.chapters.length > 0) {
      seekBarMarkers.createChapterMarkers()
    }
    abRepeat.refreshAbRepeatMarkers()
    timestampNotes.refreshTimestampNoteMarkers()

    seekBarPreview.setupChapterPreview()
    seekBarPreview.setupSeekBarTooltip()
    popularityGraph.refreshPopularityGraph()

    const fullscreenButton = controlsContainer.querySelector('.shaka-fullscreen-button')
    if (fullscreenButton instanceof HTMLElement) {
      fullscreenButton.removeEventListener('click', fullscreenButtonSync.handleFullscreenButtonClick, true)
      fullscreenButton.addEventListener('click', fullscreenButtonSync.handleFullscreenButtonClick, true)
    }
    fullscreenButtonSync.syncFullscreenButtonState()

    if (sponsorBlock.useSponsorBlock.value && (sponsorBlock.getSponsorBlockSegments().length > 0 || sponsorBlock.sponsorBlockCompleteDraftSegments.value.length > 0)) {
      sponsorBlockMarkers.refreshSponsorBlockMarkers()
    }

    sponsorBlock.updateSponsorBlockSubmissionState()
    controlPanelLayout.setupAdaptiveControlPanelLayout()
    overflowMenuLayout.setupOverflowMenuLayout(controlsContainer)
    endedScreen.controlsRebuilds.value++
  }

  let cleanupControlStates = null

  return {
    addUICustomizations,
    getCleanupControlStates: () => cleanupControlStates,
    setCleanupControlStates: value => { cleanupControlStates = value },
  }
}

/** @typedef {ReturnType<typeof useControlsSetup>} ControlsSetup */
