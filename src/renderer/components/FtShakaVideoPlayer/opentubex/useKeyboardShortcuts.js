import { isAppHidden } from '../../../helpers/appVisibility.js'
import { watch } from 'vue'
import store from '../../../store/index'
import { KeyboardShortcuts } from '../../../../constants'
import { ROTATION_LABELS } from '../player-components/VideoRotationSelection'
import { isRendered as isElementRendered } from '../../../helpers/rendered'
import { turnVideoRotation } from '../../../helpers/player/videoRotation'
import { matchesKeyboardShortcut } from '../../../helpers/keyboardShortcuts'
import { isMenuTarget, moveMenuFocus } from '../../../helpers/player/menuFocus'
import { AB_REPEAT_VALUE_CHANGE_ICON } from './useAbRepeat'
import { playMedia } from './playMedia'

const TEMPORARY_PLAYBACK_RATE_KEYBOARD_SOURCE = 'keyboard'

const NAVIGATION_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End']

/**
 * @param {EventTarget | null} target
 */
function isEditableTarget(target) {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  // The seekbar keeps focus after scrubbing and must still allow player shortcuts.
  if (target.classList.contains('shaka-seek-bar') || target.closest('.scrollMiniPlayerControls')) {
    return false
  }

  return target.classList.contains('ft-input') ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.getAttribute('role') === 'combobox' ||
    target.isContentEditable
}

/**
 * @param {KeyboardEvent} event
 * @returns {boolean}
 */
function isSpaceKey(event) {
  return event.key === ' ' || event.key.toLowerCase() === 'spacebar'
}

/**
 * Handles the keyboard shortcuts, TV remote keys and gamepad actions while the player is active.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackState: import('./playbackState').PlaybackState,
 *   abRepeat: ReturnType<typeof import('./useAbRepeat').useAbRepeat>,
 *   captionTracks: import('./useCaptionTracks').CaptionTracks,
 *   controlIcons: import('./useControlStateIcons').ControlStateIcons,
 *   fullscreenActions: import('./useFullscreenActions').FullscreenActions,
 *   fullscreenPanels: import('./useFullscreenPanels').FullscreenPanels,
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   playbackSpeed: import('./usePlayerPlaybackRate').PlayerPlaybackRate,
 *   playerConfig: import('./usePlayerConfig').PlayerConfig,
 *   playerControls: import('./usePlayerControls').PlayerControls,
 *   playerInterface: import('./usePlayerInterface').PlayerInterface,
 *   playerStats: import('./usePlayerStats').PlayerStats,
 *   playerVolume: import('./usePlayerVolume').PlayerVolume,
 *   pointerGestures: import('./useVideoPointerGestures').VideoPointerGestures,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   screenshots: import('./useScreenshots').Screenshots,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   seekHistoryNavigation: import('./useSeekHistory').SeekHistory,
 *   seeking: import('./useSeeking').Seeking,
 *   sponsorBlock: import('./useSponsorBlockSegments').SponsorBlockSegments,
 *   timestampNotes: import('./useTimestampNotes').TimestampNotes,
 *   valueChangePopup: import('./useValueChangePopup').ValueChangePopup,
 *   videoZoomGestures: ReturnType<typeof import('./useVideoZoom').useVideoZoom>,
 *   activeLegacyFormat: import('vue').ShallowRef<object | null>,
 *   hideVideo: import('vue').ComputedRef<any>,
 *   holdPlaybackRateMultiplier: import('vue').ComputedRef<number>,
 *   lightsOff: import('vue').ComputedRef<any>,
 *   navigateChapters: (action: "next" | "previous" | "restart") => number | null,
 *   pauseWhenMuted: ReturnType<typeof import('../../../helpers/player/pauseWhenMuted').createPauseWhenMutedController>,
 *   rotateVideoPossible: import('vue').ComputedRef<any>,
 *   setVideoRotation: (value: number) => void,
 *   tvOverlayRequested: import('vue').Ref<boolean>,
 *   tvUpNextFocused: import('vue').Ref<boolean>,
 *   videoPlaybackRateInterval: import('vue').ComputedRef<number>,
 *   videoRotation: import('vue').ComputedRef<any>,
 * }} options
 */
