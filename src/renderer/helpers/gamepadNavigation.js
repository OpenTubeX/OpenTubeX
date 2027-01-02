import { findPinnedAncestor } from './focusClearance'
import { gamepadInputLast } from './gamepadInput'
import { focusWithRemote, isTextField } from './focusWithRemote'
import { isCovered } from './player/fullWindowPage'
import { isRendered } from './rendered'
import { finishTvRowGlides } from './tvRowScroll'

const GAMEPAD_AXIS_THRESHOLD = 0.55
const GAMEPAD_REPEAT_DELAY = 350
const GAMEPAD_REPEAT_INTERVAL = 110
const GAMEPAD_ACTIVE_RANGE_ATTRIBUTE = 'data-gamepad-active'
const GAMEPAD_SCROLL_AXIS = 3
// Below this, an axis is at rest and does not scroll.
const GAMEPAD_AXIS_DEAD_ZONE = 0.2
// Pixels per second at full tilt of the right stick
const GAMEPAD_SCROLL_SPEED = 1800
// Keeps a long frame from jumping the page
const GAMEPAD_SCROLL_MAX_FRAME = 50
/**
 * Asks the focused element to handle a gamepad action first, for example the
 * video, which plays and seeks with it. Handlers call preventDefault().
 */
export const GAMEPAD_ACTION_EVENT = 'opentubex:gamepad-action'

const GAMEPAD_BUTTONS = {
  primary: 0,
  back: 1,
  // Y on Xbox layouts, which opens what a right click or long press opens
  menu: 3,
  playPause: 9,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
}

const DIRECTION_ACTIONS = new Set(['up', 'down', 'left', 'right'])
const ACTION_ORDER = ['up', 'down', 'left', 'right', 'primary', 'back', 'menu', 'playPause']
const GAMEPAD_LAYER_SELECTOR = [
  '[role="dialog"]',
  // Sheets open as modal dialogs, which make the page behind them inert.
  'dialog:modal',
  '[role="menu"]',
  '.shaka-overflow-menu:not(.shaka-hidden)',
  '.shaka-settings-menu:not(.shaka-hidden)',
  '.shaka-sub-menu:not(.shaka-hidden)',
  '.shaka-context-menu:not(.shaka-hidden)',
  // Dropdowns of icon buttons, such as notifications, close once the focus
  // leaves them. One that is leaving is closed already.
  '.dropdownLayer:not(.icon-dropdown-leave-active) > .iconDropdown',
  // The TV layout's search, which opens over the page
  '.topNav.tvLayout.phoneSearchOpen',
].join(',')
// Sliders with two axes, such as the color picker's area. Like range inputs,
// they take the directions only once activated.
const AREA_SLIDER_SELECTOR = '[role="slider"]'
// Groups with a single focus stop, whose items the arrow keys move between, such as a calendar's days
const ARROW_KEY_GROUP_SELECTOR = '[data-arrow-key-group]'
// A menu's fly-out, which its entry holds
const NESTED_MENU_SELECTOR = '[role="menu"] [role="menu"]'
// The sheet that phones and TVs show the player's settings in (phoneOptionsMenu.js).
// Its close button and the back button of submenus lie beside the menus in it.
const PLAYER_OPTIONS_SHEET_SELECTOR = 'dialog.phonePlayerOptions[open]'
const PLAYER_OPTIONS_SHEET_BACK_SELECTOR = '.phonePlayerOptions > .shaka-back-to-overflow-button'
// A submenu's action in the sheet's header is fixed to the sheet, which
// contains its layout (phonePlayerOptions.css), so it moves with the header.
const PLAYER_OPTIONS_SHEET_HEADER_ACTION_SELECTOR = '.phonePlayerOptions[data-header-action] .ft-submenu-header-action'
// Toasts float over the page and its layers, so their buttons can be reached
// from both. Not the toast itself, which sonner makes focusable as a whole.
const TOAST_SELECTOR = '.toast-holder [data-sonner-toast]:not([data-removed="true"])'
// The page of the tab that is shown
const PAGE_SELECTOR = '.tabContent[aria-hidden="false"]'
// Gamepads and TV remotes seek and play from the video itself, so it is a focus stop.
const VIDEO_SELECTOR = '.shaka-video-container'
const ARROW_KEY_DIRECTIONS = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
}
// Remotes that work as a keyboard send either one for their Back button.
const REMOTE_BACK_KEYS = new Set(['Backspace', 'BrowserBack'])
// Controls that Enter activates by itself
const PRESSABLE_SELECTOR = 'a[href], button, summary, input:is([type="button"], [type="image"], [type="reset"], [type="submit"])'
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]',
  '[role="tab"]',
  '.tabBar .tab[role="button"]',
].join(',')

// The TV layout's navigation rail beside the page, which the focus only enters
// toward the start of the line, like the navigation of Android TV's own apps.
const NAVIGATION_RAIL_SELECTOR = '[data-navigation-rail]'
// A list's videos and playlists, where the TV layout stops the focus once.
// Holding the center opens the item's menu. Channels keep their subscribe
// button, and posts their links, polls and ratings.
const LIST_ITEM_SELECTOR = '.ft-list-video.ft-list-item'

// A page of a tab, which stays behind the watch page and keeps its place in the tab's history.
const PAGE_ROOT_SELECTOR = `${PAGE_SELECTOR} > .routerView`

let remoteNavigationActive = false
let gamepadNavigationActive = false
// Until when Back returns the focus to the page, see restorePageFocusAfterBack()
let restoreFocusUntil = 0
/** The last focus of each page, to return to when it shows again. @type {WeakMap<Element, WeakRef<HTMLElement>>} */
const pageFocus = new WeakMap()
/** Where the focus left the page for the rail, to return to from there. @type {WeakRef<HTMLElement> | null} */
let railReturnTarget = null
// Instead of a next element: the page scrolls on, see findSpatialCandidate()
const SCROLL_PAGE = Symbol('scroll page')
const SCROLLING_OVERFLOW = new Set(['auto', 'scroll', 'overlay'])

/**
 * Enables navigation with controllers that follow the standard Gamepad mapping.
 *
 * @param {object} options
 * @param {() => void} options.onBack
 * @param {() => void} options.onNavigate
 * @param {() => void} options.onPlayPause
 * @returns {() => void}
 */
