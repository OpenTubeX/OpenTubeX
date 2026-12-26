import shaka from 'shaka-player'

import { PlayerIcons } from '../../../../constants'
import { clampOverlayScrollTop } from '../../../helpers/overlayScrollbars'

/**
 * Recalculates the Shaka overflow menu's scroll range after a row is hidden.
 *
 * @param {HTMLElement} menu
 * @param {HTMLElement | null} [contentElement] Last rendered item when the content lives in a submenu.
 */
export function scheduleOverflowMenuScrollClamp(menu, contentElement = null) {
  requestAnimationFrame(() => {
    if (!menu.isConnected) {
      return
    }

    const visibleButtons = [...menu.children].filter(element => (
      element instanceof HTMLButtonElement && !element.classList.contains('shaka-hidden')
    ))
    clampOverlayScrollTop(menu, contentElement ?? visibleButtons.at(-1) ?? null)
  })
}

/**
 * Adds the label that a button shows next to its icon in a menu.
 *
 * @param {HTMLElement} button
 * @param {boolean} [hasState] whether the label also shows the current state
 */
export function appendOverflowLabel(button, hasState = false) {
  const label = document.createElement('label')
  label.classList.add(
    'shaka-overflow-button-label',
    'shaka-overflow-menu-only',
    'shaka-simple-overflow-button-label-inline'
  )

  const name = document.createElement('span')
  label.appendChild(name)

  const state = document.createElement('span')
  if (hasState) {
    state.classList.add('shaka-current-selection-span')
    label.appendChild(state)
  }

  button.appendChild(label)
  return { name, state }
}

/** Creates the icon that marks the selected entry of a menu. */
export function createCheckmarkIcon() {
  const icon = new shaka.ui.Icon(null, PlayerIcons.DONE_FILLED).getSvgElement()
  icon.classList.add('shaka-chosen-item')
  return icon
}
