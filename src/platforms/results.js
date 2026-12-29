// @ts-check

/** @typedef {import('./types.js').MixedSearchResult} MixedSearchResult */

/**
 * @param {MixedSearchResult} result
 * @returns {string} what tells the result apart from the others of its list
 */
export function platformResultKey(result) {
  // The items of YouTube, podcasts and RSS feeds have their own shapes
  if (result.kind === 'youtube') return `youtube:${result.data.type}:${result.data.videoId ?? result.data.playlistId ?? result.data.id ?? result.data.authorId ?? result.data.title}`
  if (result.kind === 'podcast') return `podcast:${result.podcast.feedUrl}`
  if (result.kind === 'item' && !result.item.platform) return `item:${result.item.url}`
  const value = result.kind === 'item'
    ? result.item
    : result.kind === 'channel' ? result.channel : result.kind === 'category' ? result.category : result.playlist
  return `${result.kind}:${value.platform}:${value.id}`
}

/**
 * A list's results with a later page of them, without the results it has
 * already. Pages can repeat items that moved between their requests, such as
 * live streams that gained viewers or clips that gained views.
 * @template {MixedSearchResult} T
 * @param {T[]} results
 * @param {T[]} page
 * @returns {T[]} the same array when the page adds nothing
 */
export function appendPlatformResults(results, page) {
  const shown = new Set(results.map(platformResultKey))
  const added = page.filter((result) => {
    const key = platformResultKey(result)
    if (shown.has(key)) return false
    shown.add(key)
    return true
  })
  return added.length > 0 ? [...results, ...added] : results
}