export function initializeGamepadNavigation({ onBack, onNavigate, onPlayPause }) {
  if (typeof navigator.getGamepads !== 'function') {
    return () => {}
  }

  /** @type {Map<string, number>} */
  const heldActions = new Map()
  let animationFrame = null
  let stopped = false
  /** @type {{ target: Element | null, focus: Element | null, root: Element | Document, timestamp: number } | null} */
  let stickScroll = null
  /**
   * The axes of each connected gamepad that have been at rest since it
   * connected. Controllers without the standard mapping can report pedals,
   * triggers and throttles that rest at one end where a stick is expected, and
   * a stick can be stuck, so an axis counts only once it has been centered.
   * Otherwise it would scroll the page and move the focus on its own.
   * @type {Map<number, { id: string, axes: Set<number> }>}
   */
  const centeredAxes = new Map()
  /**
   * @param {Gamepad} gamepad
   * @param {number} axisIndex
   * @returns {number} the axis's value, or 0 until it has been centered
   */
  const readAxis = (gamepad, axisIndex) => {
    const value = gamepad.axes[axisIndex] ?? 0
    let centered = centeredAxes.get(gamepad.index)
    if (centered?.id !== gamepad.id) {
      centered = { id: gamepad.id, axes: new Set() }
      centeredAxes.set(gamepad.index, centered)
    }
    if (Math.abs(value) < GAMEPAD_AXIS_DEAD_ZONE) {
      centered.axes.add(axisIndex)
    }
    return centered.axes.has(axisIndex) ? value : 0
  }
  // Chromium shows where scripts move the focus only after keyboard input, so
  // menus and dialogs that a gamepad opened or closed would hide the focus they
  // move or return. Until a pointer or key is used again, focusing shows it.
  const nativeFocus = HTMLElement.prototype.focus
  /** @param {FocusOptions} [options] */
  HTMLElement.prototype.focus = function (options) {
    nativeFocus.call(this, gamepadInputLast.value && options?.focusVisible === undefined ? { ...options, focusVisible: true } : options)
  }
  /** @param {Event} event */
  const handleOtherInput = (event) => {
    if (!event.isTrusted) return
    gamepadInputLast.value = false
    restoreFocusUntil = 0
  }
  // Its own listener, as the remote's stops with the remote.
  /** @param {FocusEvent} event */
  const rememberGamepadPageFocus = event => rememberPageFocus(event)

  function startPolling() {
    if (animationFrame === null && !stopped) {
      animationFrame = requestAnimationFrame(pollGamepads)
    }
  }

  /** @param {number} timestamp */
  function pollGamepads(timestamp) {
    animationFrame = null
    const gamepads = getConnectedGamepads()
    // A gamepad that connects again has to center its axes again. Polling
    // pauses while the window is hidden, so the events below cover that time.
    for (const index of centeredAxes.keys()) {
      if (!gamepads.some(gamepad => gamepad.index === index)) centeredAxes.delete(index)
    }

    if (!document.hasFocus()) {
      heldActions.clear()
      stickScroll = null
    } else {
      scrollWithStick(gamepads, timestamp)
      const pressedActions = getPressedActions(gamepads, readAxis)

      for (const action of ACTION_ORDER) {
        if (!pressedActions.has(action)) {
          // A held direction can wait for its release, such as a seek.
          if (heldActions.delete(action) && DIRECTION_ACTIONS.has(action)) dispatchGamepadAction('release', false, action)
          continue
        }

        const nextRepeat = heldActions.get(action)
        if (nextRepeat === undefined) {
          runAction(action)
          heldActions.set(
            action,
            DIRECTION_ACTIONS.has(action) ? timestamp + GAMEPAD_REPEAT_DELAY : Number.POSITIVE_INFINITY
          )
        } else if (timestamp >= nextRepeat) {
          runAction(action, true)
          heldActions.set(action, timestamp + GAMEPAD_REPEAT_INTERVAL)
        }
      }
    }

    if (gamepads.length > 0 || heldActions.size > 0) {
      // Another window gets the input until this one has the focus again
      if (document.hasFocus()) startPolling()
    } else {
      gamepadInputLast.value = false
    }
  }

  /**
   * The right stick scrolls what holds the focus, such as text without
   * controls that the D-pad cannot stop at.
   * @param {Gamepad[]} gamepads
   * @param {number} timestamp
   */
  function scrollWithStick(gamepads, timestamp) {
    let axis = 0
    for (const gamepad of gamepads) {
      const value = readAxis(gamepad, GAMEPAD_SCROLL_AXIS)
      if (Math.abs(value) > Math.abs(axis)) axis = value
    }
    if (Math.abs(axis) < GAMEPAD_AXIS_DEAD_ZONE) {
      stickScroll = null
      return
    }

    const focus = document.activeElement
    const root = getNavigationRoot()
    if (stickScroll === null) {
      stickScroll = { target: getStickScrollTarget(), focus, root, timestamp }
      return
    }
    // Looked up again only when the focus or the open layer changes, such as
    // when the D-pad moves on while the stick stays tilted.
    if (stickScroll.focus !== focus || stickScroll.root !== root) {
      stickScroll.target = getStickScrollTarget()
      stickScroll.focus = focus
      stickScroll.root = root
    }
    const elapsed = Math.min(timestamp - stickScroll.timestamp, GAMEPAD_SCROLL_MAX_FRAME)
    stickScroll.timestamp = timestamp
    const tilt = (Math.abs(axis) - GAMEPAD_AXIS_DEAD_ZONE) / (1 - GAMEPAD_AXIS_DEAD_ZONE)
    // Squared, so a light tilt scrolls slowly enough to read.
    stickScroll.target?.scrollBy({ top: Math.sign(axis) * tilt * tilt * GAMEPAD_SCROLL_SPEED * elapsed / 1000, behavior: 'instant' })
  }

  /**
   * @param {string} action
   * @param {boolean} [repeat] Whether a held button repeats the action
   */
  function runAction(action, repeat = false) {
    gamepadInputLast.value = true
    if (DIRECTION_ACTIONS.has(action)) {
      onNavigate()
      // A focus that scrolled away, such as an inline video, moves to what shows instead.
      if (isFocusScrolledAway() || !dispatchGamepadAction(action, repeat)) {
        moveGamepadFocus(action, { repeat })
      }
    } else if (action === 'primary') {
      onNavigate()
      if (!dispatchGamepadAction(action)) {
        activateGamepadFocus()
      }
    } else if (action === 'back') {
      onNavigate()
      if (!deactivateActiveRangeInput()) {
        onBack()
        restorePageFocusAfterBack()
      }
    } else if (action === 'menu') {
      onNavigate()
      const focused = document.activeElement
      if (focused instanceof HTMLElement && focused !== document.body && isVisible(focused)) {
        openContextMenu(focused, 'gamepad')
      }
    } else if (action === 'playPause') {
      onPlayPause()
    }
  }

  /** @param {GamepadEvent} event */
  function handleGamepadChange(event) {
    centeredAxes.delete(event.gamepad.index)
    startPolling()
  }

  window.addEventListener('gamepadconnected', handleGamepadChange)
  window.addEventListener('gamepaddisconnected', handleGamepadChange)
  window.addEventListener('focus', startPolling)
  window.addEventListener('pointerdown', handleOtherInput, true)
  window.addEventListener('keydown', handleOtherInput, true)
  window.addEventListener('focusin', rememberGamepadPageFocus)
  gamepadNavigationActive = true
  startPolling()

  return () => {
    // Unplugging the gamepad can stop this before a poll sees the release.
    for (const action of heldActions.keys()) {
      if (DIRECTION_ACTIONS.has(action)) dispatchGamepadAction('release', false, action)
    }
    stopped = true
    gamepadNavigationActive = false
    gamepadInputLast.value = false
    HTMLElement.prototype.focus = nativeFocus
    window.removeEventListener('focusin', rememberGamepadPageFocus)
    window.removeEventListener('gamepadconnected', handleGamepadChange)
    window.removeEventListener('gamepaddisconnected', handleGamepadChange)
    window.removeEventListener('focus', startPolling)
    window.removeEventListener('pointerdown', handleOtherInput, true)
    window.removeEventListener('keydown', handleOtherInput, true)
    if (animationFrame !== null) {
      cancelAnimationFrame(animationFrame)
    }
  }
}

/**
 * Lets the focused element handle a gamepad action first. Only a focus that
 * shows counts: the player also focuses its video for its shortcuts after
 * clicks. An active slider takes left, right and A itself, but up and down
 * still leave it, such as from the seek bar to the video, and a release still
 * ends a held seek.
 * @param {string} action The action, or release once a held direction is let go
 * @param {boolean} [repeat] Whether a held button repeats the action
 * @param {string} [released] The direction that a release lets go of
 * @returns {boolean} whether the element handled it
 */
function dispatchGamepadAction(action, repeat = false, released = undefined) {
  const focused = document.activeElement
  if (!(focused instanceof HTMLElement) || !focused.matches(':focus-visible') ||
    (focused.hasAttribute(GAMEPAD_ACTIVE_RANGE_ATTRIBUTE) && !['up', 'down', 'release'].includes(action))) {
    return false
  }
  return !focused.dispatchEvent(new CustomEvent(GAMEPAD_ACTION_EVENT, {
    bubbles: true,
    cancelable: true,
    detail: { action, repeat, released },
  }))
}

/**
 * The scroll container around the focus, or else the page or the largest one in the open layer.
 * @returns {Element | null}
 */
export function getStickScrollTarget() {
  const root = getNavigationRoot()
  const focused = document.activeElement
  for (let element = focused instanceof HTMLElement ? focused : null; element !== null && element !== document.body; element = element.parentElement) {
    if (element.scrollHeight > element.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(element).overflowY)) {
      return element
    }
    if (element === root) break
  }
  if (root === document) return document.scrollingElement

  // Nested scroll containers use overlay scrollbars.
  let largest = null
  let largestArea = 0
  for (const viewport of root.querySelectorAll('[data-overlayscrollbars-viewport]')) {
    const { width, height } = viewport.getBoundingClientRect()
    if (viewport.scrollHeight > viewport.clientHeight + 1 && width * height > largestArea) {
      largest = viewport
      largestArea = width * height
    }
  }
  return largest
}

/**
 * Moves focus with the arrow keys and activates controls with Enter, which TV
 * remotes send for their D-pad. Holding Enter opens a control's menu. Pages and
 * components handle these keys first, so grids, menus, text fields and the
 * player keep the keys they use.
 *
 * @param {object} options
 * @param {() => void} options.onBack
 * @param {() => void} options.onNavigate
 * @returns {() => void}
 */
