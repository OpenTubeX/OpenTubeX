import { isRendered } from './rendered'

const GAMEPAD_AXIS_THRESHOLD = 0.55
const GAMEPAD_REPEAT_DELAY = 350
const GAMEPAD_REPEAT_INTERVAL = 110
const GAMEPAD_ACTIVE_RANGE_ATTRIBUTE = 'data-gamepad-active'

const GAMEPAD_BUTTONS = {
  primary: 0,
  back: 1,
  playPause: 9,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
}

const DIRECTION_ACTIONS = new Set(['up', 'down', 'left', 'right'])
const ACTION_ORDER = ['up', 'down', 'left', 'right', 'primary', 'back', 'playPause']
const GAMEPAD_LAYER_SELECTOR = [
  '[role="dialog"]',
  // Sheets open as modal dialogs, which make the page behind them inert.
  'dialog:modal',
  '[role="menu"]',
  '.shaka-overflow-menu:not(.shaka-hidden)',
  '.shaka-settings-menu:not(.shaka-hidden)',
  '.shaka-sub-menu:not(.shaka-hidden)',
  '.shaka-context-menu:not(.shaka-hidden)',
].join(',')
// The page of the tab that is shown
const PAGE_SELECTOR = '.tabContent[aria-hidden="false"]'
// TV remotes seek and play from the video itself, so it is a focus stop for them.
const VIDEO_SELECTOR = '.shaka-video-container'
const NON_TEXT_INPUT_TYPES = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'])
const ARROW_KEY_DIRECTIONS = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
}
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

let remoteNavigationActive = false
/** @type {WeakMap<HTMLElement, { inputMode: string | null, count: number }>} */
const keyboardlessFocusVisits = new WeakMap()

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

  function startPolling() {
    if (animationFrame === null && !stopped) {
      animationFrame = requestAnimationFrame(pollGamepads)
    }
  }

  /** @param {number} timestamp */
  function pollGamepads(timestamp) {
    animationFrame = null
    const gamepads = getConnectedGamepads()

    if (!document.hasFocus()) {
      heldActions.clear()
    } else {
      const pressedActions = getPressedActions(gamepads)

      for (const action of ACTION_ORDER) {
        if (!pressedActions.has(action)) {
          heldActions.delete(action)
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
          runAction(action)
          heldActions.set(action, timestamp + GAMEPAD_REPEAT_INTERVAL)
        }
      }
    }

    if (gamepads.length > 0 || heldActions.size > 0) {
      startPolling()
    }
  }

  /** @param {string} action */
  function runAction(action) {
    if (DIRECTION_ACTIONS.has(action)) {
      onNavigate()
      moveGamepadFocus(action)
    } else if (action === 'primary') {
      onNavigate()
      activateGamepadFocus()
    } else if (action === 'back') {
      if (!deactivateActiveRangeInput()) {
        onBack()
      }
    } else if (action === 'playPause') {
      onPlayPause()
    }
  }

  window.addEventListener('gamepadconnected', startPolling)
  window.addEventListener('gamepaddisconnected', startPolling)
  startPolling()

  return () => {
    stopped = true
    window.removeEventListener('gamepadconnected', startPolling)
    window.removeEventListener('gamepaddisconnected', startPolling)
    if (animationFrame !== null) {
      cancelAnimationFrame(animationFrame)
    }
  }
}

/**
 * Moves focus with the arrow keys and activates controls with Enter, which TV
 * remotes send for their D-pad. Holding Enter opens a control's menu. Pages and
 * components handle these keys first, so grids, menus, text fields and the
 * player keep the keys they use.
 *
 * @param {object} options
 * @param {() => void} options.onNavigate
 * @returns {() => void}
 */
