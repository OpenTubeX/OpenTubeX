import { watch } from 'vue'
import store from '../store'

/**
 * Keeps focus on a control that a container query shows as a select or as an
 * icon button with a menu, since hiding the focused one won't move focus.
 * @param {import('vue').Ref<HTMLElement | null>} control The element holding both
 * @param {import('vue').Ref<{ dropdownShown: boolean, hideDropdown: () => void } | null>} button The icon button
 * @param {string} menuClass The `dropdown-class` of the button's menu
 * @returns {(event: FocusEvent) => void} The control's `focusout` handler
 */
export function useSwappedSelectFocus(control, button, menuClass) {
  function restoreFocus(event) {
    if (event.relatedTarget || event.target.getClientRects().length) return
    const replacement = event.target.matches('[role="combobox"]') ? '.iconButton' : '[role="combobox"]'
    control.value?.querySelector(replacement)?.focus({ preventScroll: true })
  }

  // The portaled menu and the phone sheet own focus outside the control.
  // Hiding their trigger won't blur them, so watch it while either is open.
  let focusAfterSheet = false
  watch([() => button.value?.dropdownShown, () => store.getters.isAnyPromptOpen], ([menuOpen, promptOpen], _, onCleanup) => {
    const element = control.value
    if (focusAfterSheet && !promptOpen) {
      focusAfterSheet = false
      if (document.activeElement === document.body) {
        element?.querySelector('[role="combobox"]')?.focus({ preventScroll: true })
      }
    }
    if (!menuOpen && !promptOpen) return
    const trigger = element?.querySelector('.iconButton[aria-expanded="true"]')
    if (!trigger) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width || !trigger.matches('[aria-expanded="true"]')) return
      const select = element.querySelector('[role="combobox"]')
      if (!select.getClientRects().length) return
      // The sheet keeps the page inert until its exit transition finishes.
      focusAfterSheet = !menuOpen
      if (document.activeElement?.closest(`.${menuClass}`)) select.focus({ preventScroll: true })
      button.value.hideDropdown()
    })
    observer.observe(trigger)
    onCleanup(() => observer.disconnect())
  }, { flush: 'post' })

  return restoreFocus
}