export function initializeRemoteNavigation({ onBack, onNavigate }) {
  remoteNavigationActive = true
  /**
   * A press of the D-pad's center on a link or button, which its release
   * activates unless holding it opened a menu.
   * @type {{ element: HTMLElement, held: boolean, menuOpened: boolean } | null}
   */
  let press = null
  /**
   * Whether the focus moved since the last frame. A held key repeats faster
   * than slow TV boxes move the focus and render it, so those repeats would
   * queue up and keep moving the focus long after the key was released.
   */
  let moveAwaitsFrame = false

  /**
   * @param {KeyboardEvent} event
   * @param {'up' | 'down' | 'left' | 'right'} direction
   * @returns {boolean} whether the remote's navigation took the key
   */
  function moveWithRemote(event, direction) {
    if (event.repeat && moveAwaitsFrame) return true
    onNavigate()
    if (!moveGamepadFocus(direction, { remote: true, repeat: event.repeat })) return false
    moveAwaitsFrame = true
    requestAnimationFrame(() => { moveAwaitsFrame = false })
    return true
  }

  /** Holding the D-pad's center opens the menu that a long press opens on touchscreens. */
  function openHeldMenu() {
    if (press === null || press.held) return
    press.held = true
    press.menuOpened = openContextMenu(press.element, 'remote')
  }

  /**
   * A held key repeats, which would activate a control again and again. Android
   * TV doesn't pass the repeats of the D-pad's center on and reports the hold
   * instead (MainActivity.java).
   * @param {KeyboardEvent} event
   */
  function handleRepeatedEnter(event) {
    if (!event.isTrusted || event.key !== 'Enter' || !event.repeat) return
    event.preventDefault()
    event.stopImmediatePropagation()
    openHeldMenu()
  }

  /** @param {KeyboardEvent} event */
  function handleKeydown(event) {
    // Synthetic events, such as the ones gamepads send to open lists, are no remote input.
    if (!event.isTrusted || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return
    }

    const direction = ARROW_KEY_DIRECTIONS[event.key]
    const focused = document.activeElement
    if (direction !== undefined) {
      if (usesArrowKey(focused, direction)) return
      if (moveWithRemote(event, direction)) {
        event.preventDefault()
      }
      return
    }

    if (REMOTE_BACK_KEYS.has(event.key)) {
      if (event.key === 'Backspace' && focused !== null && isTextField(focused)) return
      event.preventDefault()
      // Holding the button goes back once.
      if (event.repeat) return
      onNavigate()
      if (!deactivateActiveRangeInput()) {
        onBack()
        restorePageFocusAfterBack()
      }
      return
    }

    // An Enter that moved the focus, such as a search that hides the keyboard, is done.
    if (event.key !== 'Enter' || event.target !== focused) return
    if (isRemoteActivationTarget(focused)) {
      event.preventDefault()
      onNavigate()
      activateGamepadFocus({ remote: true })
    } else if (focused instanceof HTMLElement && focused.matches(PRESSABLE_SELECTOR)) {
      // Like Android's own views, activate on release, so holding can open a menu instead.
      event.preventDefault()
      press = { element: focused, held: false, menuOpened: false }
    }
  }

  /** @param {KeyboardEvent} event */
  function handleKeyup(event) {
    if (event.key !== 'Enter' || press === null) return
    const { element, menuOpened } = press
    press = null
    if (!menuOpened && element.isConnected) {
      element.click()
    }
  }

  function cancelPress() {
    press = null
  }

  /** @param {Event} event */
  function cancelFocusRestoration(event) {
    if (event.isTrusted) restoreFocusUntil = 0
  }

  /**
   * Tabs switch with left and right, which would keep the TV layout's remote
   * from reaching the rail or anything else beside them. There the center
   * button switches to the focused tab instead.
   * @param {KeyboardEvent} event
   */
  function handleTabKeydown(event) {
    const direction = ARROW_KEY_DIRECTIONS[event.key]
    if (!event.isTrusted || !isTvLayout() || (direction !== 'left' && direction !== 'right') ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      !(event.target instanceof Element) || !event.target.matches('[role="tab"]')) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    moveWithRemote(event, direction)
  }

  window.addEventListener('focusin', rememberPageFocus)
  window.addEventListener('pointerdown', cancelFocusRestoration, true)
  window.addEventListener('keydown', cancelFocusRestoration, true)
  window.addEventListener('keydown', handleTabKeydown, true)
  window.addEventListener('keydown', handleRepeatedEnter, true)
  window.addEventListener('keydown', handleKeydown)
  window.addEventListener('keyup', handleKeyup, true)
  window.addEventListener('opentubex:remote-center-held', openHeldMenu)
  window.addEventListener('blur', cancelPress)
  return () => {
    remoteNavigationActive = false
    press = null
    window.removeEventListener('focusin', rememberPageFocus)
    window.removeEventListener('pointerdown', cancelFocusRestoration, true)
    window.removeEventListener('keydown', cancelFocusRestoration, true)
    window.removeEventListener('keydown', handleTabKeydown, true)
    window.removeEventListener('keydown', handleRepeatedEnter, true)
    window.removeEventListener('keydown', handleKeydown)
    window.removeEventListener('keyup', handleKeyup, true)
    window.removeEventListener('opentubex:remote-center-held', openHeldMenu)
    window.removeEventListener('blur', cancelPress)
  }
}

/**
 * Opens the element's menu, which a right click or a long press opens otherwise.
 * @param {HTMLElement} element
 * @param {'remote' | 'gamepad'} source A remote's held center is a long press.
 *   A gamepad's menu button is the Menu key, which reports no button, but the
 *   mobile apps open their touch menus for it.
 * @returns {boolean} whether a menu took the event
 */
function openContextMenu(element, source) {
  const { left, top, width, height } = getNavigationElement(element).getBoundingClientRect()
  return !element.dispatchEvent(new PointerEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    composed: true,
    pointerType: source === 'remote' || process.env.IS_CAPACITOR ? 'touch' : '',
    button: source === 'remote' ? 0 : -1,
    clientX: left + width / 2,
    clientY: top + height / 2,
  }))
}

/** @param {FocusEvent} event */
function rememberPageFocus(event) {
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  const page = target.closest(PAGE_ROOT_SELECTOR)
  if (page !== null) pageFocus.set(page, new WeakRef(target))
}

/** @returns {boolean} whether the focus is on something that shows */
function hasUsableFocus() {
  const focused = document.activeElement
  return focused instanceof HTMLElement && focused !== document.body && isVisible(focused) &&
    focused.closest('[aria-hidden="true"], [inert]') === null
}

/**
 * A remote has no pointer to pick up where it left a page, so a page that
 * shows again, such as after Back from a video, gets its last focus back.
 * Gamepads get it back after their Back button, see initializeGamepadNavigation().
 * @returns {boolean} whether the focus returned
 */
export function restorePageFocus() {
  if ((!remoteNavigationActive && !gamepadNavigationActive) || hasUsableFocus()) return false
  const page = Array.from(document.querySelectorAll(`${PAGE_ROOT_SELECTOR}[aria-hidden="false"]`)).find(isVisible)
  const target = page === undefined ? undefined : pageFocus.get(page)?.deref()
  if (target === undefined || !target.isConnected || !isVisible(target) ||
    target.closest('[aria-hidden="true"], [inert]') !== null) {
    return false
  }
  target.focus({ preventScroll: true, focusVisible: true })
  getNavigationElement(target).scrollIntoView({ block: 'nearest', inline: 'nearest' })
  return true
}

/**
 * Closing a layer can leave the focus nowhere, such as settings opened from
 * a menu that is gone by then, and going back shows another page. Either
 * returns the focus to where it was in the page, once the layer has left. What
 * opened the layer, such as the TV layout's rail, has a frame to take it first.
 */
function restorePageFocusAfterBack() {
  restoreFocusUntil = performance.now() + 1000
  let wasLost = false
  const check = () => {
    if (performance.now() >= restoreFocusUntil || (wasLost && restorePageFocus())) return
    wasLost = !hasUsableFocus()
    requestAnimationFrame(check)
  }
  requestAnimationFrame(check)
}

/**
 * For controls that keep their keys from the page's shortcuts. A TV remote's
 * D-pad still has to move the focus out of them, and its Back button to leave
 * the layer or page around them, as a gamepad's does. Both send an Escape that
 * the app dispatches itself.
 * @param {KeyboardEvent} event
 */
export function stopKeyExceptRemoteNavigation(event) {
  const isRemoteKey = remoteNavigationActive &&
    (Object.hasOwn(ARROW_KEY_DIRECTIONS, event.key) || REMOTE_BACK_KEYS.has(event.key))
  const isBack = event.key === 'Escape' && !event.isTrusted
  if (event.defaultPrevented || !(isRemoteKey || isBack)) {
    event.stopPropagation()
  }
}

/**
 * Whether the focused control still uses the arrow key itself, such as a caret
 * that can move further in its text, or an open list.
 * @param {Element | null} element
 * @param {'up' | 'down' | 'left' | 'right'} direction
 */
function usesArrowKey(element, direction) {
  if (!(element instanceof HTMLElement)) return false
  if (element.getAttribute('role') === 'combobox' && element.getAttribute('aria-expanded') === 'true') return true
  if (element.isContentEditable) return direction === 'left' || direction === 'right'
  // Some fields, such as number fields, have no caret position to check.
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) || element.selectionStart === null) {
    return false
  }

  const { selectionStart, selectionEnd, value } = element
  // Right-to-left text starts at the right.
  const towardStart = getComputedStyle(element).direction === 'rtl' ? 'right' : 'left'
  switch (direction) {
    case 'left':
    case 'right':
      return direction === towardStart ? selectionEnd > 0 : selectionStart < value.length
    case 'up':
      return element instanceof HTMLTextAreaElement && selectionStart > 0 && value.lastIndexOf('\n', selectionStart - 1) !== -1
    case 'down':
      return element instanceof HTMLTextAreaElement && value.indexOf('\n', selectionEnd) !== -1
  }
}

/**
 * Controls that Enter doesn't activate by itself: remotes have no Space key
 * to toggle checkboxes, and sliders take the arrow keys only once activated.
 * Without a visible focus, Enter moves the focus into the page.
 * @param {Element | null} element
 */
