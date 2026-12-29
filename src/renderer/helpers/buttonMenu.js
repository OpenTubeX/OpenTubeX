import { PHONE_LAYOUT_QUERY } from '../composables/usePhoneLayout'

export const OPEN_MOBILE_CONTEXT_MENU_EVENT = 'opentubex:mobile-context-menu'

/** Phones and the mobile apps show menus as bottom sheets instead of popovers. */
export function usesMobileContextSheet() {
  return process.env.IS_CAPACITOR || window.matchMedia(PHONE_LAYOUT_QUERY).matches
}

/**
 * Opens the bottom sheet that phones use for context menus.
 * @param {{ title: string, actions: object[] | import('vue').Ref<object[]>, thumbnailActions?: object[] | import('vue').Ref<object[]>, trigger?: HTMLElement, source?: Element }} menu
 *   `trigger` is the button that gets focus back when the sheet closes. `source`
 *   is the element that opened the sheet without one, such as a held card.
 */
export function openMobileContextMenu(menu) {
  window.dispatchEvent(new CustomEvent(OPEN_MOBILE_CONTEXT_MENU_EVENT, { detail: menu }))
}

/**
 * Menu buttons bind `aria-expanded` to a popover of their own, which these
 * menus replace, so the menus report their state on the button while open.
 * @param {HTMLElement | null} button
 * @param {boolean} expanded
 */
export function setMenuButtonExpanded(button, expanded) {
  if (button?.matches('[aria-expanded], [aria-haspopup]')) button.setAttribute('aria-expanded', String(expanded))
}

/**
 * Opens the app menu below a menu button, or as a bottom sheet on phones and
 * in the mobile apps. Its rows grow to touch size on coarse pointers.
 * @param {HTMLElement} button
 * @param {import('vue').Ref<object[]>} items
 * @param {string} title The bottom sheet's heading
 * @param {import('vue').Ref<object[]>} [thumbnailActions] Shortcuts that lead the bottom sheet
 */
export function openButtonMenu(button, items, title, thumbnailActions) {
  if (usesMobileContextSheet()) {
    openMobileContextMenu({ title, actions: items, thumbnailActions, trigger: button })
    return
  }
  button.focus({ preventScroll: true })
  window.dispatchEvent(new CustomEvent('opentubex:context-menu', {
    detail: { trigger: button, items, touchFriendly: true }
  }))
}
