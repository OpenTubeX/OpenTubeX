import { reactive } from 'vue'

import store from '../store'
import { usesInvidiousApi } from '../../apiBackends'
import { getLocalPlaylist, getLocalPlaylistChannelName, parseLocalPlaylistVideos } from './api/local'
import { parseInRequestLanguage } from './youtube-text'
import { preferredApiSignal } from './api/fallback'
import { invidiousGetPlaylistInfo, youtubeImageUrlToInvidious } from './api/invidious'
import { mapConcurrently } from './concurrent-map'
import { extractNumberFromString } from './feed-metadata'
import { isValidPlaylistBookmark, parseLocalPlaylistLastUpdated, updatePlaylistBookmarkMetadata } from './playlist-bookmarks'
import { showInvidiousFallbackToast } from './utils'

const REFRESH_CONCURRENCY = 3

// Shared by every Playlists tab, so only one refresh runs at a time.
export const playlistBookmarkRefreshState = reactive({ running: false })
let refreshController = null

/** Refreshes that already warned about contacting YouTube directly, by their signal */
const warnedRefreshes = new WeakSet()

function firstVideoThumbnail(videoId) {
  return videoId ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` : null
}

// Reads the same metadata as the playlist page, so opening a playlist after
// a refresh does not change it again.
async function getLocalMetadata(playlistId, signal) {
  const backend = store.getters.getBackendPreference
  // The local API is only the fallback here. One warning covers all playlists of a refresh.
  if (usesInvidiousApi(backend) && !warnedRefreshes.has(signal)) {
    warnedRefreshes.add(signal)
    showInvidiousFallbackToast(backend)
  }
  const playlist = await getLocalPlaylist(playlistId, signal)
  const { info, items } = playlist
  return {
    title: info.title,
    description: info.description ?? '',
    thumbnailUrl: info.thumbnails[0]?.url || firstVideoThumbnail(parseLocalPlaylistVideos(items)[0]?.videoId),
    videoCount: extractNumberFromString(info.total_items),
    uploaderId: info.author?.id || playlistId,
    uploaderName: getLocalPlaylistChannelName(info) || info.title,
    uploaderAvatar: info.author?.best_thumbnail?.url ?? null,
    updatedAt: parseInRequestLanguage(playlist, () => parseLocalPlaylistLastUpdated(info.last_updated)),
  }
}

async function getInvidiousMetadata(playlistId, signal) {
  const result = await invidiousGetPlaylistInfo(playlistId, undefined, signal)
  return {
    title: result.title,
    description: result.description,
    thumbnailUrl: firstVideoThumbnail(result.videos[0]?.videoId),
    videoCount: result.videoCount,
    uploaderId: result.authorId || playlistId,
    uploaderName: result.author || result.title,
    uploaderAvatar: youtubeImageUrlToInvidious(result.authorThumbnails?.at(-1)?.url ?? null),
    updatedAt: result.updated == null ? null : result.updated * 1000,
  }
}

/**
 * The metadata a saved playlist keeps.
 * @param {string} playlistId
 * @param {AbortSignal} signal
 */
export async function getPlaylistMetadata(playlistId, signal) {
  const { getBackendPreference: backend, getBackendFallback } = store.getters
  const useInvidious = !process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backend)
  const fallback = process.env.SUPPORTS_LOCAL_API && getBackendFallback
  const preferredSignal = preferredApiSignal({ backend, fallback }, signal)
  const [primary, secondary] = useInvidious
    ? [() => getInvidiousMetadata(playlistId, preferredSignal), () => getLocalMetadata(playlistId, signal)]
    : [() => getLocalMetadata(playlistId, preferredSignal), () => getInvidiousMetadata(playlistId, signal)]

  try {
    return await primary()
  } catch (error) {
    if (!fallback || signal.aborted) throw error
    console.warn('Loading playlist %s with the fallback backend', playlistId, error)
    return await secondary()
  }
}

/**
 * Reloads the metadata of every saved playlist, including when its channel
 * last updated it, which the "last updated" sort orders by.
 * @returns {Promise<{ failed: number } | null>} null when cancelled or already running
 */
export async function refreshPlaylistBookmarks() {
  if (playlistBookmarkRefreshState.running) return null

  const controller = new AbortController()
  refreshController = controller
  playlistBookmarkRefreshState.running = true
  const { signal } = controller

  try {
    // The bookmarks of the profile it started in, which a switch replaces
    const scope = store.getters.getActiveDataScope
    const bookmarks = store.getters.getPlaylistBookmarks.filter(isValidPlaylistBookmark)
    let failed = 0
    const results = await mapConcurrently(bookmarks, REFRESH_CONCURRENCY, async ({ playlist }) => {
      if (signal.aborted) return null
      try {
        return [playlist.id, await getPlaylistMetadata(playlist.id, signal)]
      } catch (error) {
        if (!signal.aborted) {
          console.error('Could not refresh saved playlist %s', playlist.id, error)
          failed++
        }
        return null
      }
    })

    // A cancelled run saves nothing, so its late responses cannot overwrite
    // the results of a newer refresh. The write checks again, as it can wait
    // for another window's bookmark edit.
    if (signal.aborted || store.getters.getActiveDataScope !== scope) return null

    // Applying the results to the saved list keeps bookmarks that were saved
    // or removed in the meantime.
    const metadataById = new Map(results.filter(result => result !== null))
    if (metadataById.size > 0) {
      const saved = await store.dispatch('updateActivePlaylistBookmarks', savedBookmarks => {
        if (signal.aborted) return savedBookmarks
        return savedBookmarks.map(bookmark => {
          const metadata = isValidPlaylistBookmark(bookmark) ? metadataById.get(bookmark.playlist.id) : undefined
          return metadata ? updatePlaylistBookmarkMetadata(bookmark, metadata) : bookmark
        })
      })
      if (!saved) failed += metadataById.size
    }

    return signal.aborted ? null : { failed }
  } finally {
    if (refreshController === controller) {
      refreshController = null
      playlistBookmarkRefreshState.running = false
    }
  }
}

export function cancelPlaylistBookmarkRefresh() {
  if (refreshController === null) return
  refreshController.abort()
  // Let a new refresh start right away. The cancelled run discards its
  // results once its requests settle.
  refreshController = null
  playlistBookmarkRefreshState.running = false
}
