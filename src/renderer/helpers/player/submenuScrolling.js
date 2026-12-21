import {
  addOverlayScrollbars,
  clampOverlayScrollTop,
  removeOverlayScrollbars,
  restoreOverlayScrollTop,
} from '../overlayScrollbars'
import { measureWithoutMenuZoom } from './menuTransitions'

// Including the submenus of menu groups, such as the caption style.
// The caption submenus scroll their options in a part of their own.
const SCROLLING_SUBMENUS = '.shaka-sub-menu:not(.shaka-text-languages, .ft-caption-list-menu, .ft-caption-timing-menu)'

/** Menus that control bar buttons open by themselves, outside of the overflow menu. */
export const CONTROL_BAR_MENUS = ':scope > .shaka-settings-menu'

/**
 * Open and scrolling by itself, which it doesn't in the phone layout (`phonePlayerOptions.css`).
 * @param {HTMLElement} submenu
 */
function isOpenScroller(submenu) {
  return !submenu.classList.contains('shaka-hidden') && submenu.getClientRects().length > 0 &&
    getComputedStyle(submenu).overflowY !== 'visible'
}

/**
 * The last option, which ends the scroll range. The header and its action are fixed above the options.
 * @param {HTMLElement} submenu
 */
function lastOption(submenu) {
  return [...submenu.children].findLast(child => (
    !child.matches('.os-scrollbar, .shaka-back-to-overflow-button, .ft-submenu-header-action') &&
    child.getClientRects().length > 0
  )) ?? null
}

/**
 * Lets the overflow menu's submenus scroll their options below their header (`playerMenu.css`).
 *
 * @param {HTMLElement} menu
 * @param {EventTarget} controls
 * @param {string} [selector] the menus to set up, the overflow menu's submenus by default
 * @returns {() => void} cleanup
 */
export function setupSubmenuScrolling(menu, controls, selector = SCROLLING_SUBMENUS) {
  const submenus = [...menu.querySelectorAll(selector)]
  const initializedSubmenus = new Set()
  let clampFrame = null
  let openFrame = null

  // Shaka rebuilds the options, options hide, and the menu resizes with the
  // player, all of which can shorten the range.
  function clamp() {
    clampFrame = null
    for (const submenu of initializedSubmenus) {
      if (isOpenScroller(submenu)) {
        clampOverlayScrollTop(submenu, lastOption(submenu))
      }
    }
  }
  const scheduleClamp = () => {
    clampFrame ??= requestAnimationFrame(clamp)
  }
  const resizeObserver = new ResizeObserver(scheduleClamp)
  const mutationObserver = new MutationObserver((records) => {
    if (records.some(record => !record.target.closest('.os-scrollbar'))) scheduleClamp()
  })

  // Attach overlay scrollbars and content observers lazily the first time a
  // submenu actually opens, avoiding ~15 hidden scrollbar DOM trees and
  // observers on every video load and UI configure.
  function ensureSubmenuInitialized(submenu) {
    if (initializedSubmenus.has(submenu)) return
    initializedSubmenus.add(submenu)
    submenu.classList.add('ft-scrolling-submenu')
    submenu.dataset.scrollbarAlwaysVisible = ''
    addOverlayScrollbars(submenu)
    resizeObserver.observe(submenu)
    mutationObserver.observe(submenu, { childList: true, subtree: true, attributeFilter: ['class'] })
  }

  // Watch only the submenu root's own class attribute until it first opens.
  const openWatcher = new MutationObserver((records) => {
    for (const record of records) {
      const submenu = /** @type {HTMLElement} */ (record.target)
      if (!initializedSubmenus.has(submenu) && !submenu.classList.contains('shaka-hidden')) {
        ensureSubmenuInitialized(submenu)
      }
    }
  })

  // A submenu opens at its top, scrolled only as far as its chosen option needs.
  function onSubmenuOpen() {
    for (const submenu of submenus) {
      if (!submenu.classList.contains('shaka-hidden')) {
        ensureSubmenuInitialized(submenu)
      }
    }
    openFrame ??= requestAnimationFrame(() => {
      openFrame = null
      for (const submenu of initializedSubmenus) {
        if (!isOpenScroller(submenu)) continue
        restoreOverlayScrollTop(submenu, 0)
        // Unscaling the zoom restyles the menu twice, for nothing when all options fit.
        if (submenu.scrollHeight <= submenu.clientHeight) continue
        measureWithoutMenuZoom(submenu, () => {
          submenu.querySelector('.shaka-chosen-item')?.closest('button')
            ?.scrollIntoView({ block: 'nearest', container: 'nearest' })
        })
      }
    })
  }

  // Shaka closes a submenu on any click in it, including the one that ends a
  // drag on its scrollbar.
  function onClick(event) {
    if (event.target.closest?.('.shaka-sub-menu .os-scrollbar')) {
      event.stopPropagation()
    }
  }

  for (const submenu of submenus) {
    if (!submenu.classList.contains('shaka-hidden')) {
      ensureSubmenuInitialized(submenu)
    } else {
      openWatcher.observe(submenu, { attributes: true, attributeFilter: ['class'] })
    }
  }
  controls.addEventListener('submenuopen', onSubmenuOpen)
  menu.addEventListener('click', onClick, true)

  return () => {
    if (clampFrame !== null) cancelAnimationFrame(clampFrame)
    if (openFrame !== null) cancelAnimationFrame(openFrame)
    openWatcher.disconnect()
    resizeObserver.disconnect()
    mutationObserver.disconnect()
    controls.removeEventListener('submenuopen', onSubmenuOpen)
    menu.removeEventListener('click', onClick, true)
    for (const submenu of initializedSubmenus) {
      submenu.classList.remove('ft-scrolling-submenu')
      removeOverlayScrollbars(submenu)
      delete submenu.dataset.scrollbarAlwaysVisible
    }
    initializedSubmenus.clear()
  }
}