export function useKeyboardShortcuts({
  props,
  emit,
  t,
  mediaTabId,
  events,
  container,
  video,
  isActiveTab,
  isLive,
  hasLoaded,
  playbackEnded,
  getPlayer,
  getUi,
  playbackState,
  abRepeat,
  captionTracks,
  controlIcons,
  fullscreenActions,
  fullscreenPanels,
  musicAudio,
  playbackSpeed,
  playerConfig,
  playerControls,
  playerInterface,
  playerStats,
  playerVolume,
  pointerGestures,
  presentation,
  screenshots,
  scrollMiniPlayer,
  seekHistoryNavigation,
  seeking,
  sponsorBlock,
  timestampNotes,
  valueChangePopup,
  videoZoomGestures,
  activeLegacyFormat,
  hideVideo,
  holdPlaybackRateMultiplier,
  lightsOff,
  navigateChapters,
  pauseWhenMuted,
  rotateVideoPossible,
  setVideoRotation,
  tvOverlayRequested,
  tvUpNextFocused,
  videoPlaybackRateInterval,
  videoRotation,
}) {
  // Whether the last click or focus was outside the video, such as in the
  // comments, which with navigationKeysFollowFocus gives the page its
  // navigation keys back. The panels docked over a full window video count as
  // outside it.
  let pageHasNavigationKeys = false

  /**
   * @param {number} step
   */
  function frameByFrame(step) {
    if (musicAudio.audioOnlyMedia.value || !seeking.canSeek()) {
      return
    }

    pauseWhenMuted.cancelResume()
    video.value.pause()

    /** @type {number} */
    let fps
    if (props.format === 'legacy') {
      fps = activeLegacyFormat.value.fps
    } else {
      fps = getPlayer().getVariantTracks().find(track => track.active).frameRate
    }

    const frameTime = 1 / fps
    const dist = frameTime * step
    seeking.seekBySeconds(dist, true)
  }

  // Blur player buttons to remove :focus-visible state, preventing tooltips from staying visible
  const buttonWithTooltipClasses = [
    'shaka-play-button',
    'shaka-fullscreen-button',
    'shaka-mute-button',
    'shaka-pip-button',
    'full-window-button',
    'theatre-button',
    'screenshot-button',
    'timestamp-note-button',
    'timestamp-marker-button',
    'rotate-screen-button',
  ]
  function blurTooltipButtons() {
    const element = document.activeElement
    if (buttonWithTooltipClasses.some(className => element.classList.contains(className))) {
      element.blur()
    }
  }

  /**
   * @param {KeyboardEvent} event
   */
  function keyboardShortcutKeyupHandler(event) {
    // Releasing a held seek key seeks to where it got to.
    if (event.code === seeking.getHeldSeekKey()) seeking.commitPendingSeek()

    if (!isActiveTab.value || !isSpaceKey(event)) {
      return
    }

    const wasPending = playbackSpeed.isTemporaryPlaybackRateHoldPending(TEMPORARY_PLAYBACK_RATE_KEYBOARD_SOURCE)
    const wasActive = playbackSpeed.isTemporaryPlaybackRateSourceActive(TEMPORARY_PLAYBACK_RATE_KEYBOARD_SOURCE)

    if (!wasPending && !wasActive) {
      return
    }

    event.preventDefault()
    playbackSpeed.finishTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_KEYBOARD_SOURCE)

    if (wasPending && !wasActive && getPlayer() && hasLoaded.value && video.value) {
      video.value.paused ? video.value.play() : video.value.pause()
      blurTooltipButtons()
    }
  }

  function handleTemporaryPlaybackRateFocusLoss() {
    playbackSpeed.cancelTemporaryPlaybackRateHolds()
    pointerGestures.setTemporaryPlaybackRatePointerId(null)
    pointerGestures.setTemporaryPlaybackRatePointerCancelled(false)
    pointerGestures.setSuppressTemporaryPlaybackRateClick(false)
  }

  function handleTemporaryPlaybackRateVisibilityChange() {
    if (isAppHidden()) {
      handleTemporaryPlaybackRateFocusLoss()
    }
  }

  /**
   * A TV remote's D-pad moves the focus, and its own keys change the volume. It
   * seeks only from the video or its seek bar, and moves between the two with
   * up and down.
   * @param {KeyboardEvent} event
   * @returns {boolean} true when the player's shortcuts must not handle the key
   */
  function handleTelevisionRemoteKey(event) {
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight':
        return !isVideoOrSeekBar(event.target)
      case 'ArrowUp':
      case 'ArrowDown':
        if (moveFocusBetweenVideoAndSeekBar(event.target, event.key === 'ArrowUp' ? 'up' : 'down')) {
          event.preventDefault()
        }
        return true
      default:
        return false
    }
  }

  /**
   * Gamepads send no keys, so gamepadNavigation.js asks the focused element
   * first. Like a TV remote's D-pad, they play and seek from the video, and move
   * between it and its seek bar with up and down.
   * @param {CustomEvent<{ action: 'up' | 'down' | 'left' | 'right' | 'primary' | 'release', repeat: boolean, released?: string }>} event
   */
  function handleGamepadAction(event) {
    // Only a focus in this player sends these, which includes its mini player
    // over another tab.
    if (!getUi() || !getPlayer()) return
    const { action, repeat, released } = event.detail
    // Like the keys, playing or seeking from the video puts away what Back showed.
    if (['primary', 'left', 'right'].includes(action) && event.target === container.value) {
      tvOverlayRequested.value = false
    }
    switch (action) {
      case 'primary':
        if (event.target === container.value) {
          event.preventDefault()
          video.value.paused ? video.value.play() : video.value.pause()
        }
        break
      case 'left':
      case 'right':
        if (isVideoOrSeekBar(event.target)) {
          event.preventDefault()
          seekBySkipInterval(action === 'left' ? -1 : 1, 1, repeat)
          seeking.setHeldSeekKey(repeat ? `gamepad:${action}` : null)
        }
        break
      case 'release':
        // Releasing the held direction seeks to where it got to.
        if (seeking.getHeldSeekKey() === `gamepad:${released}`) seeking.commitPendingSeek()
        break
      case 'up':
      case 'down':
        if (moveFocusBetweenVideoAndSeekBar(event.target, action)) {
          event.preventDefault()
        }
        break
    }
  }

  /**
   * Shaka moves the focus through its menus with the arrow keys as a list. Move
   * it by position instead, since tiles and options can share a row.
   * @param {KeyboardEvent} event
   * @returns {boolean} whether Shaka must leave the key alone
   */
  function handleMenuKey(event) {
    // The D-pad moves by position everywhere, see gamepadNavigation.js
    return store.getters.getTelevision || moveMenuFocus(event)
  }

  /** @param {EventTarget | null} target */
  function isVideoOrSeekBar(target) {
    return target === container.value || (target instanceof Element && target.matches('.shaka-seek-bar') && container.value?.contains(target))
  }

  /**
   * Down from the video shows its controls and focuses the seek bar, and up from
   * the seek bar returns to the video.
   * @param {EventTarget | null} target
   * @param {'up' | 'down'} direction
   * @returns {boolean} whether the focus moves
   */
  function moveFocusBetweenVideoAndSeekBar(target, direction) {
    const seekBar = container.value?.querySelector('.shaka-seek-bar')
    if (direction === 'up') {
      // In the TV layout, up from the video reaches the actions beside it, such
      // as the comments, which show with the controls.
      if (target === container.value && store.getters.getTvLayout && presentation.fullWindowEnabled.value) {
        playerInterface.showOverlayControls()
        // The actions become visible a few frames after the controls show.
        const focusAction = (frames) => {
          const action = fullscreenPanels.fullscreenActionsElement.value?.querySelector('button:not(:disabled)')
          if (document.activeElement !== container.value || !(action instanceof HTMLElement)) return
          action.focus({ focusVisible: true })
          if (document.activeElement !== action && frames > 0) requestAnimationFrame(() => focusAction(frames - 1))
        }
        focusAction(10)
        return true
      }
      if (seekBar == null || target !== seekBar) return false
      container.value.focus({ focusVisible: true })
      return true
    }

    if (target !== container.value) return false
    playerInterface.showOverlayControls()
    if (seekBar == null || !isElementRendered(seekBar)) return false
    const focusSeekBar = () => {
      if (document.activeElement === container.value && !seekBar.disabled) {
        seekBar.focus({ focusVisible: true })
      }
    }
    // Shaka enables the seek bar in a task after it shows the controls.
    if (seekBar.disabled) {
      setTimeout(focusSeekBar)
    } else {
      focusSeekBar()
    }
    return true
  }

  /**
   * @param {-1 | 1} direction
   * @param {number} [intervals] How many skip intervals to seek by
   * @param {boolean} [held] Whether a held key repeats the seek, which then waits for its release
   */
  function seekBySkipInterval(direction, intervals = 1, held = false) {
    const multiplier = store.getters.getSeekIntervalMultiplyByPlaybackRate ? playbackSpeed.getCurrentPlaybackRate() : 1
    seeking.seekBySeconds(direction * store.getters.getDefaultSkipInterval * multiplier * intervals, false, true, true, held)
  }

  /**
   * @param {KeyboardEvent} event
   * @param {-1 | 1} direction
   * @param {number} [intervals] How many skip intervals to seek by
   */
  function seekByShortcut(event, direction, intervals = 1) {
    seekBySkipInterval(direction, intervals, event.repeat)
    // Only this key's release ends the held seek, not that of a key pressed meanwhile.
    seeking.setHeldSeekKey(event.repeat ? event.code : null)
  }

  /** @param {PointerEvent | FocusEvent} event */
  function trackNavigationKeysOwner(event) {
    const target = event.target
    if (!(target instanceof Element)) return
    const inPlayer = container.value?.contains(target) ?? false
    const inDock = inPlayer && target.closest('.fullscreenDockTheme') !== null
    // Dialogs and menus come and go over whatever had the keys, and so do the
    // backdrops that dismiss modal dialogs. In fullscreen, modal dialogs and
    // their backdrops open inside the player, so a modal one counts there too.
    if (!inDock && (document.querySelector('[aria-modal="true"]') ||
      (!inPlayer && target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [popover]')))) return
    // Typing into a field, such as the search box, does not choose the page.
    if (isEditableTarget(target)) return
    pageHasNavigationKeys = !inPlayer || inDock
  }

  /**
   * @param {KeyboardEvent} event
   */
  function isPageNavigationKey(event) {
    return pageHasNavigationKeys && NAVIGATION_KEYS.includes(event.key) &&
      !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
      store.getters.getNavigationKeysFollowFocus && !store.getters.getTelevision
  }

  /**
   * @param {KeyboardEvent} event
   */
  async function keyboardShortcutHandler(event) {
    // destroyPlayer() releases ui before the player finishes destroying.
    if (!getUi() || !getPlayer()) {
      return
    }
    // An open menu moved its focus with the key
    if (event.defaultPrevented && isMenuTarget(event.target)) {
      return
    }
    // Playing, pausing or seeking from the video puts the controls that Back showed away again.
    if (tvOverlayRequested.value && event.target === container.value && !['Escape', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      tvOverlayRequested.value = false
    }
    // A TV remote's D-pad still plays and seeks the mini player that follows to
    // another tab once it focuses that player.
    if (!isActiveTab.value && !(store.getters.getTelevision && event.target instanceof Element && container.value?.contains(event.target))) {
      return
    }

    if (isEditableTarget(event.target) || isEditableTarget(document.activeElement) || isPageNavigationKey(event)) {
      return
    }

    // A cross-tab mini player's controls belong to that player, not the active tab's.
    if (event.target instanceof Element && event.target.closest('.ftVideoPlayer') && !container.value?.contains(event.target)) {
      return
    }

    // Notice buttons, such as Retry now or Play now, and the note markers on the
    // seek bar activate like other buttons
    if ((isSpaceKey(event) || event.key === 'Enter') && event.target instanceof Element &&
      (event.target.closest('.streamRecoveryNotice button, .skippedSegment button, .timestampNoteMarker') ||
        // So do menu entries
        (event.target.closest('button') && isMenuTarget(event.target)))) {
      return
    }

    if (store.getters.getTelevision && handleTelevisionRemoteKey(event)) {
      return
    }

    const matches = shortcut => matchesKeyboardShortcut(event, shortcut)

    // exit fullscreen and/or fullwindow if keyboard shortcut modal is opened
    if (matches(KeyboardShortcuts.APP.GENERAL.SHOW_SHORTCUTS)) {
      event.preventDefault()

      if (getUi().getControls().isFullScreenEnabled()) {
        getUi().getControls().toggleFullScreen()
      }

      if (presentation.fullWindowEnabled.value) {
        events.dispatchEvent(new CustomEvent('setFullWindow', {
          detail: !presentation.fullWindowEnabled.value
        }))
      }

      return
    }

    // allow copying text
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
      return
    }

    // allow focusing on search bar without affecting the playback
    const searchShortcuts = KeyboardShortcuts.APP.GENERAL
    if ([
      searchShortcuts.FOCUS_SEARCH,
      searchShortcuts.FOCUS_SEARCH_ALT,
      searchShortcuts.FOCUS_SEARCH_ALT_MAC,
      searchShortcuts.FOCUS_SEARCH_ALT_SLASH,
    ].some(matches)) {
      return
    }

    const video_ = video.value

    // Skip to next video in playlist or recommended
    if (matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SKIP_TO_NEXT)) {
      event.preventDefault()
      emit('skip-to-next')
      return
    }

    // Skip to previous video in playlist
    if (matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SKIP_TO_PREV)) {
      event.preventDefault()
      emit('skip-to-prev')
      return
    }

    switch (true) {
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.FULLSCREEN):
        // Toggle full screen
        event.preventDefault()
        scrollMiniPlayer.togglePlayerFullScreen()
        blurTooltipButtons()
        break
      case event.key.toLowerCase() === 'escape':
        if (getUi()?.getControls().anyContextMenusAreOpen()) {
          event.preventDefault()
          getUi().getControls().hideContextMenus()
          break
        }
        // The TV layout plays only in full window, where Back first shows the
        // controls and what plays next, then leaves the video.
        if (presentation.fullWindowEnabled.value && store.getters.getTvLayout && !props.shortsPlayer) {
          event.preventDefault()
          // Panels beside the video, such as the comments, close first.
          if (fullscreenPanels.fullscreenDockOpen.value) {
            fullscreenPanels.closeAllDockedPanels()
            container.value?.focus({ focusVisible: true })
            break
          }
          if (tvOverlayRequested.value || tvUpNextFocused.value) {
            emit('tv-back')
          } else {
            tvOverlayRequested.value = true
            playerInterface.showOverlayControls()
            if (!container.value?.contains(document.activeElement)) container.value?.focus({ focusVisible: true })
          }
          break
        }
        // Exit full window
        if (presentation.fullWindowEnabled.value) {
          event.preventDefault()

          events.dispatchEvent(new CustomEvent('setFullWindow', {
            detail: false
          }))
        }
        break
      case !process.env.IS_CAPACITOR && matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.FULLWINDOW):
        // Toggle full window mode
        event.preventDefault()
        events.dispatchEvent(new CustomEvent('setFullWindow', {
          detail: !presentation.fullWindowEnabled.value
        }))
        blurTooltipButtons()
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.THEATRE_MODE):
        // Toggle theatre mode
        if (props.theatrePossible) {
          event.preventDefault()

          events.dispatchEvent(new CustomEvent('toggleTheatreMode', {
            detail: !props.useTheatreMode
          }))
        }
        blurTooltipButtons()
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.DECREASE_VIDEO_SPEED):
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.DECREASE_VIDEO_SPEED_ALT):
        // Decrease playback rate by user configured interval
        event.preventDefault()
        playbackSpeed.changePlayBackRate(-videoPlaybackRateInterval.value, true)
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.INCREASE_VIDEO_SPEED):
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.INCREASE_VIDEO_SPEED_ALT):
        // Increase playback rate by user configured interval
        event.preventDefault()
        playbackSpeed.changePlayBackRate(videoPlaybackRateInterval.value, true)
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.TOGGLE_NORMAL_PLAYBACK_SPEED):
        // Toggle between 1x and the previous playback speed
        event.preventDefault()
        playbackSpeed.toggleNormalPlaybackRate()
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.MUTE): {
        event.preventDefault()
        playerVolume.toggleMuted()
        const isMuted = video_.muted

        const messageIcon = isMuted ? 'volume-xmark' : 'volume-high'
        const message = isMuted ? '0%' : `${Math.round(video_.volume * 100)}%`
        valueChangePopup.showValueChange(message, messageIcon, { level: isMuted ? 0 : video_.volume })
        blurTooltipButtons()
        break
      }
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TOGGLE_HIDE_VIDEO): {
        if (!store.getters.getShowHideVideoToggle || playerConfig.useVrMode.value) break
        if (store.getters.isAnyPromptOpen) return
        event.preventDefault()
        if (event.repeat) break
        const hidden = !hideVideo.value
        playerControls.updateHideVideo(hidden)
        valueChangePopup.showValueChange(getUi().getControls().getLocalization().resolve(hidden ? 'ON' : 'OFF'), hidden ? 'video-slash' : 'video')
        blurTooltipButtons()
        break
      }
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TOGGLE_LIGHTS_OFF): {
        if (!store.getters.getShowLightsOffToggle) break
        if (store.getters.isAnyPromptOpen) return
        event.preventDefault()
        if (event.repeat) break
        const enabled = !lightsOff.value
        store.commit('setTabLightsOff', { tabId: mediaTabId, value: enabled })
        valueChangePopup.showValueChange(getUi().getControls().getLocalization().resolve(enabled ? 'ON' : 'OFF'), 'moon')
        blurTooltipButtons()
        break
      }
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.TOGGLE_SKIP_SILENCE): {
        if (process.env.IS_IOS) break
        if (store.getters.isAnyPromptOpen) return
        event.preventDefault()
        if (event.repeat) break
        const enabled = !musicAudio.skipSilence.value
        musicAudio.updateSkipSilence(enabled)

        // Only confirm the state that was actually applied to this tab.
        if (musicAudio.skipSilence.value !== enabled) {
          break
        }

        const localization = getUi().getControls().getLocalization()
        const message = localization.resolve(enabled ? 'ON' : 'OFF')
        valueChangePopup.showValueChange(message, ['forward-step', 'volume-xmark'], { invertContentOrder: true })
        blurTooltipButtons()
        break
      }
    }

    if (event.defaultPrevented) {
      return
    }

    if (!hasLoaded.value) {
      return
    }

    if (!store.getters.isAnyPromptOpen && !store.getters.getSettingsWindowOpen &&
      !sponsorBlock.sponsorBlockSubmissionPending.value) {
      const shortcuts = KeyboardShortcuts.VIDEO_PLAYER.SPONSORBLOCK
      const submissionActions = [
        [shortcuts.START_SPONSORBLOCK_SEGMENT, 'start', 'startSponsorBlockSegment'],
        [shortcuts.END_SPONSORBLOCK_SEGMENT, 'end', 'endSponsorBlockSegment'],
        [shortcuts.OPEN_SPONSORBLOCK_SUBMISSION_MENU, 'menu', 'toggleSponsorBlockSubmissionMenu'],
        [shortcuts.CANCEL_SPONSORBLOCK_SEGMENT, 'cancel', 'cancelSponsorBlockSegment'],
        [shortcuts.CLEAR_SPONSORBLOCK_SEGMENTS, 'clear', 'clearSponsorBlockSegments'],
      ]
      const action = submissionActions.find(([shortcut, button]) =>
        matches(shortcut) && sponsorBlock.sponsorBlockSubmissionVisibleButtons.value.includes(button))
      if (action) {
        event.preventDefault()
        if (!event.repeat) {
          events.dispatchEvent(new CustomEvent(action[2]))
        }
        return
      }
    }

    if (event.key === 'Enter' && sponsorBlock.toggleActiveSponsorBlockSkipState()) {
      event.preventDefault()
      return
    }

    switch (true) {
      // The center of a TV remote's D-pad plays and pauses the video it is on.
      case event.key === 'Enter' && store.getters.getTelevision && event.target === container.value:
        event.preventDefault()
        video_.paused ? playMedia(video_) : video_.pause()
        break
      case isSpaceKey(event) && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey:
        event.preventDefault()
        if (holdPlaybackRateMultiplier.value) {
          playbackSpeed.startTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_KEYBOARD_SOURCE)
        } else {
          video_.paused ? playMedia(video_) : video_.pause()
          blurTooltipButtons()
          playerInterface.showOverlayControls()
        }
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.PLAY):
        // Toggle Play/Pause
        event.preventDefault()
        video_.paused ? playMedia(video_) : video_.pause()
        blurTooltipButtons()
        playerInterface.showOverlayControls()
        break
      case !store.getters.getDisableAbRepeat && matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SET_AB_REPEAT_START):
        event.preventDefault()
        abRepeat.setCurrentAbRepeatBoundary('start')
        break
      case !store.getters.getDisableAbRepeat && matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SET_AB_REPEAT_END):
        event.preventDefault()
        abRepeat.setCurrentAbRepeatBoundary('end')
        break
      case !store.getters.getDisableAbRepeat && matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.CLEAR_AB_REPEAT):
        event.preventDefault()
        abRepeat.clearAbRepeat()
        valueChangePopup.showValueChange(t('Video.Player.A-B Repeat.Cleared'), AB_REPEAT_VALUE_CHANGE_ICON)
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.LARGE_REWIND):
        // Rewind by 2x the time-skip interval (in seconds)
        event.preventDefault()
        seekByShortcut(event, -1, 2)
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.LARGE_FAST_FORWARD):
        // Fast-Forward by 2x the time-skip interval (in seconds)
        event.preventDefault()
        seekByShortcut(event, 1, 2)
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.CAPTIONS): {
        // Toggle caption/subtitles
        if (captionTracks.toggleCaptions()) {
          event.preventDefault()
        }
        break
      }
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.VOLUME_UP):
        // Increase volume
        event.preventDefault()
        playerVolume.changeVolume(1)
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.VOLUME_DOWN):
        // Decrease Volume
        event.preventDefault()
        playerVolume.changeVolume(-1)
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.LAST_CHAPTER):
        if (navigateChapters('previous') !== null) {
          event.preventDefault()
          playerInterface.showOverlayControls()
        }
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.NEXT_CHAPTER):
        if (navigateChapters('next') !== null) {
          event.preventDefault()
          playerInterface.showOverlayControls()
        }
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SMALL_REWIND):
        event.preventDefault()
        seekByShortcut(event, -1)
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SMALL_FAST_FORWARD):
        event.preventDefault()
        seekByShortcut(event, 1)
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.PICTURE_IN_PICTURE):
        // Toggle picture in picture
        if (!musicAudio.audioOnlyMedia.value) {
          const controls = getUi().getControls()
          if (controls.isPiPAllowed()) {
            event.preventDefault()
            controls.togglePiP()
          }
        }
        blurTooltipButtons()
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SKIP_N_TENTHS): {
        // Jump to percentage in the video
        if (seeking.canSeek()) {
          event.preventDefault()

          // use seek range instead of duration so that it works for live streams too
          const seekRange = getPlayer().seekRange()

          const length = seekRange.end - seekRange.start
          const percentage = parseInt(event.key) / 10

          seeking.setCurrentTime(seekRange.start + (length * percentage), true)
          playerInterface.showOverlayControls()
        }
        break
      }
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.LAST_FRAME):
        if (video_.paused) {
          event.preventDefault()
          // Return to previous frame
          frameByFrame(-1)
        }
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.NEXT_FRAME):
        if (video_.paused) {
          event.preventDefault()
          // Advance to next frame
          frameByFrame(1)
        }
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.STATS):
        // Toggle stats display
        event.preventDefault()

        events.dispatchEvent(new CustomEvent('setStatsVisibility', {
          detail: !playerStats.showStats.value
        }))
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.HOME):
        // Jump to beginning of video
        if (seeking.canSeek()) {
          event.preventDefault()
          // use seek range instead of duration so that it works for live streams too
          const seekRange = getPlayer().seekRange()
          seeking.setCurrentTime(seekRange.start, true)
          playerInterface.showOverlayControls()
        }
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.END):
        // Jump to end of video
        if (seeking.canSeek()) {
          event.preventDefault()
          // use seek range instead of duration so that it works for live streams too
          const seekRange = getPlayer().seekRange()
          const wasPaused = video_.paused
          seeking.setCurrentTime(seekRange.end, true)
          if (wasPaused && !isLive.value && !video_.loop &&
              !(abRepeat.abRepeatEnabled.value && abRepeat.hasValidAbRepeatRange())) {
            // Paused seeks need not fire ended, and Shaka can back off from
            // the duration. End still means replay, without counting a seek
            // as naturally completed playback.
            playbackState.endSeekTarget = seekRange.end
            playbackEnded.value = !video_.seeking
            pauseWhenMuted.cancelResume()
            controlIcons.syncPlayPauseControlIcons()
          }
          playerInterface.showOverlayControls()
        }
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.UNDO_SEEK):
      case matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.REDO_SEEK):
        if (seekHistoryNavigation.seekHistoryAvailable.value && seeking.canSeek()) {
          event.preventDefault()
          seekHistoryNavigation.stepSeekHistory(matches(KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.UNDO_SEEK) ? 'back' : 'forward')
        }
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TAKE_SCREENSHOT):
        if (store.getters.getEnableScreenshot && !musicAudio.audioOnlyMedia.value) {
          event.preventDefault()
          // Holding the key would start a slow JPEG XL encode per repeat.
          if (!event.repeat) screenshots.takeScreenshot()
        }
        blurTooltipButtons()
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.VIDEO_ZOOM_IN):
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.VIDEO_ZOOM_OUT):
        if (videoZoomGestures.videoZoomPossible.value) {
          event.preventDefault()
          videoZoomGestures.changeVideoZoom(matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.VIDEO_ZOOM_IN) ? 1 : -1)
        }
        blurTooltipButtons()
        break
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.ROTATE_VIDEO_CLOCKWISE):
      case matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.ROTATE_VIDEO_COUNTERCLOCKWISE):
        if (rotateVideoPossible.value) {
          event.preventDefault()
          const quarterTurns = matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.ROTATE_VIDEO_CLOCKWISE) ? 1 : -1
          setVideoRotation(turnVideoRotation(videoRotation.value, quarterTurns))
          valueChangePopup.showValueChange(ROTATION_LABELS[videoRotation.value](), 'rotate-right')
        }
        blurTooltipButtons()
        break
      case props.quickBookmarkEnabled && !store.getters.isAnyPromptOpen &&
        matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TOGGLE_QUICK_BOOKMARK):
        event.preventDefault()
        if (!event.repeat) fullscreenActions.toggleQuickBookmark()
        break
      case store.getters.getEnableTimestampNotes && !isLive.value && !store.getters.isAnyPromptOpen &&
        matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TAKE_TIMESTAMP_NOTE):
        event.preventDefault()
        if (!event.repeat) timestampNotes.takeTimestampNote()
        break
      case store.getters.getEnableTimestampNotes && !isLive.value && !store.getters.isAnyPromptOpen &&
        matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.ADD_TIMESTAMP_MARKER):
        event.preventDefault()
        if (!event.repeat) timestampNotes.addTimestampMarker()
        break
      case fullscreenActions.showFullscreenPlaylistAction.value && props.playlistVideoData != null && !store.getters.isAnyPromptOpen &&
        matches(KeyboardShortcuts.VIDEO_PLAYER.GENERAL.OPEN_ADD_TO_PLAYLIST):
        event.preventDefault()
        if (!event.repeat) {
          store.dispatch('showAddToPlaylistPromptForManyVideos', { videos: [{ ...props.playlistVideoData }] })
        }
        break
    }
  }

  // A new video gets the keys, even though the click that opened it was on the page.
  watch(() => props.videoId, () => {
    pageHasNavigationKeys = false
  })

  return {
    keyboardShortcutKeyupHandler,
    handleTemporaryPlaybackRateFocusLoss,
    handleTemporaryPlaybackRateVisibilityChange,
    handleGamepadAction,
    handleMenuKey,
    trackNavigationKeysOwner,
    keyboardShortcutHandler,
  }
}

/** @typedef {ReturnType<typeof useKeyboardShortcuts>} KeyboardShortcuts */