export function initializeRemoteNavigation({ onNavigate }) {
  remoteNavigationActive = true
  /**
   * A press of the D-pad's center on a link or button, which its release
   * activates unless holding it opened a menu.
   * @type {{ element: HTMLElement, held: boolean, menuOpened: boolean } | null}
   */
  let press = null

  /** Holding the D-pad's center opens the menu that a long press opens on touchscreens. */
  function openHeldMenu() {
    if (press === null || press.held) return
    press.held = true
    const { left, top, width, height } = press.element.getBoundingClientRect()
    press.menuOpened = !press.element.dispatchEvent(new PointerEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerType: 'touch',
      clientX: left + width / 2,
      clientY: top + height / 2,
    }))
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
      onNavigate()
      if (moveGamepadFocus(direction, { remote: true })) {
        event.preventDefault()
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

  window.addEventListener('keydown', handleRepeatedEnter, true)
  window.addEventListener('keydown', handleKeydown)
  window.addEventListener('keyup', handleKeyup, true)
  window.addEventListener('opentubex:remote-center-held', openHeldMenu)
  window.addEventListener('blur', cancelPress)
  return () => {
    remoteNavigationActive = false
    press = null
    window.removeEventListener('keydown', handleRepeatedEnter, true)
    window.removeEventListener('keydown', handleKeydown)
    window.removeEventListener('keyup', handleKeyup, true)
    window.removeEventListener('opentubex:remote-center-held', openHeldMenu)
    window.removeEventListener('blur', cancelPress)
  }
}

/**
 * For controls that keep their keys from the page's shortcuts. A TV remote's
 * D-pad still has to move the focus out of them.
 * @param {KeyboardEvent} event
 */