function isRemoteActivationTarget(element) {
  return !(element instanceof HTMLElement) ||
    element === document.body ||
    !isVisible(element) ||
    element.matches(AREA_SLIDER_SELECTOR) ||
    (element instanceof HTMLInputElement && ['checkbox', 'radio', 'range'].includes(element.type))
}

function getConnectedGamepads() {
  try {
    return Array.from(navigator.getGamepads())
      .filter(gamepad => gamepad != null && gamepad.connected !== false)
  } catch {
    return []
  }
}

/**
 * @param {Gamepad[]} gamepads
 * @param {(gamepad: Gamepad, axisIndex: number) => number} readAxis
 */
function getPressedActions(gamepads, readAxis) {
  const actions = new Set()

  for (const gamepad of gamepads) {
    for (const [action, buttonIndex] of Object.entries(GAMEPAD_BUTTONS)) {
      const button = gamepad.buttons[buttonIndex]
      if (button?.pressed || button?.value > 0.5) {
        actions.add(action)
      }
    }

    const horizontalAxis = readAxis(gamepad, 0)
    const verticalAxis = readAxis(gamepad, 1)
    if (Math.abs(horizontalAxis) >= GAMEPAD_AXIS_THRESHOLD) {
      actions.add(horizontalAxis < 0 ? 'left' : 'right')
    }
    if (Math.abs(verticalAxis) >= GAMEPAD_AXIS_THRESHOLD) {
      actions.add(verticalAxis < 0 ? 'up' : 'down')
    }
  }

  return actions
}

/**
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @param {object} [options]
 * @param {boolean} [options.remote] For a TV remote, which opens the keyboard of text fields with Enter
 * @param {boolean} [options.repeat] Whether the direction is held
 * @returns {boolean}
 */
function moveGamepadFocus(direction, { remote = false, repeat = false } = {}) {
  finishTvRowGlides()
  const activeElement = document.activeElement
  if (
    activeElement instanceof HTMLElement &&
    activeElement.matches(AREA_SLIDER_SELECTOR) &&
    activeElement.hasAttribute(GAMEPAD_ACTIVE_RANGE_ATTRIBUTE) &&
    !isFocusScrolledAway()
  ) {
    // Holding a direction takes the larger steps of Shift.
    sendArrowKey(activeElement, activeElement, direction, repeat)
    return true
  }
  // A slider that scrolled out of view leaves for what shows instead of changing.
  if (
    activeElement instanceof HTMLInputElement &&
    activeElement.type === 'range' &&
    activeElement.hasAttribute(GAMEPAD_ACTIVE_RANGE_ATTRIBUTE) &&
    !isFocusScrolledAway()
  ) {
    if (direction === 'left' || direction === 'right') {
      adjustRangeInput(activeElement, direction)
      return true
    }
  }

  if (
    activeElement instanceof HTMLElement &&
    activeElement.getAttribute('role') === 'combobox' &&
    activeElement.getAttribute('aria-expanded') === 'true'
  ) {
    activeElement.dispatchEvent(new KeyboardEvent('keydown', {
      key: `Arrow${direction[0].toUpperCase()}${direction.slice(1)}`,
      bubbles: true,
      cancelable: true,
    }))
    return true
  }

  // A remote's own key reached the group already.
  const arrowKeyGroup = remote ? null : activeElement?.closest(ARROW_KEY_GROUP_SELECTOR) ?? null
  if (arrowKeyGroup !== null && !isFocusScrolledAway() && sendArrowKey(activeElement, arrowKeyGroup, direction)) return true

  const flyoutOpener = findFlyoutOpener(activeElement, direction)
  if (flyoutOpener !== null) {
    flyoutOpener.focus({ preventScroll: true, focusVisible: true })
    flyoutOpener.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    return true
  }

  if (remote && restorePageFocus()) return true
  const fastTarget = findFastTvListNeighbor(activeElement, direction)
  if (fastTarget !== null) {
    if (remote) {
      focusWithRemote(fastTarget)
    } else {
      fastTarget.focus({ preventScroll: true, focusVisible: true })
    }
    getNavigationElement(fastTarget).scrollIntoView({ block: 'nearest', inline: 'nearest' })
    return true
  }
  const focusableElements = getFocusableElements()
  const focused = activeElement instanceof HTMLElement && activeElement !== document.body && isVisible(activeElement)
    ? activeElement
    : null
  const rail = focused?.closest(NAVIGATION_RAIL_SELECTOR) ?? null
  if (rail !== null && direction === getLineEndDirection(focused)) {
    // Back to where the page had the focus, if it still shows.
    const target = railReturnTarget?.deref()
    railReturnTarget = null
    if (target !== undefined && target.isConnected && focusableElements.includes(target) &&
      isOnScreen(getNavigationRect(target))) {
      target.focus({ preventScroll: true, focusVisible: true })
      return true
    }
  }
  let nextElement
  const scroller = focused === null ? null : getScrollContainer(focused)
  // From the rail, or without a focus, the page starts with its content
  // instead of the buttons in its header.
  const content = (focused === null || (rail !== null && direction === getLineEndDirection(focused)))
    ? findOnScreenContent(focusableElements)
    : null
  if (content !== null) {
    nextElement = content
  } else if (focused === null || isScrolledAway(focused, scroller)) {
    // Without a focus, or one that its list or the page scrolled away from,
    // such as with the right stick, start from what shows there.
    nextElement = findOnScreenCandidate(focusableElements, direction, scroller)
  } else if (focusableElements.includes(focused)) {
    nextElement = findSpatialCandidate(focused, focusableElements, direction)
  } else {
    nextElement = findCandidateFromUnlistedFocus(focused, focusableElements, direction)
  }

  if (nextElement === null || nextElement === SCROLL_PAGE) {
    // Text can follow the last control, so the page scrolls on instead. With
    // more to focus beyond it, such as the header, the focus stays in view.
    // The rail stays in place over the page, which scrolls only from the page.
    const distance = getNavigationRoot() === document && rail === null
      ? getPageScrollDistance(direction, nextElement === SCROLL_PAGE && focused !== null ? getNavigationRect(focused) : null)
      : 0
    const scrolls = distance > 0
    if (scrolls) {
      window.scrollBy({ top: direction === 'down' ? distance : -distance, behavior: 'smooth' })
    }
    // Taking the key also keeps WebView's own spatial navigation, which TVs
    // turn on and which focuses scroll containers, out of the way.
    return scrolls || remote
  }

  const nextRail = nextElement.closest(NAVIGATION_RAIL_SELECTOR)
  if (focused !== null && rail === null && nextRail !== null) {
    railReturnTarget = new WeakRef(focused)
    // The rail starts at the page that shows, like the navigation of Android TV's own apps.
    const current = nextRail.querySelector('.tvNavCurrent')
    if (current instanceof HTMLElement && focusableElements.includes(current)) nextElement = current
  }
  if (remote) {
    focusWithRemote(nextElement)
  } else {
    nextElement.focus({ preventScroll: true, focusVisible: true })
  }
  getNavigationElement(nextElement).scrollIntoView({ block: 'nearest', inline: 'nearest' })
  return true
}

/**
 * Lets a control that arrow keys operate handle a direction.
 * @param {Element} target
 * @param {Element} boundary What handles the key. It goes no further, such as to the player's shortcuts.
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @param {boolean} [shiftKey]
 * @returns {boolean} whether the control used the key
 */
function sendArrowKey(target, boundary, direction, shiftKey = false) {
  /** @param {Event} event */
  const stop = event => event.stopPropagation()
  boundary.addEventListener('keydown', stop)
  const unused = target.dispatchEvent(new KeyboardEvent('keydown', {
    key: `Arrow${direction[0].toUpperCase()}${direction.slice(1)}`,
    shiftKey,
    bubbles: true,
    cancelable: true,
  }))
  boundary.removeEventListener('keydown', stop)
  return !unused
}

/**
 * A fly-out keeps the focus to itself, except toward the menu it opened from,
 * where the focus returns to the entry that opened it.
 * @param {Element | null} focused
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @returns {HTMLElement | null}
 */
function findFlyoutOpener(focused, direction) {
  if (!(focused instanceof HTMLElement) || (direction !== 'left' && direction !== 'right')) return null
  const flyout = focused.closest(NESTED_MENU_SELECTOR)
  if (flyout === null || isInlineMenu(flyout)) return null
  const opener = flyout.parentElement?.querySelector(':scope > [aria-haspopup="menu"]')
  // A fly-out can cover part of its menu, so the centers tell its side.
  return opener instanceof HTMLElement &&
    isCandidate(getNavigationRect(focused), getNavigationRect(opener), direction, true)
    ? opener
    : null
}

/**
 * Narrow windows show the entries of a fly-out below the one that opened it.
 * @param {Element} menu
 */
function isInlineMenu(menu) {
  return getComputedStyle(menu).position === 'static'
}

/**
 * O(1) neighbor lookup when moving within a TV grid or row of video/media items.
 * Avoids scanning the entire document with `querySelectorAll` and layout/style
 * queries on every D-pad press, falling back to full spatial search at edges or
 * whenever a layer, toast, or non-standard layout is present.
 * @param {Element | null} activeElement
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @returns {HTMLElement | null}
 */
