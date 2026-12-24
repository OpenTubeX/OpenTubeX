// @ts-check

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
 * Whether the placeholder of a loading video hides an element, unlike a toast
 * or dialog above it. What it hides can keep or get the focus.
 * @param {Element} element
 */
export function isUnderFullWindowCover(element) {
  const cover = document.querySelector('.fullWindowCover')
  if (cover === null || cover.contains(element)) return false
  const { left, top, width, height } = element.getBoundingClientRect()
  const visible = document.elementFromPoint(left + width / 2, top + height / 2)
  return visible === null || cover.contains(visible)
}

/**
 * Lets the placeholder of a video that starts in full window (`.fullWindowCover`)
 * cover the page until its player does. Back or Escape leaves it, as no player
 * handles them yet.
 * @param {string | null | undefined} tabId
 */
export function createFullWindowCover(tabId) {
  // Not the player's owner: the previous video's player can end after this starts.
  const owner = `loading:${tabId ?? 'web'}`
  let leave = () => {}

  /** @param {KeyboardEvent} event */
  function handleKeydown(event) {
    if ((event.key === 'Enter' || event.key === ' ') && event.target instanceof Element && isUnderFullWindowCover(event.target)) {
      event.preventDefault()
      return
    }
    // Dialogs and other layers above the cover close first.
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
      document.documentElement.classList.contains('appModalBackdrop')) return
    event.preventDefault()
    leave()
  }

  return {
    /** @param {() => void} onLeave */
    show(onLeave) {
      leave = onLeave
      coverPage(owner)
      document.addEventListener('keydown', handleKeydown)
    },
    hide() {
      document.removeEventListener('keydown', handleKeydown)
      uncoverPage(owner)
    },
  }
}
