import store from '../store/index'
import { isAndroidBackgroundRenderer } from './androidBackgroundSync'
import { canMarkHistoryEntryAsWatched } from './history'

/**
 * The details that the subscription feeds have of a video, like the ones its
 * card there saves. They need no request, which YouTube can refuse with a bot check.
 * @param {string} videoId
 * @returns {Promise<object | null>} null for live and upcoming videos, whose state changes, and without its length
 */
async function findFeedVideo(videoId) {
  // The hidden Android renderer has no feeds, and Android announces videos before the app adds them there.
  if (isAndroidBackgroundRenderer) return null
  await store.dispatch('ensureFullSubscriptionCacheLoaded').catch(error => console.error(error))
  for (const video of store.getters.getFeedVideos(videoId)) {
    const { title, author, authorId, published, viewCount, lengthSeconds, liveNow, isLive, isUpcoming, isMusic } = video
    if (liveNow || isLive || isUpcoming || !title || !author || !authorId || !(lengthSeconds > 0) || !Number.isFinite(published)) continue
    return {
      type: 'video',
      videoId,
      title,
      author,
      authorId,
      published,
      lengthSeconds,
      description: '',
      ...(viewCount != null ? { viewCount } : {}),
      ...(isMusic === true ? { isMusic } : {}),
      isLive: false,
      isUpcoming: false,
    }
  }
  return null
}

/** @param {object} entry a history entry, which imports title with its ID when they have no title */
const hasOwnTitle = entry => Boolean(entry.title) && entry.title !== entry.videoId

/**
 * A history entry with the details that imports can lack, as playlists and the history would keep the gaps.
 * @param {object} entry
 * @param {object} details
 */
export function fillHistoryEntry(entry, details) {
  const filled = { ...entry }
  for (const field of ['title', 'author', 'authorId', 'published']) {
    if (details[field] && !(field === 'title' ? hasOwnTitle(entry) : entry[field])) filled[field] = details[field]
  }
  return filled
}

/**
 * The video's details for the watch queue, a playlist or the history. The
 * history or the subscription feeds can have them already, otherwise they load
 * like for shared links.
 * @param {string} videoId
 * @param {boolean} forHistory Whether the details replace the history record, which then must have been read. An entry
 *   saved while the video was live or upcoming then loads its current state, keeping its progress.
 * @param {AbortSignal} [signal]
 */
export async function loadVideoDetails(videoId, forHistory, signal = new AbortController().signal) {
  // Startup may not have read the history yet
  try {
    await store.dispatch('ensureHistoryEntries', [videoId])
  } catch (error) {
    // A record built without the stored one would replace its details.
    if (forHistory) throw error
    console.error(error)
  }
  const entry = store.getters.getHistoryCacheById[videoId]
  const isComplete = () => hasOwnTitle(entry) && Boolean(entry.author) && entry.lengthSeconds > 0
  if (entry && (forHistory ? canMarkHistoryEntryAsWatched(entry) : isComplete())) return { ...entry, type: 'video' }
  let video = await findFeedVideo(videoId)
  if (!video) {
    // Loaded on demand, as the backends it uses would otherwise load with the app's startup bundle.
    const { loadVideoMetadata } = await import('./videoMetadata')
    video = await loadVideoMetadata(videoId, signal)
  }
  if (!entry) return video
  // Only the state and what is missing, since these don't have every detail the entry has
  return {
    ...fillHistoryEntry(entry, video),
    type: 'video',
    isLive: video.isLive,
    isUpcoming: video.isUpcoming,
    lengthSeconds: video.lengthSeconds || entry.lengthSeconds
  }
}