function findFastTvListNeighbor(activeElement, direction) {
  if (!isTvLayout() || !(activeElement instanceof HTMLElement) || document.fullscreenElement !== null) {
    return null
  }
  if (!activeElement.matches('.ft-list-item .title[href], .mediaGrid a[href]')) {
    return null
  }
  if (document.querySelector(TOAST_SELECTOR) !== null) return null
  for (const layer of document.querySelectorAll(GAMEPAD_LAYER_SELECTOR)) {
    if (layer instanceof HTMLElement && isVisible(layer)) return null
  }
  if (document.querySelector('.ftVideoPlayer.fullWindow, .fullWindowCover') !== null) return null

  const item = activeElement.closest('[data-feed-item-key], .mediaGrid > li')
  if (!(item instanceof HTMLElement) || !item.parentElement) return null

  const sourceRect = getNavigationRect(activeElement)
  if (!isOnScreen(sourceRect)) return null

  // A covered card, such as a blocked one, has other stops than its title, so
  // the full search handles the row.
  const COVERED = Symbol('covered')
  /** @returns {HTMLElement | typeof COVERED | null} */
  const getItemStop = sibling => {
    const candidate = sibling.matches('a[href]')
      ? sibling
      : sibling.querySelector('.title[href]') ?? sibling.querySelector('a[href]')
    if (!(candidate instanceof HTMLElement)) return null
    if (candidate.closest('[inert], [aria-hidden="true"]')) return COVERED
    return isVisible(candidate) ? candidate : null
  }

  const horizontal = direction === 'left' || direction === 'right'
  if (horizontal) {
    const lineEnd = getLineEndDirection(activeElement)
    const forward = direction === lineEnd
    let sibling = forward ? item.nextElementSibling : item.previousElementSibling
    for (let steps = 0; sibling instanceof HTMLElement && steps < 4; steps++) {
      const target = getItemStop(sibling)
      if (target === COVERED) return null
      if (target !== null) {
        const targetRect = getNavigationRect(target)
        if (inBeam(sourceRect, targetRect, direction) && isCandidate(sourceRect, targetRect, direction, false)) {
          return target
        }
        // First visible sibling wrapped to another row, so we are at the row edge.
        return null
      }
      sibling = forward ? sibling.nextElementSibling : sibling.previousElementSibling
    }
    return null
  }

  const forward = direction === 'down'
  let sibling = forward ? item.nextElementSibling : item.previousElementSibling
  let nextRowEdge = null
  for (let steps = 0; sibling instanceof HTMLElement && steps < 16; steps++) {
    const target = getItemStop(sibling)
    if (target === COVERED) return null
    if (target !== null) {
      const targetRect = getNavigationRect(target)
      const inDirection = forward
        ? targetRect.top >= sourceRect.bottom - 4
        : targetRect.bottom <= sourceRect.top + 4
      if (inDirection) {
        const edge = forward ? targetRect.top : targetRect.bottom
        if (nextRowEdge === null) {
          nextRowEdge = edge
        } else if (Math.abs(edge - nextRowEdge) > Math.max(sourceRect.height, targetRect.height) * 0.5) {
          // Passed into a second row without finding a column match; fall back.
          return null
        }
        if (rangesOverlap(sourceRect.left, sourceRect.right, targetRect.left, targetRect.right)) {
          return target
        }
      }
    }
    sibling = forward ? sibling.nextElementSibling : sibling.previousElementSibling
  }
  return null
}

/**
 * Pages and dialogs move the focus to elements that are no stops themselves,
 * such as a heading, the dialog, or the player that the video's shortcuts
 * act in, from where navigation moves on.
 * @param {HTMLElement} focused
 * @param {HTMLElement[]} candidates
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @returns {HTMLElement | typeof SCROLL_PAGE | null}
 */
function findCandidateFromUnlistedFocus(focused, candidates, direction) {
  if (candidates.length === 0) return null
  // A focused container, such as a dialog, starts with its first control.
  const inside = candidates.find(candidate => focused.contains(candidate))
  if (inside !== undefined) return inside
  // The page behind an open layer starts with the layer's first control.
  if (focused.closest(GAMEPAD_LAYER_SELECTOR) !== candidates[0].closest(GAMEPAD_LAYER_SELECTOR)) return candidates[0]
  // Text moves on from where it is.
  return findSpatialCandidate(focused, candidates, direction)
}

/**
 * @param {object} [options]
 * @param {boolean} [options.remote] For a TV remote, see moveGamepadFocus()
 */
function activateGamepadFocus({ remote = false } = {}) {
  const activeElement = document.activeElement
  if (
    !(activeElement instanceof HTMLElement) ||
    activeElement === document.body ||
    !isVisible(activeElement)
  ) {
    return moveGamepadFocus('down', { remote })
  }

  if (activeElement.matches(VIDEO_SELECTOR)) {
    // Shaka also focuses the video after clicks and closed menus, to keep its
    // shortcuts working. The first press shows where the focus is instead of
    // playing or pausing, which the player does once it shows.
    if (!activeElement.matches(':focus-visible')) {
      activeElement.blur()
      activeElement.focus({ preventScroll: true, focusVisible: true })
    }
    return true
  }

  if (
    activeElement.getAttribute('role') === 'combobox' &&
    activeElement.getAttribute('aria-expanded') === 'true'
  ) {
    activeElement.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      bubbles: true,
      cancelable: true,
    }))
    return true
  }

  if (activeElement.matches(`input[type="range"], ${AREA_SLIDER_SELECTOR}`)) {
    setRangeInputActive(
      activeElement,
      !activeElement.hasAttribute(GAMEPAD_ACTIVE_RANGE_ATTRIBUTE)
    )
    return true
  }

  if (activeElement.matches(GAMEPAD_LAYER_SELECTOR)) {
    return moveGamepadFocus('down')
  }

  const activeLayer = activeElement.closest(GAMEPAD_LAYER_SELECTOR)
  const focusableElements = activeLayer === null ? [] : getFocusableElements(activeLayer)
  const activeIndex = focusableElements.indexOf(activeElement)
  activeElement.click()
  requestAnimationFrame(() => {
    if (
      !activeElement.isConnected &&
      activeLayer instanceof HTMLElement &&
      activeLayer.isConnected &&
      isVisible(activeLayer) &&
      !activeLayer.contains(document.activeElement)
    ) {
      const remainingFocusableElements = getFocusableElements(activeLayer)
      const nextElement = remainingFocusableElements[
        Math.min(Math.max(activeIndex, 0), remainingFocusableElements.length - 1)
      ]
      if (nextElement !== undefined) {
        nextElement.focus({ preventScroll: true, focusVisible: true })
        nextElement.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    }

    if (
      document.activeElement instanceof HTMLElement &&
      document.activeElement.matches(GAMEPAD_LAYER_SELECTOR)
    ) {
      moveGamepadFocus('down')
    }
  })
  return true
}

/** @param {Event} event */
function handleRangeInputBlur(event) {
  if (event.currentTarget instanceof HTMLElement) {
    setRangeInputActive(event.currentTarget, false)
  }
}

/**
 * @param {HTMLElement} input A range input or an area slider
 * @param {boolean} active
 */
function setRangeInputActive(input, active) {
  if (active) {
    input.setAttribute(GAMEPAD_ACTIVE_RANGE_ATTRIBUTE, 'true')
    input.addEventListener('blur', handleRangeInputBlur, { once: true })
  } else {
    input.removeAttribute(GAMEPAD_ACTIVE_RANGE_ATTRIBUTE)
    input.removeEventListener('blur', handleRangeInputBlur)
  }
}

/**
 * Releases a slider that a gamepad or remote activated, so it no longer takes the arrow keys.
 * @returns {boolean} false when no slider was active
 */
export function deactivateActiveRangeInput() {
  const activeElement = document.activeElement
  if (
    !(activeElement instanceof HTMLElement) ||
    !activeElement.hasAttribute(GAMEPAD_ACTIVE_RANGE_ATTRIBUTE)
  ) {
    return false
  }

  setRangeInputActive(activeElement, false)
  return true
}

/**
 * @param {Element | null} [navigationRootOverride]
 */
