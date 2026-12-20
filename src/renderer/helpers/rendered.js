/**
 * Engines that hide pages that aren't shown with `content-visibility: hidden`,
 * which keeps their style and layout. Matches the @supports conditions of the
 * styles that hide them.
 */
export const HIDES_WITH_CONTENT_VISIBILITY = globalThis.CSS?.supports?.(
  '(content-visibility: hidden) and selector(:has(*)) and (not (font: -apple-system-body))'
) ?? false

// The containers that hide whole pages, such as background tabs. Engines
// without HIDES_WITH_CONTENT_VISIBILITY hide them with display: none, except a
// warm swipe neighbor, which they keep rendered. Keep this in sync with
// TabContent, TabWatchContent, Watch and TwitchChat.
const HIDDEN_PAGE = [
  '.backgroundTab',
  '.retainedPage:not(.retainedPagePreview)',
  '.tabContent:not(.hasWatchPreview) > .browsingBehindWatch:not(.browsingSettling)',
  '.watchHidden',
  '.watchViewLoadingHidden',
  '.chatViewConcealed',
].join(', ')

/**
 * Whether an element is in a page that one of the containers above hides.
 * @param {Element} element
 * @returns {boolean}
 */
export function isInHiddenPage(element) {
  return element.closest(HIDDEN_PAGE) !== null ||
    (HIDES_WITH_CONTENT_VISIBILITY && element.closest('.pageSwipeWarm') !== null)
}

/**
 * Whether an element is rendered. Background tabs keep their layout without
 * rendering it, so their elements report real sizes, and measuring them lays
 * out the hidden tab. Engines without checkVisibility() hide background tabs
 * with display: none, which leaves their elements without boxes.
 * @param {Element} element
 * @param {CheckVisibilityOptions} [options] checkVisibility() options
 * @returns {boolean}
 */
export function isRendered(element, options) {
  // checkVisibility() would update the styles of the hidden page. Chromium
  // 156 (Electron 45.8.1 and later) crashes the renderer on that when the page
  // holds a size container whose layout is out of date, see
  // https://github.com/electron/electron/issues/56405.
  if (HIDES_WITH_CONTENT_VISIBILITY && isInHiddenPage(element)) return false
  return typeof element.checkVisibility === 'function'
    // eslint-disable-next-line no-restricted-syntax -- the guard above keeps it out of hidden pages
    ? element.checkVisibility(options)
    : element.getClientRects().length > 0
}
