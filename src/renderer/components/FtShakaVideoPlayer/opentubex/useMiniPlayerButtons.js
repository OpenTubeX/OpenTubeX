import { getMiniPlayerButtons, MINI_PLAYER_BUTTON_DEFINITIONS } from '../../../helpers/miniPlayerControls'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import store from '../../../store/index'
import { formatDurationAsTimestamp } from '../../../helpers/utils'

export const MINI_PLAYER_BUTTONS = Object.fromEntries(MINI_PLAYER_BUTTON_DEFINITIONS.map(button => [button.id, button]))
// Seeking needs a seekable stream; the other buttons only need the mini player to be at rest.
export const MINI_PLAYER_SEEK_BUTTONS = new Set(['rewind', 'forward'])

/**
 * The mini players' buttons and seek bars.
 * @param {import('./playerContext').PlayerContext & {
 *   controlBarWidth: import('./useControlBarWidth').ControlBarWidth,
 *   gestures: import('./useMobileGestures').MobileGestures,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   seeking: import('./useSeeking').Seeking,
 *   setSeekHistoryJump: (value: null) => void,
 * }} options
 */
export function useMiniPlayerButtons({
  props,
  emit,
  t,
  video,
  hasLoaded,
  seekingIsPossible,
  getPlayer,
  controlBarWidth,
  gestures,
  scrollMiniPlayer,
  seeking,
  setSeekHistoryJump,
}) {
  const floatingMiniPlayerControls = computed(() => store.getters.getFloatingMiniPlayerControls)

  /**
   * The playback buttons of a mini player in their saved order, without skip
   * buttons that have no video to skip to.
   * @param {string[]} controls
   */
  function getAvailableMiniPlayerButtons(controls) {
    return getMiniPlayerButtons(controls)
      .filter(id => (id !== 'previous' || props.canSkipPrevious) && (id !== 'next' || props.canSkipNext))
  }

  // A ref inside the button groups' v-for would collect an array.
  function setScrollMiniVolumeTrack(element) {
    scrollMiniPlayer.scrollMiniVolumeTrack.value = element
  }

  // The floating mini player centers play/pause between the buttons before and after it.
  const floatingMiniPlayerButtonGroups = computed(() => {
    const buttons = getAvailableMiniPlayerButtons(floatingMiniPlayerControls.value)
    const center = buttons.indexOf('playPause')
    return [
      { id: 'start', controls: buttons.slice(0, center) },
      { id: 'center', controls: ['playPause'] },
      { id: 'end', controls: buttons.slice(center + 1) },
    ]
  })
  const phoneMiniPlayerButtons = computed(() => getAvailableMiniPlayerButtons(scrollMiniPlayer.phoneMiniPlayerControls.value))

  /** @param {string} control a mini player button other than play/pause */
  function getMiniPlayerButtonLabel(control) {
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    return t(MINI_PLAYER_BUTTONS[control].labelKey)
  }

  /** @param {string} control a mini player button other than play/pause */
  function runMiniPlayerButton(control) {
    switch (control) {
      case 'previous':
        emit('skip-to-prev')
        break
      case 'next':
        emit('skip-to-next')
        break
      case 'rewind':
        seeking.seekBySeconds(-10, false, false, false)
        break
      case 'forward':
        seeking.seekBySeconds(10, false, false, false)
        break
    }
  }

  const mobileMiniBarSeekDisabled = computed(() => gestures.mobileMiniBarControlsDisabled.value || !hasLoaded.value || !seekingIsPossible.value || !scrollMiniPlayer.mobileMiniBarHasSeekRange.value)
  const miniPlayerSeekBarDisabled = computed(() => mobileMiniBarSeekDisabled.value ||
    (scrollMiniPlayer.mobileMiniBar.value ? scrollMiniPlayer.phoneMiniPlayerControls : floatingMiniPlayerControls).value.includes('lockSeekBar'))
  const mobileMiniBarSeeking = ref(false)
  watch([miniPlayerSeekBarDisabled, scrollMiniPlayer.scrollMiniPlayerActive], ([disabled, active]) => {
    if (disabled || !active) mobileMiniBarSeeking.value = false
  })
  const mobileMiniBarProgressFill = shallowRef(null)
  const mobileMiniBarSeekInput = shallowRef(null)
  const scrollMiniProgressFill = shallowRef(null)
  const scrollMiniSeekInput = shallowRef(null)

  // Progress changes on every timeupdate. Writing it here instead of binding it
  // in the template keeps the player's render function out of playback.
  function renderMiniPlayerProgress() {
    const progress = scrollMiniPlayer.mobileMiniBarProgress.value
    for (const fill of [mobileMiniBarProgressFill.value, scrollMiniProgressFill.value]) {
      if (fill) fill.style.transform = `scaleX(${progress})`
    }
    for (const input of [mobileMiniBarSeekInput.value, scrollMiniSeekInput.value]) {
      if (!input) continue
      const value = String(progress * 100)
      if (input.value !== value) input.value = value
      const range = getPlayer()?.seekRange()
      input.setAttribute('aria-valuetext', formatDurationAsTimestamp(range
        ? range.start + (range.end - range.start) * progress
        : 0))
    }
  }

  watch(
    [scrollMiniPlayer.mobileMiniBarProgress, mobileMiniBarProgressFill, mobileMiniBarSeekInput, scrollMiniProgressFill, scrollMiniSeekInput],
    renderMiniPlayerProgress,
    { flush: 'post' }
  )

  /** @param {Event} event */
  function handleMobileMiniBarSeekInput(event) {
    if (miniPlayerSeekBarDisabled.value || !(event.target instanceof HTMLInputElement)) return
    const fraction = Math.min(1, Math.max(0, event.target.valueAsNumber / 100))
    if (!Number.isFinite(fraction)) return
    const range = getPlayer().seekRange()
    // An absolute position, not an offset from a pending target.
    seeking.pendingSeek.value = null
    seeking.seekBySeconds(range.start + (range.end - range.start) * fraction - video.value.currentTime, false, false, false)
    scrollMiniPlayer.updateMobileMiniBarProgress()
  }

  /** @param {PointerEvent} event */
  function startMobileMiniBarSeek(event) {
    if (miniPlayerSeekBarDisabled.value || !event.isPrimary || event.button !== 0) return
    mobileMiniBarSeeking.value = true
    setSeekHistoryJump(null)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  // The window may have resized while docked. Measure the settled inline
  // player once, after the return animation, rather than its scaled bounds.
  watch([scrollMiniPlayer.scrollMiniPlayerActive, scrollMiniPlayer.scrollMiniPlayerAnimating, scrollMiniPlayer.scrollMiniPlayerDragStyle], ([active, animating, dragging]) => {
    if (!active && !animating && !dragging) nextTick(controlBarWidth.remeasureControlPanelWidth)
  })

  return {
    floatingMiniPlayerControls,
    setScrollMiniVolumeTrack,
    floatingMiniPlayerButtonGroups,
    phoneMiniPlayerButtons,
    getMiniPlayerButtonLabel,
    runMiniPlayerButton,
    mobileMiniBarSeekDisabled,
    miniPlayerSeekBarDisabled,
    mobileMiniBarSeeking,
    mobileMiniBarProgressFill,
    mobileMiniBarSeekInput,
    scrollMiniProgressFill,
    scrollMiniSeekInput,
    renderMiniPlayerProgress,
    handleMobileMiniBarSeekInput,
    startMobileMiniBarSeek,
  }
}

/** @typedef {ReturnType<typeof useMiniPlayerButtons>} MiniPlayerButtons */