function getFocusableElements(navigationRootOverride = null) {
  const navigationRoot = navigationRootOverride ?? getNavigationRoot()
  const tv = isTvLayout()

  // Every press checks the whole page, so the checks that read no layout come first.
  const candidates = [
    ...navigationRoot.querySelectorAll(FOCUSABLE_SELECTOR),
    ...getToastControls(navigationRoot),
  ].filter(element => {
    if (!(element instanceof HTMLElement) || element.matches('[data-sonner-toast]')) {
      return false
    }
    if (element.tabIndex < 0 &&
      element.getAttribute('role') !== 'tab' &&
      !element.matches('.tabBar .tab[role="button"]') &&
      !element.matches(VIDEO_SELECTOR)) {
      return false
    }
    // A group's disabled items keep the focus that arrow keys gave them.
    if (element.matches(':disabled') ||
      (element.matches('[aria-disabled="true"]') && element.closest(ARROW_KEY_GROUP_SELECTOR) === null)) {
      return false
    }
    // Skip hidden background tabs and closing dropdowns without reading layout.
    if (element.closest('[inert], [aria-hidden="true"], .backgroundTab, .icon-dropdown-leave-active')) {
      return false
    }
    return true
  })

  if (!tv) {
    return candidates.filter(isVisible)
  }

  // In TV layout each list item has one focus stop (preferring `.title[href]`).
  // Check that preferred stop first so we skip layout/visibility reads on the
  // 5-10 other hidden/secondary controls inside every card.
  /** @type {HTMLElement[][]} */
  const stops = []
  /** @type {Map<Element, HTMLElement[]>} */
  const listItems = new Map()
  for (const element of candidates) {
    const listItem = element.closest(LIST_ITEM_SELECTOR)
    const group = listItems.get(listItem)
    if (group !== undefined) {
      group.push(element)
      continue
    }
    const stop = [element]
    stops.push(stop)
    if (listItem !== null) listItems.set(listItem, stop)
  }
  return stops
    .map(stop => [stop.find(element => element.matches('.title[href]')), ...stop].find(element => element && isVisible(element)))
    .filter(Boolean)
}

/**
 * The controls of the toasts that show over an open layer, unless the layer
 * is modal and makes them inert.
 * @param {Element | Document} navigationRoot
 * @returns {Element[]}
 */
function getToastControls(navigationRoot) {
  if (navigationRoot === document) return []
  const toasts = Array.from(document.querySelectorAll(TOAST_SELECTOR))
    .filter(toast => !navigationRoot.contains(toast))
  if (toasts.length === 0) return []
  // Fullscreen is modal too, and the toasts move into it.
  const modal = Array.from(document.querySelectorAll(':modal')).at(-1)
  return toasts
    .filter(toast => modal === undefined || modal.contains(toast))
    .flatMap(toast => Array.from(toast.querySelectorAll(FOCUSABLE_SELECTOR)))
}

/**
 * The open layer that the focus moves in, or the page.
 * @returns {Element | Document}
 */
export function getNavigationRoot() {
  let activeLayer = document.activeElement instanceof HTMLElement
    ? document.activeElement.closest(GAMEPAD_LAYER_SELECTOR)
    : null
  // Entries that show within their menu move along with its other ones.
  if (activeLayer?.matches(NESTED_MENU_SELECTOR) && isInlineMenu(activeLayer)) {
    activeLayer = activeLayer.parentElement.closest('[role="menu"]')
  }
  if (activeLayer !== null) return activeLayer.closest(PLAYER_OPTIONS_SHEET_SELECTOR) ?? activeLayer
  const cover = Array.from(document.querySelectorAll('.ftVideoPlayer.fullWindow, .fullWindowCover')).find(isVisible) ?? null
  const visibleLayer = Array.from(document.querySelectorAll(GAMEPAD_LAYER_SELECTOR))
    .findLast(element => element instanceof HTMLElement && isVisible(element) && !isCovered(element, cover))
  if (visibleLayer !== undefined) return visibleLayer.closest(PLAYER_OPTIONS_SHEET_SELECTOR) ?? visibleLayer
  // Fullscreen and full window cover the rest of the watch page with the
  // player, or with its placeholder while it loads, so what lies beneath it
  // keeps its layout but cannot be seen.
  const fullscreen = document.fullscreenElement
  if (fullscreen !== null) return fullscreen.querySelector('.ftVideoPlayer') ?? fullscreen
  return cover ?? document
}

export function hasVisibleGamepadLayer() {
  return Array.from(document.querySelectorAll(
    `${GAMEPAD_LAYER_SELECTOR}, [aria-expanded="true"][aria-haspopup]`
  )).some(element => element instanceof HTMLElement && isVisible(element))
}

/**
 * The best next element in the direction, like Android's FocusFinder: elements
 * in line with the focus come first, then the nearest by their edges.
 * @param {HTMLElement} currentElement
 * @param {HTMLElement[]} candidates
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @returns {HTMLElement | typeof SCROLL_PAGE | null}
 */
function findSpatialCandidate(currentElement, candidates, direction) {
  const source = getNavigationRect(currentElement)
  const horizontal = direction === 'left' || direction === 'right'
  // From the video, its own controls come first, such as the ones in its top
  // bar, and from a toast that opens something, its buttons.
  const entersElement = currentElement.matches(`${VIDEO_SELECTOR}, ${TOAST_SELECTOR} .toast`)
  // Controls that float over the page, such as the mini player's, keep the
  // focus among themselves before it moves to the page behind them.
  const group = currentElement.closest('[data-focus-group]')
  // From bars that stay in place, such as the header, the page that scrolled
  // out of view is no neighbor.
  const pinned = findPinnedAncestor(currentElement)?.element ?? null
  /** @type {Map<Element, Element | null>} */
  const sections = new Map()
  /** @type {Map<Element | null, DOMRect>} */
  const sectionRects = new Map()
  const cachedSectionRect = target => {
    let cached = sectionRects.get(target)
    if (cached === undefined) {
      cached = getSectionRect(target)
      sectionRects.set(target, cached)
    }
    return cached
  }
  const section = getNavigationSection(currentElement, sections)
  const sectionRect = cachedSectionRect(section)
  const inRail = currentElement.closest(NAVIGATION_RAIL_SELECTOR) !== null
  const inToast = currentElement.closest(TOAST_SELECTOR) !== null
  const lineEndDirection = getLineEndDirection(currentElement)
  const lineStartDirection = lineEndDirection === 'right' ? 'left' : 'right'
  let best = null
  let bestInGroup = null
  let bestInSection = null
  /** The text field that the focused button lies over, see below. @type {{ element: HTMLElement, rect: DOMRect } | null} */
  let enclosingField = null
  // What a toast covers doesn't show, so the toast takes the focus instead.
  const toasts = getCoveringToasts(candidates)

  for (const candidate of candidates) {
    // The player moves from its seek bar to the video itself, see GAMEPAD_ACTION_EVENT.
    if (candidate === currentElement || candidate.contains(currentElement) ||
      (currentElement.contains(candidate) && !entersElement)) {
      continue
    }

    const rect = getArrowKeyGroupRect(candidate) ?? getNavigationRect(candidate)
    if (pinned !== null && !pinned.contains(candidate) && !isOnScreen(rect)) {
      continue
    }
    let element = candidate
    const coveringToast = toasts.length === 0 ? null : getCoveringToast(candidate, rect, toasts)
    if (coveringToast !== null) {
      if (inToast) continue
      element = getNearestElement(coveringToast.controls, getRectCenter(rect))
    }
    // The rail is entered toward the start of the line and left toward its end.
    if (inRail !== (candidate.closest(NAVIGATION_RAIL_SELECTOR) !== null) &&
      direction !== (inRail ? lineEndDirection : lineStartDirection)) {
      continue
    }
    // Buttons that a text field draws over its end, such as search's filters,
    // lie within it, so they and the field count by their centers.
    const enclosesFocus = isTextField(candidate) && containsRect(rect, source)
    const inside = enclosesFocus || currentElement.contains(candidate) ||
      (isTextField(currentElement) && containsRect(source, rect))
    if (!isCandidate(source, rect, direction, inside)) {
      continue
    }
    if (enclosesFocus) {
      enclosingField ??= { element: candidate, rect }
      continue
    }
    const candidateSection = getNavigationSection(candidate, sections)
    const sameSection = candidateSection === section
    // Left and right stay in the row, instead of jumping to the next setting
    // or the other column further up or down. They can still move on to
    // another section beside this one, such as from the side navigation to
    // the page, but not to the header above it, from either.
    if (horizontal && !inBeam(source, rect, direction) && (sameSection || !inBeam(sectionRect, rect, direction) ||
      !inBeam(cachedSectionRect(candidateSection), source, direction))) {
      continue
    }

    const entry = { element, rect }
    if (best === null || isBetterCandidate(source, rect, best.rect, direction)) {
      best = entry
    }
    if (group?.contains(candidate) && (bestInGroup === null || isBetterCandidate(source, rect, bestInGroup.rect, direction))) {
      bestInGroup = entry
    }
    // Sections, such as the page, a bar over it, or a list that scrolls by
    // itself, keep the focus until they have nothing left in the direction.
    // Content that scrolled under the header would otherwise lose to it.
    // Toasts float over every section, so they compete with its content.
    if ((sameSection || (toasts.length > 0 && !inToast && element.closest(TOAST_SELECTOR) !== null)) &&
      (bestInSection === null || isBetterCandidate(source, rect, bestInSection.rect, direction))) {
      bestInSection = entry
    }
  }

  // From a button over a text field, the field's other buttons come before the field.
  if (enclosingField !== null) {
    const next = bestInGroup ?? bestInSection ?? best
    if (next === null || !containsRect(enclosingField.rect, next.rect)) return enclosingField.element
  }
  if (bestInGroup !== null) return bestInGroup.element
  if (bestInSection !== null) return bestInSection.element
  // Text can follow the last control in the page, so it scrolls on before the focus leaves it.
  if (section === null && best !== null && getNavigationRoot() === document && getPageScrollDistance(direction, source) > 0) {
    return SCROLL_PAGE
  }
  return best?.element ?? null
}

