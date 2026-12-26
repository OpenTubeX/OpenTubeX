// @ts-check

// Covers the Shorts that a tab preloads around the one it plays. An entry is a few kilobytes.
const CACHE_SIZE = 16

/**
 * The details and microformat of the /player responses that a tab's playbacks
 * started with, by video ID. Each tab keeps its own, so a reload only reuses
 * what its own playback received.
 * @typedef {Map<string, { videoDetails: any, microformat: any }>} PlaybackMetadata
 */

/**
 * YouTube answers a playback reload, a /player request with the reload context
 * from SABR, with new streams, but can leave out the video's details and
 * microformat, such as its description and category. This fills them in from
 * the response that the reloaded playback started with, and remembers each
 * playback's response for later reloads.
 * @param {string} videoId
 * @param {any} data a raw /player response
 * @param {boolean} reload whether it answers a playback reload
 * @param {PlaybackMetadata | undefined} playbackMetadata
 * @returns {{ response: any, filledIn: boolean }} the response, and whether it
 *   took details from the response that the playback started with
 */
export function withPlaybackMetadata(videoId, data, reload, playbackMetadata) {
  if (!playbackMetadata) return { response: data, filledIn: false }

  const remembered = reload ? playbackMetadata.get(videoId) : undefined
  if (remembered && (!data?.microformat ||
    Object.keys(remembered.videoDetails).some(key => data?.videoDetails?.[key] === undefined))) {
    return {
      response: {
        ...data,
        videoDetails: { ...remembered.videoDetails, ...data?.videoDetails },
        microformat: data?.microformat ?? remembered.microformat
      },
      filledIn: true
    }
  }

  // A new playback must not fall back on the details of an earlier one
  if (!reload) playbackMetadata.delete(videoId)
  const { videoDetails, microformat } = data ?? {}
  if (data?.playabilityStatus?.status === 'OK' && videoDetails?.videoId === videoId &&
    typeof videoDetails.shortDescription === 'string') {
    playbackMetadata.delete(videoId)
    playbackMetadata.set(videoId, { videoDetails, microformat })
    for (const oldest of playbackMetadata.keys()) {
      if (playbackMetadata.size <= CACHE_SIZE) break
      playbackMetadata.delete(oldest)
    }
  }
  return { response: data, filledIn: false }
}
