import { hasMoreInvidiousPlaylistPages, mergeInvidiousPlaylistVideos } from './api/invidious-playlists.js'
import { isEndlessMix } from './playlists.js'

/**
 * Fetch a fresh snapshot without exposing partially loaded pages to callers.
 * `onProgress` receives the number of videos loaded so far and the playlist's
 * reported size, when `getTotal` knows it. `isUnchanged` receives that size and
 * the last update of a playlist with more pages, which it can leave unread.
 * An endless mix is only its first page.
 * @returns {Promise<{ title: string, description: string, videos: object[], videoCount: number | null, pageCount: number } | null>}
 * null when `isUnchanged` returned true
 */
export async function loadLocalPlaylistSnapshot(id, { getPlaylist, getContinuation, parseVideos, getTotal = () => null, getUpdatedAt = () => null, signal, onProgress = () => {}, isUnchanged = () => false }) {
  signal?.throwIfAborted()
  let page = await getPlaylist(id)
  const title = page.info.title
  const description = page.info.description ?? ''
  const total = getTotal(page)
  if (page.has_continuation && isUnchanged({ videoCount: total, updatedAt: getUpdatedAt(page) })) return null
  const videos = []
  let pageCount = 0
  while (page) {
    signal?.throwIfAborted()
    pageCount++
    videos.push(...parseVideos(page.items))
    onProgress(videos.length, total)
    if (!page.has_continuation || isEndlessMix(id)) break
    page = await getContinuation(page)
    if (!page) throw new Error('Missing playlist continuation')
  }
  signal?.throwIfAborted()
  return { title, description, videos, videoCount: total, pageCount }
}

/** Invidious pages can overlap; preserve repeated videos at different positions. */
export async function loadInvidiousPlaylistSnapshot(id, { getPlaylist, signal, onProgress = () => {}, isUnchanged = () => false }) {
  signal?.throwIfAborted()
  let page = await getPlaylist(id)
  const { title, description, videoCount = null } = page
  if (hasMoreInvidiousPlaylistPages(videoCount, 1, page.videos.length, page.pageVideoCount) &&
    isUnchanged({ videoCount, updatedAt: page.updated == null ? null : page.updated * 1000 })) return null
  let videos = page.videos
  let pageNumber = 1
  onProgress(videos.length, page.videoCount ?? null)
  while (hasMoreInvidiousPlaylistPages(page.videoCount, pageNumber, videos.length, page.pageVideoCount)) {
    signal?.throwIfAborted()
    page = await getPlaylist(id, ++pageNumber)
    if (page.pageVideoCount === 0) throw new Error('Missing playlist continuation')
    videos = mergeInvidiousPlaylistVideos(videos, page.videos)
    onProgress(videos.length, page.videoCount ?? null)
  }
  signal?.throwIfAborted()
  return { title, description, videos, videoCount, pageCount: pageNumber }
}
