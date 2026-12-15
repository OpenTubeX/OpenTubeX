// Invidious's "Export data as JSON" file holds video IDs only: the watch
// history oldest first, and playlists in their saved order. The imported
// entries use the ID as their title, so the History and Playlists repair
// actions find them and load their metadata.

import { isRecord, isVideoId } from '../../../sharedUtils.js'
import { historyRecord, importResult, spacedTimes } from './records.js'

/** @param {unknown} data */
export function isInvidiousWatchHistoryExport(data) {
  return isRecord(data) && Array.isArray(data.watch_history)
}

/** @param {unknown} data */
export function isInvidiousPlaylistsExport(data) {
  return isInvidiousWatchHistoryExport(data) && Array.isArray(data.playlists)
}

/**
 * @param {{ watch_history: unknown[] }} data
 * @param {number} now
 */
export function convertInvidiousWatchHistory(data, now = Date.now()) {
  const records = new Map()
  let skipped = 0
  const history = data.watch_history
  // Invidious has no watch times; spacing them keeps the newest last entry on top
  const timeWatchedAt = spacedTimes(history.length, now)
  history.forEach((videoId, index) => {
    if (!isVideoId(videoId)) {
      skipped++
      return
    }
    records.delete(videoId)
    records.set(videoId, historyRecord({ videoId, timeWatched: timeWatchedAt(index) }))
  })
  return importResult([...records.values()], skipped)
}

/**
 * @param {{ playlists: unknown[] }} data
 * @param {number} now
 */
export function convertInvidiousPlaylists(data, now = Date.now()) {
  // Invidious only saves titled playlists of valid video IDs, so anything else was edited by hand
  const playlists = []
  let skipped = 0
  for (const playlist of data.playlists) {
    if (!isRecord(playlist) || typeof playlist.title !== 'string' || !playlist.title.trim() || !Array.isArray(playlist.videos)) {
      console.warn('Skipping invalid Invidious playlist', playlist)
      skipped++
      continue
    }
    const videoIds = playlist.videos.filter(isVideoId)
    // Spaced add times keep the saved order when sorting by date added
    const timeAddedAt = spacedTimes(videoIds.length, now)
    playlists.push({
      playlistName: playlist.title,
      // An empty description must not replace the one of a saved playlist with this name
      ...(typeof playlist.description === 'string' && playlist.description.trim() ? { description: playlist.description } : {}),
      videos: videoIds.map((videoId, index) => ({ videoId, title: videoId, lengthSeconds: 0, timeAdded: timeAddedAt(index) })),
    })
  }
  return importResult(playlists, skipped)
}
