// @ts-check

// Covers the videos playing in several tabs. An entry is a few kilobytes.
const CACHE_SIZE = 16

/** @type {Map<string, { videoDetails: any, microformat: any }>} */
const playerMetadata = new Map()

/**
 * YouTube answers a playback reload, a /player request with the reload context
 * from SABR, with new streams, but can leave out the video's details and
 * microformat, such as its description and category. This fills them in from
 * the response that the reloaded playback started with, and remembers each
 * complete response for later reloads.
 * @param {string} videoId
 * @param {any} data a raw /player response
 * @param {boolean} reload whether it answers a playback reload
 * @returns {any} the response, with the details of the playback it reloads
 */
export function withPlaybackMetadata(videoId, data, reload) {
  const remembered = reload ? playerMetadata.get(videoId) : undefined
  const response = remembered
    ? {
        ...data,
        videoDetails: { ...remembered.videoDetails, ...data?.videoDetails },
        microformat: data?.microformat ?? remembered.microformat
      }
    : data

  const { videoDetails, microformat } = response ?? {}
  if (response?.playabilityStatus?.status === 'OK' && videoDetails?.videoId === videoId &&
    typeof videoDetails.shortDescription === 'string') {
    playerMetadata.delete(videoId)
    playerMetadata.set(videoId, { videoDetails, microformat })
    for (const oldest of playerMetadata.keys()) {
      if (playerMetadata.size <= CACHE_SIZE) break
      playerMetadata.delete(oldest)
    }
  }
  return response
}
