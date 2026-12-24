import { setupPhoneOptionsMenu } from '../../../helpers/player/phoneOptionsMenu'
import { CONTROL_BAR_MENUS, setupSubmenuScrolling } from '../../../helpers/player/submenuScrolling'
import { setupMenuTransitions } from '../../../helpers/player/menuTransitions'
import { watch } from 'vue'
import store from '../../../store/index'
import { addOverlayScrollbars, removeOverlayScrollbars } from '../../../helpers/overlayScrollbars'

/**
 * Lays out the player's overflow menu: its grid, scrollbars, height while a submenu is open, and the full titles of shortened labels.
 * @param {import('./playerContext').PlayerContext} options
 */
export function useOverflowMenuLayout({ t, container, isActiveTab, getUi }) {
  /**
   * The overflow menu and its submenus are rebuilt from scratch whenever the
   * UI is configured, so they need their scrollbars and their height tracking
   * back every time.
   *
   * @param {HTMLElement} controlsContainer
   */
  function setupOverflowMenuLayout(controlsContainer) {
    cleanupPhoneOptionsMenu?.()
    cleanupPhoneOptionsMenu = null
    cleanupSubmenuScrolling?.()
    cleanupSubmenuScrolling = null
    overflowMenuResizeObserver?.disconnect()
    overflowMenuResizeObserver = null
    overflowMenuMutationObserver?.disconnect()
    overflowMenuMutationObserver = null
    if (overflowMenuTitleFrame !== null) {
      cancelAnimationFrame(overflowMenuTitleFrame)
      overflowMenuTitleFrame = null
    }
    overflowMenuIdleHeight = 0

    if (overflowMenuElement) {
      removeOverlayScrollbars(overflowMenuElement)
    }

    const menu = controlsContainer.querySelector('.shaka-overflow-menu')
    overflowMenuElement = menu instanceof HTMLElement ? menu : null
    if (!overflowMenuElement) {
      return
    }

    menu.classList.toggle('ft-menu-grid', store.getters.getUsePlayerMenuGrid)

    for (const label of menu.querySelectorAll('[data-ft-overflow-title]')) {
      label.removeAttribute('title')
      delete label.dataset.ftOverflowTitle
    }

    // Including the submenus of menu groups. Caption timing has controls
    // rather than options, so it keeps its own layout.
    const submenus = menu.querySelectorAll('.shaka-sub-menu:not(.ft-caption-timing-menu)')
    for (const submenu of submenus) {
      const isListMenu = submenu.classList.contains('ft-caption-list-menu')
      submenu.classList.toggle('ft-menu-grid', store.getters.getUsePlayerMenuGrid && !isListMenu)
      submenu.querySelector('.ft-caption-list-options')
        ?.classList.toggle('ft-menu-grid', store.getters.getUsePlayerMenuGrid)
    }

    addOverlayScrollbars(menu)
    const cleanupOverflowSubmenus = setupSubmenuScrolling(menu, getUi().getControls())
    const cleanupControlBarMenus = setupSubmenuScrolling(controlsContainer, getUi().getControls(), CONTROL_BAR_MENUS)
    const cleanupMenuTransitions = setupMenuTransitions(menu, getUi().getControls())
    cleanupSubmenuScrolling = () => {
      cleanupOverflowSubmenus()
      cleanupControlBarMenus()
      cleanupMenuTransitions()
    }
    cleanupPhoneOptionsMenu = setupPhoneOptionsMenu(menu, getUi().getControls(), t)

    if (!store.getters.getUsePlayerMenuGrid) {
      menu.style.minBlockSize = ''
      return
    }

    overflowMenuMutationObserver = new MutationObserver(() => {
      scheduleOverflowMenuLabelTitles(menu)
    })
    overflowMenuMutationObserver.observe(menu, {
      attributeFilter: ['class'],
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    })

    // Opening a submenu replaces the tiles, which would otherwise resize the
    // popup around them. Remember how tall the menu is while its own tiles are
    // shown, so that a shorter submenu only leaves empty space below itself.
    // Its border box, unlike its bounding box, isn't scaled while it opens.
    overflowMenuResizeObserver = new ResizeObserver((entries) => {
      scheduleOverflowMenuLabelTitles(menu)

      if (menu.querySelector(':scope > .shaka-sub-menu:not(.shaka-hidden)')) {
        return
      }

      overflowMenuIdleHeight = entries.at(-1).borderBoxSize[0].blockSize
    })
    overflowMenuResizeObserver.observe(menu)

    const controls = getUi().getControls()
    controls.removeEventListener('submenuopen', keepOverflowMenuHeight)
    controls.removeEventListener('submenuclose', releaseOverflowMenuHeight)
    controls.addEventListener('submenuopen', keepOverflowMenuHeight)
    controls.addEventListener('submenuclose', releaseOverflowMenuHeight)
    scheduleOverflowMenuLabelTitles(menu)
  }

  /**
   * Schedule title measurements after Shaka has finished updating the menu.
   *
   * @param {HTMLElement} menu
   */
  function scheduleOverflowMenuLabelTitles(menu) {
    if (!isActiveTab.value || menu.classList.contains('shaka-hidden') || overflowMenuTitleFrame !== null) {
      return
    }

    overflowMenuTitleFrame = requestAnimationFrame(() => {
      overflowMenuTitleFrame = null
      updateOverflowMenuLabelTitles(menu)
    })
  }

  /**
   * Add a native tooltip only when a visible player-menu label is clipped.
   *
   * @param {HTMLElement} menu
   */
  function updateOverflowMenuLabelTitles(menu) {
    if (!menu.isConnected || !isActiveTab.value || menu.classList.contains('shaka-hidden')) {
      return
    }
    for (const label of menu.querySelectorAll('.ft-menu-grid button span')) {
      const isVisible = label.clientWidth > 0 && label.clientHeight > 0
      const isClipped = isVisible && (
        label.scrollWidth > label.clientWidth || label.scrollHeight > label.clientHeight
      )

      if (isClipped && (!label.hasAttribute('title') || 'ftOverflowTitle' in label.dataset)) {
        label.title = label.textContent.trim()
        label.dataset.ftOverflowTitle = ''
      } else if (!isClipped && 'ftOverflowTitle' in label.dataset) {
        label.removeAttribute('title')
        delete label.dataset.ftOverflowTitle
      }
    }
  }

  function keepOverflowMenuHeight() {
    const menu = container.value?.querySelector('.shaka-overflow-menu')
    if (menu instanceof HTMLElement && overflowMenuIdleHeight > 0) {
      menu.style.minBlockSize = `${overflowMenuIdleHeight}px`
    }
    if (menu instanceof HTMLElement) {
      scheduleOverflowMenuLabelTitles(menu)
    }
  }

  function releaseOverflowMenuHeight() {
    const menu = container.value?.querySelector('.shaka-overflow-menu')
    if (menu instanceof HTMLElement) {
      menu.style.minBlockSize = ''
      scheduleOverflowMenuLabelTitles(menu)
    }
  }

  // The menu is only rebuilt when the UI configuration changes, so switching
  // the layout has to reach the existing one.
  watch(() => store.getters.getUsePlayerMenuGrid, () => {
    if (getUi()) {
      setupOverflowMenuLayout(getUi().getControls().getControlsContainer())
    }
  })

  /** @type {ResizeObserver|null} */
  let overflowMenuResizeObserver = null

  /** @type {MutationObserver|null} */
  let overflowMenuMutationObserver = null

  /** @type {number|null} */
  let overflowMenuTitleFrame = null

  /** How tall the overflow menu is while its own tiles are shown. */
  let overflowMenuIdleHeight = 0

  /** @type {HTMLElement|null} */
  let overflowMenuElement = null
  let cleanupPhoneOptionsMenu = null
  let cleanupSubmenuScrolling = null

  function releaseOverflowMenu() {
    if (overflowMenuResizeObserver) {
      overflowMenuResizeObserver.disconnect()
      overflowMenuResizeObserver = null
    }

    if (overflowMenuMutationObserver) {
      overflowMenuMutationObserver.disconnect()
      overflowMenuMutationObserver = null
    }

    if (overflowMenuTitleFrame !== null) {
      cancelAnimationFrame(overflowMenuTitleFrame)
      overflowMenuTitleFrame = null
    }

    cleanupPhoneOptionsMenu?.()
    cleanupPhoneOptionsMenu = null
    cleanupSubmenuScrolling?.()
    cleanupSubmenuScrolling = null
    if (overflowMenuElement) {
      removeOverlayScrollbars(overflowMenuElement)
      overflowMenuElement = null
    }
  }

  return {
    setupOverflowMenuLayout,
    scheduleOverflowMenuLabelTitles,
    getOverflowMenuElement: () => overflowMenuElement,
    releaseOverflowMenu,
  }
}

/** @typedef {ReturnType<typeof useOverflowMenuLayout>} OverflowMenuLayout */
