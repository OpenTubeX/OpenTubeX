// @ts-check
import { nextTick } from 'vue'
import { skipCoveredTabStops } from '../focusTrap'

/** @type {boolean | null} */
let containersHoldFixed = null

/**
 * Whether query containers hold their fixed descendants, as layout containment
 * does. Older engines, such as Android's WebView 124, apply it to them.
 */
function queryContainersHoldFixed() {
  if (containersHoldFixed === null) {
    const container = document.createElement('div')
    container.style.cssText = 'container-type: inline-size; position: absolute; inline-size: 1px; visibility: hidden'
    const child = container.appendChild(document.createElement('div'))
    child.style.cssText = 'position: fixed; inset: 0'
    document.body.append(container)
    containersHoldFixed = child.getBoundingClientRect().width <= 1
    container.remove()
  }
  return containersHoldFixed
}

/**
 * Marks the page as covered by a full window player, or by the placeholder of
 * one that loads. Styles and other components follow the classes. Each cover
 * names its owner, as the next one can take over before the previous one ends.
 * @param {string} owner
 */
export function coverPage(owner) {
  document.body.dataset.playerFullWindowOwner = owner
  document.body.classList.add('playerFullWindow')
  document.documentElement.classList.add('appPlayerFullWindow')
  // Android's rotation fullscreen already escapes the page's container in a popover.
  document.body.classList.toggle('playerFullWindowContained',
    queryContainersHoldFixed() && document.querySelector('.videoLayout[popover]') === null)
}

/**
 * @param {string} owner
 * @returns {boolean} whether the owner still covered the page
 */
export function uncoverPage(owner) {
  if (document.body.dataset.playerFullWindowOwner !== owner) return false
  delete document.body.dataset.playerFullWindowOwner
  document.body.classList.remove('playerFullWindow', 'playerFullWindowContained')
  document.documentElement.classList.remove('appPlayerFullWindow')
  return true
}

/**
 * The outermost z-index from an element up to one of its ancestors, which
 * stacks everything in it.
 * @param {Element} element
 * @param {Element} ancestor
 */
function getStackLevel(element, ancestor) {
  let level = 0
  for (let current = element; current !== ancestor; current = /** @type {Element} */ (current.parentElement)) {
    const zIndex = Number.parseInt(getComputedStyle(current).zIndex)
    if (!Number.isNaN(zIndex)) level = zIndex
  }
  return level
}

/**
 * Whether a full window player or its placeholder hides an element, such as
 * the page or the bars around it, unlike a toast or dialog above it.
 * @param {Element} element
 * @param {Element | null} cover
 */
export function isCovered(element, cover) {
  if (!cover?.isConnected || cover.contains(element)) return false
  const topLayer = element.closest(':modal, [popover]')
  if (topLayer !== null && !topLayer.contains(cover)) return false

  let shared = element
  while (!shared.contains(cover)) shared = /** @type {Element} */ (shared.parentElement)
  const difference = getStackLevel(element, shared) - getStackLevel(cover, shared)
  // On the same level, the later one shows above.
  return difference < 0 || (difference === 0 && Boolean(cover.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_PRECEDING))
}

/** @type {(() => unknown) | null} */
let leaveCover = null

/** Whether a player in fullscreen or full window, or its placeholder, hides the page. */
export function isPageCovered() {
  return leaveCover !== null
}

/** Leaves fullscreen and full window for what they would hide, such as the header's search. */
export async function leaveFullWindow() {
  await leaveCover?.()
}

/**
 * Keeps the focus off what a player or its placeholder hides, where keys and
 * gamepads would press controls that nobody can see. Making the page inert
 * instead would restyle all of it.
 * @param {() => HTMLElement | null} getCover
 * @param {() => unknown} leave
 * @returns {() => void} Stops it once the page shows again
 */
export function keepFocusOffCoveredPage(getCover, leave) {
  const controller = new AbortController()
  const { signal } = controller

  function moveFocus() {
    const focused = document.activeElement
    const cover = getCover()
    if (!(focused instanceof HTMLElement) || focused === document.body || !isCovered(focused, cover)) return
    cover?.focus({ preventScroll: true })
    // The placeholder takes no focus.
    if (document.activeElement === focused) focused.blur()
  }

  // Such as for a dialog that returns the focus to the button that opened it.
  document.addEventListener('focusin', moveFocus, { signal })
  document.addEventListener('keydown', event => {
    const cover = getCover()
    skipCoveredTabStops(event, cover, element => isCovered(element, cover))
  }, { signal })
  // Once the cover is in the page
  nextTick(() => {
    if (!signal.aborted) moveFocus()
  })
  leaveCover = leave

  return () => {
    controller.abort()
    if (leaveCover === leave) leaveCover = null
  }
}

/**
 * Lets the placeholder of a video that starts in full window (`.fullWindowCover`)
 * cover the page until its player does.
 * @param {string | null | undefined} tabId
 */
export function createFullWindowCover(tabId) {
  // Not the player's owner: the previous video's player can end after this starts.
  const owner = `loading:${tabId ?? 'web'}`
  let handleBack = () => {}
  let stopKeepingFocus = () => {}

  /** @param {KeyboardEvent} event */
  function handleKeydown(event) {
    // Dialogs and other layers above the cover close first.
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
      document.documentElement.classList.contains('appModalBackdrop')) return
    event.preventDefault()
    handleBack()
  }

  return {
    /**
     * @param {() => void} onBack Called for Back or Escape, as no player handles them yet
     * @param {() => void} leave Starts the video inline
     */
    show(onBack, leave) {
      handleBack = onBack
      coverPage(owner)
      document.addEventListener('keydown', handleKeydown)
      stopKeepingFocus = keepFocusOffCoveredPage(() => document.querySelector('.fullWindowCover'), leave)
    },
    hide() {
      stopKeepingFocus()
      document.removeEventListener('keydown', handleKeydown)
      uncoverPage(owner)
    },
  }
}