export function stopKeyExceptRemoteNavigation(event) {
  if (!remoteNavigationActive || !Object.hasOwn(ARROW_KEY_DIRECTIONS, event.key)) {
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
  switch (direction) {
    case 'left':
      return selectionEnd > 0
    case 'right':
      return selectionStart < value.length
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

/** @param {Gamepad[]} gamepads */
function getPressedActions(gamepads) {
  const actions = new Set()

  for (const gamepad of gamepads) {
    for (const [action, buttonIndex] of Object.entries(GAMEPAD_BUTTONS)) {
      const button = gamepad.buttons[buttonIndex]
      if (button?.pressed || button?.value > 0.5) {
        actions.add(action)
      }
    }

    const horizontalAxis = gamepad.axes[0] ?? 0
    const verticalAxis = gamepad.axes[1] ?? 0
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
 * @param {boolean} [options.remote] For a TV remote, which plays and seeks from video players
 * and opens the keyboard of text fields with Enter
 * @returns {boolean}
 */
export function moveGamepadFocus(direction, { remote = false } = {}) {
  const activeElement = document.activeElement
  if (
    activeElement instanceof HTMLInputElement &&
    activeElement.type === 'range' &&
    activeElement.hasAttribute(GAMEPAD_ACTIVE_RANGE_ATTRIBUTE)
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

  const focusableElements = getFocusableElements(null, remote)
  if (focusableElements.length === 0) {
    return false
  }

  const focused = activeElement instanceof HTMLElement && activeElement !== document.body && isVisible(activeElement)
    ? activeElement
    : null
  let nextElement
  if (focused === null) {
    // Start in the page rather than in the tab bar or the header above it.
    nextElement = focusableElements.find(element => element.closest(PAGE_SELECTOR) !== null) ?? focusableElements[0]
  } else if (focusableElements.includes(focused)) {
    nextElement = findSpatialCandidate(focused, focusableElements, direction, remote)
  } else if (remote) {
    nextElement = findCandidateFromUnlistedFocus(focused, focusableElements, direction)
  } else {
    // Gamepads move from other elements, such as the video container that Shaka
    // focuses for its shortcuts, to the first control, not into hidden player controls.
    nextElement = focusableElements[0]
  }

  if (nextElement === null) {
    if (!remote) return false
    // Text can follow the last control, so the page scrolls on instead. Taking
    // the key also keeps WebView's own spatial navigation, which TVs turn on
    // and which focuses scroll containers, out of the way.
    if ((direction === 'up' || direction === 'down') && getNavigationRoot() === document) {
      window.scrollBy({ top: (direction === 'down' ? 1 : -1) * window.innerHeight / 2, behavior: 'smooth' })
    }
    return true
  }

  if (remote && isTextField(nextElement)) {
    focusWithoutKeyboard(nextElement)
  } else {
    nextElement.focus({ preventScroll: true, focusVisible: true })
  }
  nextElement.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  return true
}

/**
 * Pages and dialogs move the focus to elements that are no stops themselves,
 * such as a heading or the dialog, from where a TV remote moves on.
 * @param {HTMLElement} focused
 * @param {HTMLElement[]} candidates
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @returns {HTMLElement | null}
 */
function findCandidateFromUnlistedFocus(focused, candidates, direction) {
  // A focused container, such as a dialog, starts with its first control.
  const inside = candidates.find(candidate => focused.contains(candidate))
  if (inside !== undefined) return inside
  // The page behind an open layer starts with the layer's first control.
  if (focused.closest(GAMEPAD_LAYER_SELECTOR) !== candidates[0].closest(GAMEPAD_LAYER_SELECTOR)) return candidates[0]
  // Text moves on from where it is.
  return findSpatialCandidate(focused, candidates, direction, true)
}

/**
 * TVs show their keyboard as soon as a text field gets focus, which would cover
 * the page while a remote only moves past it. Once the focus has been reported
 * without it, the center of the D-pad opens the keyboard as usual.
 * @param {HTMLElement} element
 */
function focusWithoutKeyboard(element) {
  // The focus can come back before the previous visit restored the original mode.
  const visit = keyboardlessFocusVisits.get(element) ?? { inputMode: element.getAttribute('inputmode'), count: 0 }
  visit.count++
  keyboardlessFocusVisits.set(element, visit)
  element.setAttribute('inputmode', 'none')
  element.focus({ preventScroll: true, focusVisible: true })
  // The focus is reported with the frame after it.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (--visit.count > 0) return
    keyboardlessFocusVisits.delete(element)
    if (visit.inputMode === null) {
      element.removeAttribute('inputmode')
    } else {
      element.setAttribute('inputmode', visit.inputMode)
    }
  }))
}

/**
 * Whether the element takes text from the on-screen keyboard.
 * @param {Element} element
 */
function isTextField(element) {
  return element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(element.type)) ||
    (element instanceof HTMLElement && element.isContentEditable)
}

/**
 * @param {object} [options]
 * @param {boolean} [options.remote] For a TV remote, see moveGamepadFocus()
 */
export function activateGamepadFocus({ remote = false } = {}) {
  const activeElement = document.activeElement
  if (
    !(activeElement instanceof HTMLElement) ||
    activeElement === document.body ||
    // Shaka focuses its container to keep its shortcuts working, which leaves nothing to activate
    activeElement.classList.contains('shaka-video-container') ||
    !isVisible(activeElement)
  ) {
    return moveGamepadFocus('down', { remote })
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

  if (activeElement instanceof HTMLInputElement && activeElement.type === 'range') {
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
  if (event.currentTarget instanceof HTMLInputElement) {
    setRangeInputActive(event.currentTarget, false)
  }
}

/**
 * @param {HTMLInputElement} input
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
    !(activeElement instanceof HTMLInputElement) ||
    activeElement.type !== 'range' ||
    !activeElement.hasAttribute(GAMEPAD_ACTIVE_RANGE_ATTRIBUTE)
  ) {
    return false
  }

  setRangeInputActive(activeElement, false)
  return true
}

/**
 * @param {HTMLElement | null} [navigationRootOverride]
 * @param {boolean} [remote] Includes video players, which TV remotes control directly
 */
function getFocusableElements(navigationRootOverride = null, remote = false) {
  const navigationRoot = navigationRootOverride ?? getNavigationRoot()

  return Array.from(navigationRoot.querySelectorAll(FOCUSABLE_SELECTOR)).filter(element => {
    if (!(element instanceof HTMLElement) || !isVisible(element)) {
      return false
    }
    if (element.matches(':disabled, [aria-disabled="true"]')) {
      return false
    }
    if (element.closest('[inert], [aria-hidden="true"]')) {
      return false
    }

    return element.tabIndex >= 0 ||
      element.getAttribute('role') === 'tab' ||
      element.matches('.tabBar .tab[role="button"]') ||
      (remote && element.matches(VIDEO_SELECTOR))
  })
}

/**
 * The open layer that the focus moves in, or the page.
 * @returns {Element | Document}
 */
function getNavigationRoot() {
  const activeLayer = document.activeElement instanceof HTMLElement
    ? document.activeElement.closest(GAMEPAD_LAYER_SELECTOR)
    : null
  if (activeLayer !== null) return activeLayer
  const visibleLayer = Array.from(document.querySelectorAll(GAMEPAD_LAYER_SELECTOR))
    .findLast(element => element instanceof HTMLElement && isVisible(element))
  if (visibleLayer !== undefined) return visibleLayer
  // Fullscreen covers the rest of the watch page with the player, so what lies
  // beneath it keeps its layout but cannot be seen.
  const fullscreen = document.fullscreenElement
  return fullscreen === null ? document : fullscreen.querySelector('.ftVideoPlayer') ?? fullscreen
}

export function hasVisibleGamepadLayer() {
  return Array.from(document.querySelectorAll(
    `${GAMEPAD_LAYER_SELECTOR}, [aria-expanded="true"][aria-haspopup]`
  )).some(element => element instanceof HTMLElement && isVisible(element))
}

/**
 * @param {HTMLElement} currentElement
 * @param {HTMLElement[]} candidates
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @param {boolean} [remote] From a video, its own controls come first, such as its seek bar below its center
 * @returns {HTMLElement | null}
 */
function findSpatialCandidate(currentElement, candidates, direction, remote = false) {
  const currentRect = currentElement.getBoundingClientRect()
  const currentCenter = getRectCenter(currentRect)
  const entersElement = remote && currentElement.matches(VIDEO_SELECTOR)
  // Controls that float over the page, such as the mini player's, keep the
  // focus among themselves before it moves to the page behind them.
  const group = currentElement.closest('[data-focus-group]')
  // From bars that stay in place, such as the header, the page that scrolled
  // out of view is no neighbor.
  const bar = getFixedBar(currentElement)
  let closestElement = null
  let closestScore = Number.POSITIVE_INFINITY
  let closestGroupElement = null
  let closestGroupScore = Number.POSITIVE_INFINITY

  for (const candidate of candidates) {
    if (candidate === currentElement || (currentElement.contains(candidate) && !entersElement)) {
      continue
    }

    const candidateRect = candidate.getBoundingClientRect()
    if (bar !== null && !bar.contains(candidate) && !isOnScreen(candidateRect)) {
      continue
    }
    const candidateCenter = getRectCenter(candidateRect)
    const horizontalDistance = candidateCenter.x - currentCenter.x
    const verticalDistance = candidateCenter.y - currentCenter.y
    const isHorizontal = direction === 'left' || direction === 'right'
    const primaryDistance = isHorizontal ? horizontalDistance : verticalDistance
    const pointsInDirection = direction === 'left' || direction === 'up'
      ? primaryDistance < -1
      : primaryDistance > 1

    if (!pointsInDirection) {
      continue
    }

    const crossDistance = Math.abs(isHorizontal ? verticalDistance : horizontalDistance)
    const aligned = isHorizontal
      ? rangesOverlap(currentRect.top, currentRect.bottom, candidateRect.top, candidateRect.bottom)
      : rangesOverlap(currentRect.left, currentRect.right, candidateRect.left, candidateRect.right)
    const score = Math.abs(primaryDistance) + crossDistance * (aligned ? 0.2 : 2) + (aligned ? 0 : 100)

    if (score < closestScore) {
      closestElement = candidate
      closestScore = score
    }
    if (group?.contains(candidate) && score < closestGroupScore) {
      closestGroupElement = candidate
      closestGroupScore = score
    }
  }

  return closestGroupElement ?? closestElement
}

/**
 * The bar that the element lies in and that stays in place while the page
 * scrolls, such as the header or a dialog.
 * @param {Element} element
 * @returns {Element | null}
 */
function getFixedBar(element) {
  for (let ancestor = element; ancestor !== null && ancestor !== document.body; ancestor = ancestor.parentElement) {
    const { position } = getComputedStyle(ancestor)
    if (position === 'fixed' || position === 'sticky') return ancestor
  }
  return null
}

/** @param {DOMRect} rect */
function isOnScreen(rect) {
  return rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth
}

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
  if (!isRendered(element)) return false
  const rect = element.getBoundingClientRect()
  const style = getComputedStyle(element)
  return rect.width > 0 &&
    rect.height > 0 &&
    style.visibility !== 'hidden' &&
    style.visibility !== 'collapse'
}
