import { toRaw } from 'vue'

/**
 * How many playlists each video id appears in.
 *
 * Every list item asks "is this video saved anywhere?", so deriving the answer
 * by walking all playlists made a single playlist edit rescan every video the
 * user has ever saved and re-render every visible card. The map is kept up to
 * date by the playlist mutations instead, and `has()` on a reactive map only
 * subscribes to the one video id that was looked up.
 *
 * Counts rather than a plain set, because the same video can be in several
 * playlists and removing it from one must not forget the others.
 *
 * @typedef {Map<string, number>} PlaylistVideoCounts
 */

/**
 * @param {PlaylistVideoCounts} counts
 * @param {{ videoId?: string }[] | null | undefined} videos
 */
export function incrementPlaylistVideoCounts(counts, videos) {
  const rawVideos = toRaw(videos)
  if (!Array.isArray(rawVideos)) {
    return
  }

  for (let i = 0; i < rawVideos.length; i++) {
    const videoId = rawVideos[i].videoId
    if (videoId == null) {
      continue
    }

    counts.set(videoId, (counts.get(videoId) ?? 0) + 1)
  }
}

/**
 * @param {PlaylistVideoCounts} counts
 * @param {{ videoId?: string }[] | null | undefined} videos
 */
export function decrementPlaylistVideoCounts(counts, videos) {
  const rawVideos = toRaw(videos)
  if (!Array.isArray(rawVideos)) {
    return
  }

  for (let i = 0; i < rawVideos.length; i++) {
    const videoId = rawVideos[i].videoId
    const count = counts.get(videoId)

    if (count === undefined) {
      continue
    }

    if (count > 1) {
      counts.set(videoId, count - 1)
    } else {
      counts.delete(videoId)
    }
  }
}

/**
 * Rebuilds the counts in place, so the map identity that consumers already
 * track survives a bulk replacement of the playlists.
 *
 * @param {PlaylistVideoCounts} counts
 * @param {{ videos?: { videoId?: string }[] }[] | null | undefined} playlists
 */
export function resetPlaylistVideoCounts(counts, playlists) {
  counts.clear()

  const rawPlaylists = toRaw(playlists)
  if (!Array.isArray(rawPlaylists)) {
    return
  }

  for (let i = 0; i < rawPlaylists.length; i++) {
    incrementPlaylistVideoCounts(counts, rawPlaylists[i].videos)
  }
}

/**
 * The saved videos that a "Hide saved videos" scope leaves out, or null when
 * it leaves out none. Favorites and Watch Later replace their video lists, so
 * reading a list tracks it without a proxy per video, and its length notices
 * edits in place.
 *
 * @param {object} getters the store getters
 * @param {string} scope `off`, `favoritesAndWatchLater`, or `allPlaylists`
 * @returns {{ has: (videoId: string) => boolean } | null}
 */
export function getSavedVideoIds(getters, scope) {
  if (scope === 'allPlaylists') return getters.getPlaylistVideoCounts
  if (scope !== 'favoritesAndWatchLater') return null
  const ids = new Set()
  for (const playlistId of ['favorites', 'watchLater']) {
    const videos = getters.getPlaylist(playlistId)?.videos
    if (!videos?.length) continue
    for (const video of toRaw(videos)) ids.add(video.videoId)
  }
  return ids
}
