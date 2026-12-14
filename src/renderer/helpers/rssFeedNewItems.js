// @ts-check

/** Feeds can surface older items, for example when an episode is republished. */
const MAXIMUM_AGE_MS = 7 * 86_400_000

/**
 * The items of a freshly loaded feed to announce: those that appeared since
 * its previous load. The first load of a feed has nothing to compare to, and a
 * load that shares no item with the previous ones, as when a feed changed the
 * IDs of its items, replaced its list rather than publishing a new one, so
 * neither announces its items.
 * @template {{ id: string, isNew?: boolean, published: number | null }} T
 * @param {T[]} items the loaded items, marked new as `reconcileNewItems` marks them
 * @param {{ id: string }[]} previousItems the cached items of the feed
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
  // A feed that loaded empty before, such as a live stream feed, announces its first item
  if (previousIds.size + seenBefore.size > 0 && !items.some(isKnown)) return []
  return items.filter(item => item.isNew === true && !isKnown(item) && !isMarked(item) &&
    (item.published == null || now - item.published <= MAXIMUM_AGE_MS))
}
