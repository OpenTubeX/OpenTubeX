/** @type {Map<string, { videoId: string, feedTitle: string, title: string }>} */
const pendingTitles = new Map()
let flushTimer = null

// Capped like the oEmbed cache, whose entries it describes.
const LOOKED_UP_FEED_TITLE_LIMIT = 500
/** @type {Map<string, string>} the title YouTube gave each card whose original title was shown */
const lookedUpFeedTitles = new Map()

/**
 * Remembers which title YouTube gave the card that showed a video's original title.
 * @param {string} videoId
 * @param {string} feedTitle
 */
export function noteOriginalTitleShown(videoId, feedTitle) {
  lookedUpFeedTitles.delete(videoId)
  lookedUpFeedTitles.set(videoId, feedTitle)
  if (lookedUpFeedTitles.size > LOOKED_UP_FEED_TITLE_LIMIT) {
    lookedUpFeedTitles.delete(lookedUpFeedTitles.keys().next().value)
  }
}

/**
 * Whether YouTube gave the video another title since its original title was
 * looked up, so the creator may have renamed it. An original that only the
 * watch page or the player looked up may predate a rename too.
 * @param {string} videoId
 * @param {string} feedTitle
 */
export function isOriginalTitleOutdated(videoId, feedTitle) {
  return lookedUpFeedTitles.get(videoId) !== feedTitle
}

/**
 * Passes the original title that a card looked up for the title YouTube gave
 * it to the metadata history, which keeps original titles. Subscription feeds
 * may carry translated titles, and while the cards look up the originals, the
 * history waits for them instead of looking them up a second time.
 * @param {string} videoId
 * @param {string} feedTitle the title YouTube gave the card
 * @param {string} title the original title
 */
export function reportOriginalTitle(videoId, feedTitle, title) {
  if (typeof window.ftElectron?.videoMetadataCache?.recordOriginalTitles !== 'function') return

  pendingTitles.set(`${videoId}\n${feedTitle}`, { videoId, feedTitle, title })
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
