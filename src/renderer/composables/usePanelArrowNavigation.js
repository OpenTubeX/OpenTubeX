import { onBeforeUnmount, onMounted } from 'vue'

import store from '../store/index'
import { isTypingTarget } from '../helpers/keyboardShortcuts'
import { useTabContext } from '../tabs/TabContext'

/**
 * Lets the arrow keys switch the tabs of a page without focusing its tab bar.
 * @param {string} panelSelector
 * @param {(event: KeyboardEvent) => void} onArrow
 */
export function usePanelArrowNavigation(panelSelector, onArrow) {
  const { isTabPresented } = useTabContext()

  /**
   * @param {KeyboardEvent} event
   */
  function handleKeydown(event) {
    // The TV layout's remote moves the focus left and right, such as to its rail.
    if (store.getters.getTvLayout) return
    // Tiles in the panel take the arrow keys while another tile lies that way.
    if (
      event.defaultPrevented ||
      (isTabPresented && !isTabPresented.value) ||
      event.altKey ||
      (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
    ) {
      return
    }

    const target = event.target
    const isDocumentTarget = target === document.body || target === document.documentElement
    const isPanelTarget = target instanceof Element && target.closest(panelSelector) !== null
    const isPointerFocusedAppTab =
      store.getters.getOutlinesHidden &&
      target instanceof Element &&
      target.closest('.tab[data-tab-id]') !== null

    if (!isDocumentTarget && !isPanelTarget && !isPointerFocusedAppTab) return
    if (isTypingTarget(target) || target instanceof HTMLSelectElement) return

    onArrow(event)
  }

  onMounted(() => document.addEventListener('keydown', handleKeydown))
  onBeforeUnmount(() => document.removeEventListener('keydown', handleKeydown))
}
