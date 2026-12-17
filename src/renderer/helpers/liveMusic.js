import { mapConcurrently } from './concurrent-map.js'
import { isMusicVideo } from './player/musicMediaType.js'

const CACHE_SIZE = 500
const LOOKUP_TIMEOUT_MS = 15_000

/** @type {Map<string, Promise<boolean>>} */
const lookups = new Map()

/**
 * YouTube marks music in lists with an icon on the duration, so live streams
 * and upcoming ones, which show a badge there instead, are never marked.
 * @param {any} video
 */
function mayBeUnmarkedMusic(video) {
  return (video?.liveNow === true || video?.isUpcoming === true) && !isMusicVideo(video)
}

/**
 * @param {string} videoId
 * @param {(videoId: string, signal: AbortSignal) => Promise<string>} getCategory
 * @returns {Promise<boolean>}
 */
function isMusicCategory(videoId, getCategory) {
  let lookup = lookups.get(videoId)
  if (!lookup) {
    lookup = getCategory(videoId, AbortSignal.timeout(LOOKUP_TIMEOUT_MS))
      .then(category => category === 'Music')
      .catch((error) => {
        // An unknown video stays visible, and the next feed asks again.
        lookups.delete(videoId)
        console.warn(`Could not load the category of ${videoId}`, error)
        return false
      })
    lookups.set(videoId, lookup)
    if (lookups.size > CACHE_SIZE) lookups.delete(lookups.keys().next().value)
  }
  return lookup
}

/**
 * Finds the live and upcoming streams in the Music category, which YouTube
 * does not mark as music in lists.
 * @param {any[]} videos
 * @param {(videoId: string, signal: AbortSignal) => Promise<string>} getCategory the video's YouTube category, such as "Music"
 * @returns {Promise<Set<string>>} their video IDs
 */
export async function findLiveMusic(videos, getCategory) {
  const music = new Set()
  await mapConcurrently(videos.filter(mayBeUnmarkedMusic), 3, async (video) => {
    if (await isMusicCategory(video.videoId, getCategory)) music.add(video.videoId)
  })
  return music
}