/**
 * The TV layout's first item of a list or row that shows in the page.
 * @param {HTMLElement[]} candidates
 * @returns {HTMLElement | null}
 */
function findOnScreenContent(candidates) {
  if (!isTvLayout()) return null
  return candidates.find(candidate => candidate.closest(PAGE_SELECTOR) !== null &&
    candidate.closest('.ftVideoPlayer') === null &&
    candidate.matches('.ft-list-item a[href], .mediaGrid a') &&
    isOnScreen(getNavigationRect(candidate))) ?? null
}

/**
 * Like findSpatialCandidate() from the edge of the screen, for when the focus
 * scrolled out of view or there is none: what shows comes first.
 * @param {HTMLElement[]} candidates
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @param {Element | null} scroller The list that scrolled the focus away, or null for the page
 * @returns {HTMLElement | null}
 */
function findOnScreenCandidate(candidates, direction, scroller) {
  const inScroller = scroller === null
    ? candidates.filter(candidate => candidate.closest(PAGE_SELECTOR) !== null)
    : candidates.filter(candidate => scroller.contains(candidate))
  const pool = inScroller.length > 0 ? inScroller : candidates
  const area = getVisibleArea(scroller)
  let onScreen = pool.filter(candidate => rectsOverlap(getNavigationRect(candidate), area))
  // The whole list can scroll out of view with the page, which then shows other stops.
  if (onScreen.length === 0 && scroller !== null) {
    const viewport = getVisibleArea(null)
    onScreen = candidates.filter(candidate => rectsOverlap(getNavigationRect(candidate), viewport))
  }
  if (onScreen.length === 0) return pool[0] ?? null
  // Up and left continue from the end of what shows, down and right from its start.
  const fromEnd = direction === 'up' || direction === 'left'
  let best = null
  let bestTop = 0
  for (const candidate of onScreen) {
    const { top } = getNavigationRect(candidate)
    if (best === null || (fromEnd ? top > bestTop : top < bestTop)) {
      best = candidate
      bestTop = top
    }
  }
  return best
}

/** Whether the focused element is visible but scrolled out of view, see isScrolledAway(). */
function isFocusScrolledAway() {
  const focused = document.activeElement
  return focused instanceof HTMLElement && focused !== document.body && isVisible(focused) &&
    isScrolledAway(focused, getScrollContainer(focused))
}

/**
 * Whether the page or a list moved the focus out of view, such as with the right stick.
 * @param {HTMLElement} element
 * @param {Element | null} scroller The element's scroll container, or null for the page
 */
function isScrolledAway(element, scroller) {
  return !rectsOverlap(getNavigationRect(element), getVisibleArea(scroller))
}

/**
 * The nearest ancestor that scrolls by itself, or null for the page.
 * @param {Element} element
 * @returns {Element | null}
 */
function getScrollContainer(element) {
  for (let ancestor = element; ancestor !== null && ancestor !== document.body; ancestor = ancestor.parentElement) {
    const style = getComputedStyle(ancestor)
    // What stays in place on the screen, such as the full-window player,
    // doesn't scroll with the page around it.
    if (style.position === 'fixed') return null
    if (ancestor !== element && ancestor.scrollHeight > ancestor.clientHeight + 1 && SCROLLING_OVERFLOW.has(style.overflowY)) {
      return ancestor
    }
  }
  return null
}

/**
 * What shows of the scroll container, or of the window for the page. Outer
 * containers that clip it, such as a list that the page's own list scrolled
 * partly away, cut it further. Nothing showing leaves an empty rectangle.
 * @param {Element | null} scroller
 */
function getVisibleArea(scroller) {
  let left = 0
  let top = 0
  let right = window.innerWidth
  let bottom = window.innerHeight
  for (let element = scroller; element !== null && element !== document.body; element = element.parentElement) {
    if (element !== scroller) {
      const { overflowX, overflowY } = getComputedStyle(element)
      if (overflowX === 'visible' && overflowY === 'visible') continue
    }
    const rect = element.getBoundingClientRect()
    left = Math.max(left, rect.left)
    top = Math.max(top, rect.top)
    right = Math.min(right, rect.right)
    bottom = Math.min(bottom, rect.bottom)
  }
  return new DOMRect(left, top, Math.max(right - left, 0), Math.max(bottom - top, 0))
}

/**
 * Whether the rectangles share an area. Empty ones share none.
 * @param {DOMRect} first
 * @param {DOMRect} second
 */
function rectsOverlap(first, second) {
  return first.width > 0 && first.height > 0 && second.width > 0 && second.height > 0 &&
    rangesOverlap(first.left, first.right, second.left, second.right) &&
    rangesOverlap(first.top, first.bottom, second.top, second.bottom)
}

/**
 * How far the page scrolls on when a press finds nothing to focus in it.
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @param {DOMRect | null} focus Stays in view when given
 */
function getPageScrollDistance(direction, focus) {
  const scroller = document.scrollingElement
  if (scroller === null || (direction !== 'up' && direction !== 'down')) return 0
  const available = direction === 'up'
    ? scroller.scrollTop
    : scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop
  let distance = Math.min(available, window.innerHeight / 2)
  if (focus !== null) {
    // Up to a quarter of the window from its other edge, clear of the bars there.
    distance = Math.min(distance, direction === 'up'
      ? window.innerHeight * 3 / 4 - focus.bottom
      : focus.top - window.innerHeight / 4)
  }
  return distance >= 1 ? distance : 0
}

/**
 * Whether the destination lies in the direction from the source. A control in
 * the video, or over a text field, counts by its center.
 * @param {DOMRect} source
 * @param {DOMRect} destination
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @param {boolean} inside
 */
function isCandidate(source, destination, direction, inside) {
  if (inside) {
    const sourceCenter = getRectCenter(source)
    const destinationCenter = getRectCenter(destination)
    switch (direction) {
      case 'left': return destinationCenter.x < sourceCenter.x - 1
      case 'right': return destinationCenter.x > sourceCenter.x + 1
      case 'up': return destinationCenter.y < sourceCenter.y - 1
      case 'down': return destinationCenter.y > sourceCenter.y + 1
    }
  }

  switch (direction) {
    case 'left':
      return (source.right > destination.right || source.left >= destination.right) && source.left > destination.left
    case 'right':
      return (source.left < destination.left || source.right <= destination.left) && source.right < destination.right
    case 'up':
      return (source.bottom > destination.bottom || source.top >= destination.bottom) && source.top > destination.top
    case 'down':
      return (source.top < destination.top || source.bottom <= destination.top) && source.bottom < destination.bottom
  }
}

/**
 * The toasts whose controls are among the candidates.
 * @param {HTMLElement[]} candidates
 * @returns {{ rect: DOMRect, controls: HTMLElement[] }[]}
 */
function getCoveringToasts(candidates) {
  const toasts = document.querySelectorAll(TOAST_SELECTOR)
  if (toasts.length === 0) return []
  return Array.from(toasts, toast => ({
    // The row spans the toaster, which is wider than the toast in it.
    rect: (toast.querySelector('.toast') ?? toast).getBoundingClientRect(),
    controls: candidates.filter(candidate => toast.contains(candidate)),
  })).filter(toast => toast.controls.length > 0)
}

/**
 * The toast over the middle of the element, which hides it.
 * @param {HTMLElement} element
 * @param {DOMRect} rect The element's
 * @param {{ rect: DOMRect, controls: HTMLElement[] }[]} toasts
 */
function getCoveringToast(element, rect, toasts) {
  const { x, y } = getRectCenter(rect)
  const toast = toasts.find(({ rect: toastRect }) =>
    x >= toastRect.left && x <= toastRect.right && y >= toastRect.top && y <= toastRect.bottom)
  return toast === undefined || toast.controls.includes(element) ? null : toast
}

/**
 * @param {HTMLElement[]} elements
 * @param {{ x: number, y: number }} point
 */
function getNearestElement(elements, point) {
  let nearest = elements[0]
  let nearestDistance = Infinity
  for (const element of elements) {
    const center = getRectCenter(element.getBoundingClientRect())
    const distance = (center.x - point.x) ** 2 + (center.y - point.y) ** 2
    if (distance < nearestDistance) {
      nearest = element
      nearestDistance = distance
    }
  }
  return nearest
}

/**
 * @param {DOMRect} outer
 * @param {DOMRect} inner
 */
function containsRect(outer, inner) {
  return inner.left >= outer.left && inner.right <= outer.right &&
    inner.top >= outer.top && inner.bottom <= outer.bottom
}

/**
 * @param {DOMRect} source
 * @param {DOMRect} first
 * @param {DOMRect} second
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @returns {boolean} whether the first rectangle is the better destination
 */
function isBetterCandidate(source, first, second, direction) {
  if (beamBeats(source, first, second, direction)) return true
  if (beamBeats(source, second, first, direction)) return false
  return getWeightedDistance(source, first, direction) < getWeightedDistance(source, second, direction)
}

