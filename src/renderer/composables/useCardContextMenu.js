import { inject, onBeforeUnmount } from 'vue'

import { openButtonMenu, usesMobileContextSheet } from '../helpers/buttonMenu'
import { lightHaptic } from '../helpers/mobileHaptics'
import { keepsBrowserContextMenu } from '../helpers/browserContextMenu'
import { useContextMenuHold } from './useContextMenuHold'

/**
 * Opens a result card's menu from a right click, a touch hold, the menu key
 * and its options button.
 * @param {{
 *   items: import('vue').Ref<object[]>,
 *   sheetItems?: import('vue').Ref<object[]>,
 *   title: () => string,
 *   thumbnailActions?: import('vue').Ref<object[]>,
 *   beforeOpen?: (event: Event) => void,
 * }} menu `sheetItems` replace the items in the bottom sheet on phones, which `thumbnailActions` lead. `beforeOpen`
 *   receives the opening event and stops gestures, like a thumbnail swipe, that the menu replaces.
 */
export function useCardContextMenu({ items, sheetItems = items, title, thumbnailActions, beforeOpen }) {
  const openMobileContextActions = inject('openMobileContextActions')
  const hold = useContextMenuHold(openContextMenu)
  let opened = false

  function openContextMenu(event) {
    opened = true
    beforeOpen?.(event)
    // Channel links, dialogs and dropdowns in the card keep their own menus
    const nestedControl = event.target.closest('a.channelName, [role="dialog"], [role="menu"], .iconDropdown')
    if (nestedControl && event.target.closest('.ft-list-video')?.contains(nestedControl) !== false) return
    if (event.pointerType !== 'touch' && keepsBrowserContextMenu(event)) return
    event.preventDefault()
    event.stopPropagation()
    hold.cancelMenuHold()
    if (event.pointerType === 'touch') {
      hold.suppressMenuHoldClick()
      openMobileContextActions({ title: title(), actions: sheetItems, thumbnailActions, source: event.target })
      lightHaptic()
      return
    }
    const bounds = event.target.getBoundingClientRect()
    const keyboard = event.type === 'keydown' || (event.clientX === 0 && event.clientY === 0)
    window.dispatchEvent(new CustomEvent('opentubex:context-menu', {
      detail: { x: keyboard ? bounds.left : event.clientX, y: keyboard ? bounds.bottom : event.clientY, items, contextEvent: event }
    }))
  }

  /** @param {HTMLElement} button */
  function openOptionsMenu(button) {
    opened = true
    hold.cancelMenuHold()
    openButtonMenu(button, usesMobileContextSheet() ? sheetItems : items, title(), thumbnailActions)
  }

  /**
   * Opens the menu for the menu key and Shift+F10.
   * @param {KeyboardEvent} event
   * @returns {boolean} whether the key opens menus, so other shortcuts skip it
   */
  function handleMenuKeydown(event) {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return false
    openContextMenu(event)
    return true
  }

  onBeforeUnmount(() => {
    if (!opened) return
    for (const detail of [items, sheetItems]) {
      window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail }))
    }
  })

  return { ...hold, openContextMenu, openOptionsMenu, handleMenuKeydown }
}
