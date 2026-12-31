// @ts-check

/** The choices of the "Minimum Views" settings, 0 turns them off. */
export const MINIMUM_VIEWS_VALUES = [0, 100, 1000, 10000, 100000, 1000000]

/**
 * Whether a video has fewer views than the minimum. Videos without a known
 * view count, live streams, and upcoming premieres never do.
 * @param {{ viewCount?: unknown, liveNow?: boolean, isUpcoming?: boolean }} video
 * @param {number} minimumViews
 */
export function hasTooFewViews(video, minimumViews) {
  return minimumViews > 0 && !video.liveNow && !video.isUpcoming &&
    // Invidious uses negative counts for unknown ones.
    typeof video.viewCount === 'number' && video.viewCount >= 0 && video.viewCount < minimumViews
}

/**
 * Removes videos with fewer views than the minimum. Other result types stay.
 * @template {{ type?: string, viewCount?: unknown, liveNow?: boolean, isUpcoming?: boolean }} T
 * @param {T[]} results
 * @param {number} minimumViews
 * @returns {T[]}
 */
export function withoutLowViewSearchResults(results, minimumViews) {
  if (!(minimumViews > 0)) return results
  return results.filter(result => result.type !== 'video' || !hasTooFewViews(result, minimumViews))
}
