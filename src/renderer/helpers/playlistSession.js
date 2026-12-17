// @ts-check
// Entries of a user playlist play on the watch page or, for media from other
// sites, on the media page. Both continue the playlist the same way, so how a
// tab plays it, such as shuffled, and where it continues after the watch
// queue interrupted it outlive either page, see the `utils` store module.

/**
 * The route of a queued item, which a reload at its playback position keeps
 * @param {string} fullPath
 */
export function queuedRoutePath(fullPath) {
  const url = new URL(fullPath, 'https://opentubex.invalid')
  url.searchParams.delete('timestamp')
  url.searchParams.delete('oneTimeTimestamp')
  return `${url.pathname}${url.search}${url.hash}`
}

/**
 * @param {string | null | undefined} playlistType
 * @param {string} playlistId
 */
export function playlistSessionKey(playlistType, playlistId) {
  return `${playlistType ?? 'default'}:${playlistId}`
}

/**
 * The session key of the playlist a route plays, see `playlistSessionKey`
 * @param {{ query?: Record<string, unknown> }} route
 * @returns {string | null}
 */
export function routePlaylistSessionKey(route) {
  const { playlistId, playlistType } = route.query ?? {}
  return typeof playlistId === 'string' && playlistId.length > 0
    ? playlistSessionKey(typeof playlistType === 'string' ? playlistType : null, playlistId)
    : null
}

/**
 * @template T
 * @param {T[]} items
 * @returns {T[]} the items in place, in random order
 */
export function shuffleItems(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const temp = items[i]
    items[i] = items[j]
    items[j] = temp
  }
  return items
}

/**
 * Brings a saved shuffled order up to date with the playlist: entries that
 * left it leave the order, and new ones join it in random order at its end.
 * @param {string[]} order playlist item IDs
 * @param {string[]} ids the playlist's item IDs
 * @returns {string[]} the same array when nothing changed
 */
export function updateShuffledOrder(order, ids) {
  const current = new Set(ids)
  const kept = order.filter(id => current.has(id))
  const known = new Set(kept)
  const added = shuffleItems(ids.filter(id => !known.has(id)))
  return kept.length === order.length && added.length === 0 ? order : kept.concat(added)
}

/**
 * @template {{ playlistItemId?: string }} T
 * @param {T[]} items
 * @param {string[]} order playlist item IDs
 * @returns {T[] | null} the items in that order, or null unless it lists exactly them
 */
export function itemsInOrder(items, order) {
  if (items.length !== order.length) return null
  const byId = new Map(items.map(item => [item.playlistItemId, item]))
  const ordered = []
  for (const id of order) {
    const item = byId.get(id)
    if (item === undefined) return null
    ordered.push(item)
    byId.delete(id)
  }
  return ordered
}
