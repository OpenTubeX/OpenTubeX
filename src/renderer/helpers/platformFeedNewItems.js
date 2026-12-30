// @ts-check

/** Older items are announced late, as a clip that only now became one of the channel's top clips. */
const MAXIMUM_AGE_MS = 7 * 86_400_000

/** A refresh announces at most this many videos and as many clips of a channel. */
const LIMIT_PER_CHANNEL = 3

/**
 * The videos or clips of a freshly loaded channel to announce: those that
 * appeared since its previous load. A channel that never loaded them has
 * nothing to compare to, so it announces nothing. Scheduled videos are only
 * announced by the first load after their release.
 * @template {{ id: string, published?: number | null, isUpcoming?: boolean }} T
 * @param {T[]} items the loaded videos or clips of the channel
 * @param {T[]} previousItems the cached ones of its previous load
 * @param {ReadonlySet<string> | null} knownIds the IDs of the ones it listed
 * before, `null` when it never loaded them
 * @param {object} [options]
 * @param {boolean} [options.newerOnly] announces only those published after
 * the newest previous one, for lists ordered by time, where older ones only
 * return when a newer one is deleted
 * @param {(item: T) => boolean} [options.isMarked] whether the user marked the
 * item seen or unseen, which they can do on another device before it loads here
 * @param {number} [options.now]
 * @returns {T[]} newest first
 */
export function findAnnouncedPlatformItems(items, previousItems, knownIds, { newerOnly = false, isMarked = () => false, now = Date.now() } = {}) {
  if (knownIds === null) return []
  const released = previousItems.filter(item => !item.isUpcoming)
  const previousIds = new Set(released.map(item => item.id))
  const newestBefore = newerOnly ? Math.max(-Infinity, ...released.map(item => item.published ?? -Infinity)) : -Infinity
  return items
    .filter(item => !item.isUpcoming && !previousIds.has(item.id) && !knownIds.has(item.id) && !isMarked(item) &&
      item.published != null && item.published > newestBefore && now - item.published <= MAXIMUM_AGE_MS)
    .sort((a, b) => (b.published ?? 0) - (a.published ?? 0))
    .slice(0, LIMIT_PER_CHANNEL)
}
