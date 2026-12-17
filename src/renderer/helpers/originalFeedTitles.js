/** @type {Map<string, { videoId: string, feedTitle: string, title: string, lookedUpAt: number }>} */
const pendingTitles = new Map()
let flushTimer = null

/**
 * The title YouTube gave the card that showed each cached original title.
 * Keyed by the oEmbed cache entry, so an entry that leaves the cache or is
 * looked up again starts without one.
 * @type {WeakMap<object, string>}
 */
const shownFeedTitles = new WeakMap()

/**
 * Remembers which title YouTube gave the card that showed a cached original title.
 * @param {object} info the oEmbed cache entry
 * @param {string} feedTitle
 */
export function noteOriginalTitleShown(info, feedTitle) {
  shownFeedTitles.set(info, feedTitle)
}

/**
 * Whether a cached original title may predate a rename: YouTube gave the
 * video another title since a card showed it, or only the watch page or the
 * player looked it up.
 * @param {object} info the oEmbed cache entry
 * @param {string} feedTitle
 */
export function isOriginalTitleOutdated(info, feedTitle) {
  return shownFeedTitles.get(info) !== feedTitle
}

/**
 * Passes the original title that a card looked up for the title YouTube gave
 * it to the metadata history, which keeps original titles. Subscription feeds
 * may carry translated titles, and while the cards look up the originals, the
 * history waits for them instead of looking them up a second time.
 * @param {string} videoId
 * @param {string} feedTitle the title YouTube gave the card
 * @param {string} title the original title
 * @param {number} lookedUpAt when the card looked it up, as it may predate a rename
 */
export function reportOriginalTitle(videoId, feedTitle, title, lookedUpAt) {
  if (typeof window.ftElectron?.videoMetadataCache?.recordOriginalTitles !== 'function') return

  pendingTitles.set(`${videoId}\n${feedTitle}`, { videoId, feedTitle, title, lookedUpAt })
  // A feed page looks up many titles at once, so they are passed on together.
  flushTimer ??= setTimeout(() => {
    flushTimer = null
    const titles = [...pendingTitles.values()]
    pendingTitles.clear()
    window.ftElectron.videoMetadataCache.recordOriginalTitles(titles).catch(error => {
      console.error('Failed to save original titles to the metadata history', error)
    })
  }, 1000)
}
