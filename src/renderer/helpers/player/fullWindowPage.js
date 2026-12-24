// @ts-check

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
}

/**
 * @param {string} owner
 * @returns {boolean} whether the owner still covered the page
 */
export function uncoverPage(owner) {
  if (document.body.dataset.playerFullWindowOwner !== owner) return false
  delete document.body.dataset.playerFullWindowOwner
  document.body.classList.remove('playerFullWindow')
  document.documentElement.classList.remove('appPlayerFullWindow')
  return true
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
