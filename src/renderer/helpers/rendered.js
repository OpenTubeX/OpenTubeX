// The first release of each Electron major whose Chromium crashes the renderer
// on a style update that reaches size containers in a `content-visibility`
// subtree. A backport made a debug check fatal there, see
// https://github.com/electron/electron/issues/56405. Give the range an upper
// bound once a release fixes it.
const FIRST_CRASHING_ELECTRON = { 43: [10, 0, Infinity], 44: [13, 2, Infinity], 45: [8, 1, Infinity], 46: [0, 0, 5] }

/**
 * @param {string | undefined} version Electron version, such as 45.8.2 or 46.0.0-beta.5
 * @returns {boolean}
 */
export function crashesOnContentVisibility(version) {
  const match = version?.match(/^(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta)\.(\d+))?/)
  if (!match) return false
  const [major, minor, patch] = match.slice(1, 4).map(Number)
  const first = FIRST_CRASHING_ELECTRON[major]
  if (!first) return major > 46
  // A release follows its prereleases, alphas precede betas.
  const prerelease = match[4] === undefined ? Infinity : match[4] === 'alpha' ? -1 : Number(match[5])
  const current = [minor, patch, prerelease]
  const index = current.findIndex((part, i) => part !== first[i])
  return index === -1 || current[index] > first[index]
}

/**
 * Turns off `content-visibility` with the `noContentVisibility` root class, so
 * hidden pages fall back to display: none as on engines without it.
 */
export const AVOIDS_CONTENT_VISIBILITY = crashesOnContentVisibility(globalThis.ftElectron?.runtimeVersions?.electron)

/**
 * Engines that hide pages that aren't shown with `content-visibility: hidden`,
 * which keeps their style and layout and keeps them from being focused or read
 * by assistive technology. The others hide them with display: none and inert,
 * since toggling an inherited property such as pointer-events would restyle
 * every element of the page. Matches the @supports conditions of the styles
 * that hide them.
 */
export const HIDES_WITH_CONTENT_VISIBILITY = !AVOIDS_CONTENT_VISIBILITY && (globalThis.CSS?.supports?.(
  '(content-visibility: hidden) and selector(:has(*)) and (not (font: -apple-system-body))'
) ?? false)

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
