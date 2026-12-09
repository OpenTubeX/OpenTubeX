/**
 * Reads premiere state before YouTube.js coerces a missing isLiveContent value
 * to false.
 * @param {object | null | undefined} videoDetails
 * @returns {boolean | undefined}
 */
export function getLocalPremiereState(videoDetails) {
  if (videoDetails?.isLive !== true) {
    return false
  }

  return typeof videoDetails.isLiveContent === 'boolean'
    ? !videoDetails.isLiveContent
    : undefined
}

/**
 * Whether an RSS feed entry can be an upcoming premiere, which RSS shows with at most one view.
 * Kept here rather than with the RSS parser, so the subscription filters load without it.
 * @param {string | number | null | undefined} viewCount
 */
export function isRssUpcomingPremiereCandidate(viewCount) {
  const count = typeof viewCount === 'string' ? Number.parseInt(viewCount, 10) : viewCount
  return count != null && Number.isFinite(count) && count <= 1
}
