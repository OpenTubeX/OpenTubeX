// What a link shows about the page it opens, which the page's new tab shows until the page loads
const CHANNEL_LINK_CONTAINERS = '.ft-list-channel, .author-div, .channel, .profileRow'

/**
 * The avatar a link to a page shows, which the page's tab can show until the
 * page loads: the one the link names, or a channel link's own avatar.
 * @param {HTMLAnchorElement} link
 * @returns {string | null}
 */
export function getLinkTabAvatar(link) {
  if (link.dataset.tabAvatar) return link.dataset.tabAvatar
  if (!/^#\/channel\/[^/?#]/.test(link.getAttribute('href') ?? '')) return null
  // Channel links usually contain their avatar, or share a row with it
  const image = link.querySelector('img:not(.retryImagePlaceholder)') ??
    link.closest(CHANNEL_LINK_CONTAINERS)?.querySelector('img:not(.retryImagePlaceholder)')
  const src = image?.getAttribute('src')
  return src && /^(?:https?:)?\/\//.test(src) ? src : null
}

/**
 * The title of the page a link opens, when the link shows it: named by the
 * link, a YouTube link that a description shows by its title or channel name,
 * or a channel mention showing the channel's handle.
 * @param {HTMLAnchorElement} link
 * @returns {string | null}
 */
export function getLinkTabTitle(link) {
  if (link.dataset.tabTitle) return link.dataset.tabTitle
  const text = link.textContent?.trim() ?? ''
  return text && (link.dataset.linkIcon === 'youtube' || text.startsWith('@')) ? text : null
}

/** @type {HTMLAnchorElement | null} the link of the click being dispatched */
let clickedLink = null

/**
 * Remembers the link of each click while the click is dispatched, as
 * RouterLinks navigate from their click handler, without the link's details.
 * @returns {() => void} stops tracking
 */
export function trackClickedLinks() {
  /** @param {MouseEvent} event */
  const track = (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null
    if (!(link instanceof HTMLAnchorElement)) return
    clickedLink = link
    setTimeout(() => {
      if (clickedLink === link) clickedLink = null
    })
  }
  document.addEventListener('click', track, { capture: true })
  return () => {
    document.removeEventListener('click', track, { capture: true })
    clickedLink = null
  }
}

/**
 * The internal link whose click is being dispatched.
 * @returns {HTMLAnchorElement | null}
 */
export function getClickedLink() {
  return clickedLink?.getAttribute('href')?.startsWith('#/') ? clickedLink : null
}
