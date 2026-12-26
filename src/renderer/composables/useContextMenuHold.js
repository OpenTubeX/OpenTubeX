import { onBeforeUnmount } from 'vue'

import { MENU_HOLD_DELAY, startPointerHold } from '../helpers/pointerHold'

/** Share touch hold cancellation and click suppression between result cards. */
export function useContextMenuHold(openMenu) {
  /** @type {ReturnType<typeof startPointerHold> | null} */
  let hold = null
  let pointerType = null

  function cancelMenuHold() {
    hold?.cancel()
    hold = null
  }

  function resetMenuHold() {
    cancelMenuHold()
    document.removeEventListener('click', suppressClick, true)
    document.removeEventListener('pointerdown', resetMenuHold, true)
    document.removeEventListener('keydown', resetMenuHold, true)
  }

  function suppressClick(event) {
    // Only a finger's release follows a hold. Clicks without a pointer, like a
    // gamepad's A in a menu its Y opened, are a choice in the menu.
    if (event.detail === 0 && !event.pointerType) {
      resetMenuHold()
      return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
    resetMenuHold()
  }

  function suppressMenuHoldClick() {
    cancelMenuHold()
    document.addEventListener('click', suppressClick, true)
    document.addEventListener('pointerdown', resetMenuHold, true)
    document.addEventListener('keydown', resetMenuHold, true)
  }

  function startMenuHold(event) {
    cancelMenuHold()
    pointerType = event.pointerType
    if (event.pointerType !== 'touch' || !event.isPrimary || event.currentTarget.contains(event.target.closest('button, .channelName, [role="dialog"], [role="menu"], .iconDropdown'))) return
    hold = startPointerHold(event, { delay: MENU_HOLD_DELAY, onHold: () => openMenu(event) })
  }

  function moveMenuHold(event) {
    if (hold?.move(event)) hold = null
  }

  // Android starts dragging a held link before the hold opens the menu, and
  // the drag preview then follows the finger over the menu.
  function handleMenuHoldDragStart(event) {
    if (pointerType === 'touch') {
      event.preventDefault()
    } else {
      cancelMenuHold()
    }
  }

  onBeforeUnmount(resetMenuHold)
  return { startMenuHold, moveMenuHold, cancelMenuHold, handleMenuHoldDragStart, suppressMenuHoldClick }
}
