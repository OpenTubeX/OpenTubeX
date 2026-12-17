const ORIGINAL_TITLE_TIMEOUT_MS = 5000

/**
 * Feeds can carry YouTube's auto-translated titles; oEmbed returns the original one.
 * @param {typeof fetch} fetchUrl
 * @param {string} videoId
 * @returns {Promise<string | null | undefined>} the title, null when YouTube has
 * none to give for the video, or undefined when the request failed and can be retried
 */
export async function fetchOriginalTitle(fetchUrl, videoId) {
  try {
    const video = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`
    const response = await fetchUrl(`https://www.youtube.com/oembed?url=${encodeURIComponent(video)}`, {
      // Without cookies, YouTube cannot link the lookups to the user.
      credentials: 'omit',
      signal: AbortSignal.timeout(ORIGINAL_TITLE_TIMEOUT_MS)
    })
    if (!response.ok) {
      // An unavailable video, such as one that can't be embedded or no longer
      // exists, answers the same way every time. YouTube also answers 403 while
      // it blocks the network, so that one is tried again later.
      return response.status >= 400 && response.status < 500 && ![403, 408, 429].includes(response.status)
        ? null
        : undefined
    }
    const { title } = await response.json()
    return typeof title === 'string' && title.length > 0 ? title : null
  } catch {
    return undefined
  }
}