/**
 * An element in line with the source beats one that isn't, unless that one
 * lies entirely before it up or down and it is more than half a window away.
 * Android also lets the nearer one win within that half, which would move
 * diagonally into another column instead of to the control right above.
 * @param {DOMRect} source
 * @param {DOMRect} first
 * @param {DOMRect} second
 * @param {'up' | 'down' | 'left' | 'right'} direction
 */
function beamBeats(source, first, second, direction) {
  if (!inBeam(source, first, direction) || inBeam(source, second, direction)) return false
  if (!liesBeyond(source, second, direction)) return true
  if (direction === 'left' || direction === 'right') return true
  return getMajorAxisDistance(source, first, direction) <
    Math.max(getMajorAxisDistanceToFarEdge(source, second, direction), window.innerHeight / 2)
}

/**
 * @param {DOMRect} source
 * @param {DOMRect} destination
 * @param {'up' | 'down' | 'left' | 'right'} direction
 */
function inBeam(source, destination, direction) {
  return direction === 'left' || direction === 'right'
    ? rangesOverlap(source.top, source.bottom, destination.top, destination.bottom)
    : rangesOverlap(source.left, source.right, destination.left, destination.right)
}

/**
 * Whether the destination lies entirely beyond the source's edge.
 * @param {DOMRect} source
 * @param {DOMRect} destination
 * @param {'up' | 'down' | 'left' | 'right'} direction
 */
function liesBeyond(source, destination, direction) {
  switch (direction) {
    case 'left': return source.left >= destination.right
    case 'right': return source.right <= destination.left
    case 'up': return source.top >= destination.bottom
    case 'down': return source.bottom <= destination.top
  }
}

/**
 * @param {DOMRect} source
 * @param {DOMRect} destination
 * @param {'up' | 'down' | 'left' | 'right'} direction
 */
function getMajorAxisDistance(source, destination, direction) {
  switch (direction) {
    case 'left': return Math.max(0, source.left - destination.right)
    case 'right': return Math.max(0, destination.left - source.right)
    case 'up': return Math.max(0, source.top - destination.bottom)
    case 'down': return Math.max(0, destination.top - source.bottom)
  }
}

/**
 * @param {DOMRect} source
 * @param {DOMRect} destination
 * @param {'up' | 'down' | 'left' | 'right'} direction
 */
function getMajorAxisDistanceToFarEdge(source, destination, direction) {
  switch (direction) {
    case 'left': return Math.max(1, source.left - destination.left)
    case 'right': return Math.max(1, destination.right - source.right)
    case 'up': return Math.max(1, source.top - destination.top)
    case 'down': return Math.max(1, destination.bottom - source.bottom)
  }
}

/**
 * Distance in the direction counts more than the offset across it.
 * @param {DOMRect} source
 * @param {DOMRect} destination
 * @param {'up' | 'down' | 'left' | 'right'} direction
 */
function getWeightedDistance(source, destination, direction) {
  const sourceCenter = getRectCenter(source)
  const destinationCenter = getRectCenter(destination)
  const horizontal = direction === 'left' || direction === 'right'
  const major = getMajorAxisDistance(source, destination, direction)
  const minor = horizontal
    ? Math.abs(sourceCenter.y - destinationCenter.y)
    : Math.abs(sourceCenter.x - destinationCenter.x)
  return 13 * major * major + minor * minor
}

/**
 * What shows of the element. Custom checkboxes and radio buttons hide their
 * input in a corner and show their label instead.
 * @param {HTMLElement} element
 * @returns {HTMLElement}
 */
function getNavigationElement(element) {
  // The TV layout moves between whole items, with their thumbnails.
  if (isTvLayout()) {
    const listItem = element.closest(LIST_ITEM_SELECTOR)
    if (listItem !== null) return listItem
  }
  if (element instanceof HTMLInputElement && (element.type === 'checkbox' || element.type === 'radio')) {
    const { width, height } = element.getBoundingClientRect()
    if (width <= 1 || height <= 1) {
      const label = Array.from(element.labels ?? []).find(isVisible)
      if (label !== undefined) return label
    }
  }
  return element
}

/**
 * Without the scale of the TV layout's focused item, which reaches into the
 * neighboring rows, also while it shrinks back after the focus left it.
 * @param {HTMLElement} element
 */
function getNavigationRect(element) {
  // The sheet's back button spans its header, beneath the header's other
  // buttons, which come before and after its title instead.
  if (element.matches(PLAYER_OPTIONS_SHEET_BACK_SELECTOR)) {
    const range = document.createRange()
    range.selectNodeContents(element)
    return range.getBoundingClientRect()
  }
  const navigationElement = getNavigationElement(element)
  const parent = navigationElement.offsetParent
  if (navigationElement === element || parent === null) return navigationElement.getBoundingClientRect()
  const parentRect = parent.getBoundingClientRect()
  return new DOMRect(
    parentRect.left + parent.clientLeft - parent.scrollLeft + navigationElement.offsetLeft,
    parentRect.top + parent.clientTop - parent.scrollTop + navigationElement.offsetTop,
    navigationElement.offsetWidth,
    navigationElement.offsetHeight
  )
}

/**
 * What shows of the group whose arrow keys lead to the element. Its other items
 * are no stops, so the one that is stands for the whole group.
 * @param {HTMLElement} element
 * @returns {DOMRect | null}
 */
function getArrowKeyGroupRect(element) {
  const group = element.closest(ARROW_KEY_GROUP_SELECTOR)
  if (group === null) return null
  const rect = group.getBoundingClientRect()
  const area = getVisibleArea(getScrollContainer(group))
  if (!rectsOverlap(rect, area)) return null
  const left = Math.max(rect.left, area.left)
  const top = Math.max(rect.top, area.top)
  return new DOMRect(left, top, Math.min(rect.right, area.right) - left, Math.min(rect.bottom, area.bottom) - top)
}

/**
 * The nearest element from the given one up that stays in place while the
 * page scrolls, or that scrolls by itself, or null for the page.
 * @param {Element} element
 * @param {Map<Element, Element | null>} cache For checking many elements at once
 * @returns {Element | null}
 */
function getNavigationSection(element, cache) {
  /** @type {Element[]} */
  const visited = []
  let section = null
  for (let ancestor = element; ancestor !== null && ancestor !== document.body; ancestor = ancestor.parentElement) {
    const cached = cache.get(ancestor)
    if (cached !== undefined) {
      section = cached
      break
    }
    visited.push(ancestor)
    const style = getComputedStyle(ancestor)
    if ((isPinned(style) && !ancestor.matches(PLAYER_OPTIONS_SHEET_HEADER_ACTION_SELECTOR)) ||
      (ancestor.scrollHeight > ancestor.clientHeight + 1 && SCROLLING_OVERFLOW.has(style.overflowY)) ||
      (ancestor.scrollWidth > ancestor.clientWidth + 1 && SCROLLING_OVERFLOW.has(style.overflowX))) {
      section = ancestor
      break
    }
  }
  // Elements below a section share it.
  for (const ancestor of visited) cache.set(ancestor, section)
  return section
}

/**
 * @param {Element | null} section See getNavigationSection(), null for the page
 * @returns {DOMRect}
 */
function getSectionRect(section) {
  return section?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight)
}

function isTvLayout() {
  return document.documentElement.classList.contains('appTvLayout')
}

/**
 * The direction that lines of the element's text run toward.
 * @param {Element} element
 * @returns {'left' | 'right'}
 */
function getLineEndDirection(element) {
  // Like :dir(rtl), which WebViews before Chrome 120 reject, this follows the
  // dir attribute, not a direction that CSS forces, such as the player's
  // controls' left to right.
  return element.closest('[dir]')?.getAttribute('dir') === 'rtl' ? 'left' : 'right'
}

/** @param {CSSStyleDeclaration} style */
function isPinned(style) {
  return style.position === 'fixed' || style.position === 'sticky'
}

/** @param {DOMRect} rect */
function isOnScreen(rect) {
  return rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth
}

/** @param {DOMRect} rect */
function getRectCenter(rect) {
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  }
}

function rangesOverlap(firstStart, firstEnd, secondStart, secondEnd) {
  return firstStart < secondEnd && secondStart < firstEnd
}

/**
 * @param {HTMLInputElement} input
 * @param {'up' | 'down' | 'left' | 'right'} direction
 */
function adjustRangeInput(input, direction) {
  const minimum = Number(input.min || 0)
  const maximum = Number(input.max || 100)
  const configuredStep = Number(input.step)
  const step = Number.isFinite(configuredStep) && configuredStep > 0
    ? configuredStep
    : (maximum - minimum) / 100
  const increase = direction === 'right' || direction === 'up'
  const currentValue = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : minimum
  const nextValue = Math.min(maximum, Math.max(minimum, currentValue + (increase ? step : -step)))

  input.valueAsNumber = nextValue
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

/** @param {HTMLElement} element */
function isVisible(element) {
  // Content of a background tab keeps its layout without rendering it, so
  // checking that first also keeps from laying out the hidden tab.
  // Chromium before 121 only knows the older name of the visibility option.
  if (!isRendered(element, { visibilityProperty: true, checkVisibilityCSS: true })) return false
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}
