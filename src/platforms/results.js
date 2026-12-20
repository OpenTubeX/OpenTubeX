// @ts-check

/** @typedef {import('./types.js').PlatformResult} PlatformResult */

/**
 * @param {PlatformResult} result
 * @returns {string} what tells the result apart from the others of its list
 */
export function platformResultKey(result) {
  const value = result.kind === 'item'
    ? result.item
    : result.kind === 'channel' ? result.channel : result.kind === 'category' ? result.category : result.playlist
  return `${result.kind}:${value.platform}:${value.id}`
}

/**
 * A list's results with a later page of them, without the results it has
 * already. Pages can repeat items that moved between their requests, such as
 * live streams that gained viewers or clips that gained views.
 * @param {PlatformResult[]} results
 * @param {PlatformResult[]} page
 * @returns {PlatformResult[]} the same array when the page adds nothing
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
