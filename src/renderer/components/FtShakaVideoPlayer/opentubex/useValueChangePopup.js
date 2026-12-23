import { ref } from 'vue'

/** @typedef {string | { path: string, viewBox: string }} ValueChangeIcon */

/**
 * The popup in the middle of the video that confirms a changed value, such as the volume.
 * @param {{
 *   playbackState: import('./playbackState').PlaybackState,
 *   showOverlayControls: () => void,
 * }} options
 */
export function useValueChangePopup({ playbackState, showOverlayControls }) {
  const showValueChangePopup = ref(false)
  const valueChangeMessage = ref('')
  const valueChangeIcons = ref([])
  const invertValueChangeContentOrder = ref(false)
  /** @type {import('vue').Ref<number | null>} */
  const valueChangeLevel = ref(null)
  let valueChangeTimeout = null

  /**
   * Shows a popup with a message and an icon on top of the video player.
   * @param {string} message - The message to display.
   * @param {ValueChangeIcon | ValueChangeIcon[]} icons - The icons to display.
   * @param {object} [options]
   * @param {boolean} [options.invertContentOrder] - Whether to invert the order of the icon and message.
   * @param {number} [options.seekSeconds] - Accumulated seek offset, reset by other messages.
   * @param {boolean} [options.revealControls] - Whether to also show the player controls.
   * @param {number | null} [options.level] - Fraction from 0 to 1 shown as a level indicator, e.g. for the volume.
   */
  function showValueChange(message, icons = [], { invertContentOrder = false, seekSeconds = 0, revealControls = true, level = null } = {}) {
    playbackState.accumulatedSeekSeconds = seekSeconds
    valueChangeMessage.value = message
    valueChangeIcons.value = Array.isArray(icons) ? icons : [icons]
    valueChangeLevel.value = level === null ? null : Math.min(Math.max(level, 0), 1)
    showValueChangePopup.value = true
    invertValueChangeContentOrder.value = invertContentOrder

    if (valueChangeTimeout) {
      clearTimeout(valueChangeTimeout)
    }

    valueChangeTimeout = setTimeout(() => {
      showValueChangePopup.value = false
      playbackState.accumulatedSeekSeconds = 0
    }, 2000)

    if (revealControls) showOverlayControls()
  }

  return {
    showValueChangePopup,
    valueChangeMessage,
    valueChangeIcons,
    invertValueChangeContentOrder,
    valueChangeLevel,
    showValueChange,
  }
}

/** @typedef {ReturnType<typeof useValueChangePopup>} ValueChangePopup */
