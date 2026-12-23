import { computed, ref } from 'vue'
import shaka from 'shaka-player'
import { addOverlayScrollbars, removeOverlayScrollbars } from '../../../helpers/overlayScrollbars'
import { updateSponsorBlockSeekBarState } from '../../../helpers/player/sponsorBlockSeekBar'

/**
 * The controls that only Shorts have, such as the buttons at their top, their captions switch, and the context menu.
 * @param {import('./playerContext').PlayerContext & {
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   toggleCaptions: () => boolean,
 *   togglePlayerFullScreen: () => void,
 * }} options
 */
export function useShortsControls({
  props,
  emit,
  events,
  container,
  video,
  hasLoaded,
  getPlayer,
  getUi,
  presentation,
  toggleCaptions,
  togglePlayerFullScreen,
}) {
  const shortsMuted = ref(false)
  const shortsCaptionsAvailable = ref(false)
  const shortsCaptionsEnabled = ref(false)

  /**
   * Shaka stops refreshing its seek bar while its controls are hidden, but
   * Shorts keep the seek bar visible. Keep that visible progress in sync
   * without interfering while Shaka is showing or operating the controls.
   * @param {number} currentTime
   */
  function updateHiddenShortsSeekBar(currentTime) {
    const controls = getUi()?.getControls()
    if (!props.shortsPlayer || !hasLoaded.value || !getPlayer() || !controls ||
        controls.getControlsContainer().hasAttribute('shown') || controls.isSeeking()) {
      return
    }

    const seekBarContainer = container.value?.querySelector('.shaka-seek-bar-container')
    const seekBar = seekBarContainer?.querySelector('.shaka-seek-bar')
    if (!(seekBarContainer instanceof HTMLElement) || !(seekBar instanceof HTMLInputElement)) {
      return
    }

    const seekRange = getPlayer().seekRange()
    const seekRangeSize = seekRange.end - seekRange.start
    if (seekRangeSize <= 0) {
      return
    }

    const clampedCurrentTime = Math.min(Math.max(currentTime, seekRange.start), seekRange.end)
    const buffered = video.value.buffered
    const bufferedEnd = buffered.length > 0
      ? Math.min(buffered.end(buffered.length - 1), seekRange.end)
      : clampedCurrentTime
    const playedPercent = (clampedCurrentTime - seekRange.start) / seekRangeSize * 100
    const bufferedPercent = Math.max(
      playedPercent,
      (bufferedEnd - seekRange.start) / seekRangeSize * 100
    )
    const colors = getUi().getConfiguration().seekBarColors
    const gradient = [
      'to right',
      `${colors.played} 0%`,
      `${colors.played} ${playedPercent}%`,
      `${colors.buffered} ${playedPercent}%`,
      `${colors.buffered} ${bufferedPercent}%`,
      `${colors.base} ${bufferedPercent}%`,
      `${colors.base} 100%`,
    ]

    seekBar.min = seekRange.start.toString()
    seekBar.max = seekRange.end.toString()
    seekBar.value = clampedCurrentTime.toString()
    seekBarContainer.style.background = `linear-gradient(${gradient.join(', ')})`
    updateSponsorBlockSeekBarState(seekBarContainer)
  }

  function toggleShortsMuted() {
    video.value.muted = !video.value.muted
  }

  function syncShortsCaptionsEnabled() {
    const textTracks = getPlayer()?.getTextTracks() ?? []
    shortsCaptionsAvailable.value = textTracks.length > 0
    shortsCaptionsEnabled.value = textTracks.some(track => track.active)
  }

  function toggleShortsCaptions() {
    if (toggleCaptions()) {
      syncShortsCaptionsEnabled()
    }
  }

  function openShortsOverflowMenu(event) {
    const buttonRect = event.currentTarget.getBoundingClientRect()
    const controlsContainer = getUi()?.getControls().getControlsContainer()
    const containerRect = controlsContainer?.getBoundingClientRect() ??
      container.value.getBoundingClientRect()
    container.value.style.setProperty(
      '--shorts-menu-top',
      `${buttonRect.bottom - containerRect.top + 8}px`
    )
    container.value.style.setProperty(
      '--shorts-menu-right',
      `${containerRect.right - buttonRect.right}px`
    )
    container.value?.querySelector('.shaka-overflow-menu-button')?.click()
  }

  function resetShortsOverflowMenu() {
    const controls = getUi()?.getControls()
    controls?.dispatchEvent(new shaka.util.FakeEvent('submenuclose'))
    controls?.getControlsContainer()
      .querySelectorAll('.shaka-overflow-menu, .shaka-settings-menu')
      .forEach(menu => menu.classList.add('shaka-hidden'))
    container.value?.style.removeProperty('--shorts-menu-top')
    container.value?.style.removeProperty('--shorts-menu-right')
  }

  /** @type {HTMLElement | null} */
  let shortsContextMenuElement = null

  function positionShortsContextMenu() {
    if (!props.shortsPlayer || !container.value) {
      return
    }

    const playerContainer = container.value
    const contextMenu = playerContainer.querySelector('.shaka-context-menu')
    // A short player limits the menu's height, so it can scroll
    if (contextMenu instanceof HTMLElement && contextMenu !== shortsContextMenuElement) {
      if (shortsContextMenuElement) removeOverlayScrollbars(shortsContextMenuElement)
      shortsContextMenuElement = contextMenu
      addOverlayScrollbars(contextMenu)
    }
    contextMenu?.style.removeProperty('--shorts-context-menu-x')
    contextMenu?.style.removeProperty('--shorts-context-menu-y')

    requestAnimationFrame(() => {
      if (!contextMenu || contextMenu.classList.contains('shaka-hidden')) {
        return
      }

      const gap = 8
      const containerRect = playerContainer.getBoundingClientRect()
      const menuRect = contextMenu.getBoundingClientRect()
      const minLeft = containerRect.left + gap
      const maxRight = containerRect.right - gap
      const minTop = containerRect.top + gap
      const maxBottom = containerRect.bottom - gap
      const translateX = menuRect.left < minLeft
        ? minLeft - menuRect.left
        : Math.min(0, maxRight - menuRect.right)
      const translateY = menuRect.top < minTop
        ? minTop - menuRect.top
        : Math.min(0, maxBottom - menuRect.bottom)

      contextMenu.style.setProperty('--shorts-context-menu-x', `${translateX}px`)
      contextMenu.style.setProperty('--shorts-context-menu-y', `${translateY}px`)
    })
  }

  /** @type {HTMLElement | null} */
  let shortsQuickPlaybackRatePanel = null
  let lastShortsQuickPlaybackRateOpacity = ''

  function setShortsQuickPlaybackRateOpacity(panel, value) {
    if (shortsQuickPlaybackRatePanel && shortsQuickPlaybackRatePanel !== panel) {
      shortsQuickPlaybackRatePanel.style.removeProperty('--shorts-quick-playback-rate-bar-opacity')
      lastShortsQuickPlaybackRateOpacity = ''
    }
    shortsQuickPlaybackRatePanel = panel
    if (!panel) {
      lastShortsQuickPlaybackRateOpacity = ''
      return
    }
    if (lastShortsQuickPlaybackRateOpacity === value) return
    lastShortsQuickPlaybackRateOpacity = value
    if (value === '') {
      panel.style.removeProperty('--shorts-quick-playback-rate-bar-opacity')
    } else {
      panel.style.setProperty('--shorts-quick-playback-rate-bar-opacity', value)
    }
  }

  /**
   * Fade the Shorts quick playback controls in as the pointer approaches
   * without adding an invisible element that intercepts clicks.
   * @param {MouseEvent} event
   */
  function updateShortsQuickPlaybackRateBarProximity(event) {
    const playerContainer = container.value
    if (!playerContainer) {
      return
    }

    if (!props.shortsPlayer) {
      if (lastShortsQuickPlaybackRateOpacity !== '') {
        setShortsQuickPlaybackRateOpacity(shortsQuickPlaybackRatePanel, '')
      }
      return
    }

    const target = event.target instanceof Element ? event.target : null
    const playbackRateBar = playerContainer.querySelector('.ft-quick-playback-rate-bar')
    const panel = playbackRateBar?.parentElement instanceof HTMLElement ? playbackRateBar.parentElement : null
    const seekBarTarget = target?.closest('.shaka-seek-bar-container')
    const focusedElement = document.activeElement
    if (
      seekBarTarget &&
      focusedElement instanceof HTMLElement &&
      playbackRateBar?.contains(focusedElement)
    ) {
      focusedElement.blur()
    }

    if (!playbackRateBar || !panel || seekBarTarget) {
      setShortsQuickPlaybackRateOpacity(panel, '0')
      return
    }

    const proximity = 36
    const bounds = playbackRateBar.getBoundingClientRect()
    const distanceX = Math.max(bounds.left - event.clientX, 0, event.clientX - bounds.right)
    const distanceY = Math.max(bounds.top - event.clientY, 0, event.clientY - bounds.bottom)
    const distance = Math.hypot(distanceX, distanceY)
    const opacity = Math.max(0, 1 - (distance / proximity))

    setShortsQuickPlaybackRateOpacity(panel, opacity.toFixed(3))
  }

  // A Short already fills a phone held upright. One that is still in the
  // fullscreen it entered in landscape keeps the button to leave it.
  const showShortsFullscreenButton = computed(() =>
    !process.env.IS_CAPACITOR || !props.shortsPhonePanels || presentation.isFullscreen.value)

  function toggleShortsFullscreen() {
    togglePlayerFullScreen()
  }

  function requestShortsPhonePanel(panel) {
    if (presentation.isNativeFullscreenActive()) getUi()?.getControls().toggleFullScreen()
    if (presentation.fullWindowEnabled.value) events.dispatchEvent(new CustomEvent('setFullWindow', { detail: false }))
    emit('open-phone-panel', panel)
  }

  function releaseShortsContextMenu() {
    if (shortsContextMenuElement) {
      removeOverlayScrollbars(shortsContextMenuElement)
      shortsContextMenuElement = null
    }
  }

  return {
    shortsMuted,
    shortsCaptionsAvailable,
    shortsCaptionsEnabled,
    updateHiddenShortsSeekBar,
    toggleShortsMuted,
    syncShortsCaptionsEnabled,
    toggleShortsCaptions,
    openShortsOverflowMenu,
    resetShortsOverflowMenu,
    positionShortsContextMenu,
    getShortsQuickPlaybackRatePanel: () => shortsQuickPlaybackRatePanel,
    setShortsQuickPlaybackRateOpacity,
    updateShortsQuickPlaybackRateBarProximity,
    showShortsFullscreenButton,
    toggleShortsFullscreen,
    requestShortsPhonePanel,
    releaseShortsContextMenu,
  }
}

/** @typedef {ReturnType<typeof useShortsControls>} ShortsControls */
