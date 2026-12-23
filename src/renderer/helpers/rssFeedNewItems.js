// @ts-check

/** Feeds can surface older items, for example when an episode is republished. */
const MAXIMUM_AGE_MS = 7 * 86_400_000

/**
 * A load that shares no item with the previous ones announces at most this
 * many, as when a feed listing a few items got more new ones meanwhile.
 */
const UNMATCHED_LOAD_LIMIT = 3

/**
 * The items of a freshly loaded feed to announce: those that appeared since
 * its previous load. The first load of a feed has nothing to compare to, so it
 * announces nothing. A load that shares no item with the previous ones either
 * found only new items, as with a feed that lists only its latest, or the
 * feed changed the IDs of its items. It announces the newest few items
 * published after the previous load's newest, which items with new IDs aren't.
 * @template {{ id: string, isNew?: boolean, published: number | null }} T
 * @param {T[]} items the loaded items, marked new as `reconcileNewItems` marks them
 * @param {{ id: string, published?: number | null }[]} previousItems the cached items of the feed
 * @param {string[] | undefined} seenIds the feed's seen history, undefined before it first loaded
 * @param {(item: T) => boolean} isMarked whether the user marked the item seen or unseen,
 * which they can do on another device before it loads here
 * @param {number} [now]
 * @returns {T[]}
 */
export function findAnnouncedRssFeedItems(items, previousItems, seenIds, isMarked, now = Date.now()) {
  if (seenIds === undefined && previousItems.length === 0) return []
  const previousIds = new Set(previousItems.map(item => item.id))
  const seenBefore = new Set(seenIds)
  const isKnown = (/** @type {T} */ item) => previousIds.has(item.id) || seenBefore.has(item.id)
  const announced = items.filter(item => item.isNew === true && !isKnown(item) && !isMarked(item) &&
    (item.published == null || now - item.published <= MAXIMUM_AGE_MS))
  // A feed that loaded empty before, such as a live stream feed, announces its
  // first item, also when it had items before that
  if (previousItems.length === 0 || items.some(isKnown)) return announced

  const newestBefore = Math.max(...previousItems.map(item => item.published ?? -Infinity))
  if (!Number.isFinite(newestBefore)) return []
  return announced
    .filter(item => item.published != null && item.published > newestBefore)
    .sort((a, b) => (b.published ?? 0) - (a.published ?? 0))
    .slice(0, UNMATCHED_LOAD_LIMIT)
}

/**
 * The items the windows announced, newest first, so that windows refreshing at
 * the same time announce each item once, and so that seen marks of items that
 * left their feed since still read their news.
 */
export const ANNOUNCED_RSS_FEED_ITEMS_KEY = 'rssFeedAnnouncedItems'
/** The same for the videos and clips of followed platform channels */
export const ANNOUNCED_PLATFORM_ITEMS_KEY = 'platformAnnouncedItems'

/**
 * @typedef {{ key: string, url: string }} AnnouncedRssFeedItem
 * `key` identifies the item's seen mark, `url` its news
 */

/**
 * @param {string} [storageKey] the list's key, of RSS feed items by default
 * @returns {AnnouncedRssFeedItem[]}
 */
export function readAnnouncedRssFeedItems(storageKey = ANNOUNCED_RSS_FEED_ITEMS_KEY) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (Array.isArray(saved)) return saved.filter(entry => typeof entry?.key === 'string' && typeof entry.url === 'string')
  } catch { }
  return []
}
