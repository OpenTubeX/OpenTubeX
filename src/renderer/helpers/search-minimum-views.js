// @ts-check

/** The choices of the "Minimum Views in Search Results" setting, 0 turns it off. */
export const SEARCH_MINIMUM_VIEWS_VALUES = [0, 100, 1000, 10000, 100000, 1000000]

/**
 * Removes videos with fewer views than the minimum. Videos without a known
 * view count, live streams, upcoming premieres, and other result types stay.
 * @template {{ type?: string, viewCount?: unknown, liveNow?: boolean, isUpcoming?: boolean }} T
 * @param {T[]} results
 * @param {number} minimumViews
 * @returns {T[]}
 */
export function withoutLowViewSearchResults(results, minimumViews) {
  if (!(minimumViews > 0)) return results
  return results.filter(result => result.type !== 'video' || result.liveNow || result.isUpcoming ||
    // Invidious uses negative counts for unknown ones.
    typeof result.viewCount !== 'number' || !(result.viewCount >= 0) || result.viewCount >= minimumViews)
}
