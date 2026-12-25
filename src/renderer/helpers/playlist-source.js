// @ts-check
// Which videos of a playlist's source, the YouTube playlist it was copied
// from, are new. The playlist remembers every video it got from there, so
// videos removed here don't come back.

/**
 * @typedef {object} PlaylistSourceRead saved as `sourceRead` on the playlist
 * @property {string} playlistId the source it was read from
 * @property {string[]} videoIds every video the source had so far, also the ones that left it. Videos hidden
 *   by a preference are missing, so that they are new once they show.
 * @property {number | null} videoCount the size the source reported at the last read, which can include
 *   unavailable videos, or null when a later check must read every page
 * @property {number} readAt
 *
 * @typedef {{ sourcePlaylistId?: string, addNewSourceVideos?: boolean, sourceRead?: unknown }} CopiedPlaylist
 */

/**
 * YouTube only names the day of a playlist's last update, in a time zone that
 * can differ from the one here. A read this long after it saw every change.
 */
const UPDATE_SETTLED_MS = 2 * 24 * 60 * 60 * 1000

/**
 * Whether the playlist adds new videos of its source on its own.
 * @param {CopiedPlaylist | null | undefined} playlist
 */
export function addsNewSourceVideos(playlist) {
  return playlist?.addNewSourceVideos === true && !!playlist.sourcePlaylistId
}

/**
 * The last read of the playlist's current source. Imported playlists can hold
 * an invalid one.
 * @param {CopiedPlaylist} playlist
 * @returns {PlaylistSourceRead | null}
 */
export function getPlaylistSourceRead({ sourcePlaylistId, sourceRead }) {
  const read = /** @type {Partial<PlaylistSourceRead> | null | undefined} */ (sourceRead)
  if (!sourcePlaylistId || read?.playlistId !== sourcePlaylistId || !Array.isArray(read.videoIds) || !Number.isFinite(read.readAt)) return null
  return /** @type {PlaylistSourceRead} */ (read)
}

/**
 * Whether the first page of a source already tells that nothing changed since
 * the last read, so the other pages of a long playlist need no requests.
 * @param {PlaylistSourceRead | null} read
 * @param {{ videoCount: number | null, updatedAt: number | null }} page
 */
export function isSourceUnchanged(read, { videoCount, updatedAt }) {
  return read !== null && read.videoCount !== null && read.videoCount === videoCount &&
    updatedAt !== null && read.readAt - updatedAt > UPDATE_SETTLED_MS
}

/**
 * The videos the source got since the last read, or all of them before the first.
 * @template {{ videoId: string }} T
 * @param {PlaylistSourceRead | null} read
 * @param {T[]} videos
 * @returns {T[]}
 */
export function getNewSourceVideos(read, videos) {
  if (read === null) return videos
  const known = new Set(read.videoIds)
  return videos.filter(video => !known.has(video.videoId))
}

/**
 * The read to save after the videos of a source were added. It keeps the
 * videos of the last one, as those that left the source or are hidden now can
 * return, and another check can have read a newer version of the source.
 * @param {PlaylistSourceRead | null} read
 * @param {{ playlistId: string, videos: { videoId: string }[], videoCount: number | null }} source
 * @returns {PlaylistSourceRead}
 */
export function extendSourceRead(read, { playlistId, videos, videoCount }) {
  return {
    playlistId,
    videoIds: [...new Set([...read?.videoIds ?? [], ...videos.map(video => video.videoId)])],
    videoCount: Number.isFinite(videoCount) ? videoCount : null,
    readAt: Date.now(),
  }
}

/**
 * The read to save after an import or restore merged two versions of a
 * playlist. Either can know videos that were removed from it.
 * @param {CopiedPlaylist} current
 * @param {CopiedPlaylist} imported
 * @returns {{ sourceRead?: PlaylistSourceRead }}
 */
export function mergeSourceRead(current, imported) {
  const sourcePlaylistId = imported.sourcePlaylistId ?? current.sourcePlaylistId
  const reads = [current, imported]
    .map(({ sourceRead }) => getPlaylistSourceRead({ sourcePlaylistId, sourceRead }))
    .filter(read => read !== null)
  if (reads.length === 0) return {}
  const latest = reads.reduce((first, second) => second.readAt > first.readAt ? second : first)
  return { sourceRead: { ...latest, videoIds: [...new Set(reads.flatMap(read => read.videoIds))] } }
}
