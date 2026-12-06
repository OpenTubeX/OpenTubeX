import { normalizeGroups, normalizeIds } from './groups.js'
import { playlistKey } from './playlists.js'

/** Selects the playlists that are in no group */
export const UNGROUPED_PLAYLIST_GROUP_ID = 'ungrouped'

/**
 * @typedef {object} PlaylistGroup
 * @property {string} id
 * @property {string} name
 * @property {string[]} playlistIds playlist keys, see `playlistGroupKey`. Removed
 *   playlists stay, as other devices may still have them, and saving a
 *   playlist again brings back its groups.
 * @property {import('./groups.js').GroupIcon} [icon]
 */

/**
 * Groups arrive from sync and settings imports, so only well-formed ones are used.
 * @param {unknown} value
 * @returns {PlaylistGroup[]}
 */
export function normalizePlaylistGroups(value) {
  return normalizeGroups(
    value,
    group => ({ playlistIds: normalizeIds(group.playlistIds) }),
    id => id === UNGROUPED_PLAYLIST_GROUP_ID
  )
}

/**
 * The key that names a playlist in groups. Playlists synced from a YouTube
 * account get another ID on each device, so their account and YouTube
 * playlist name them instead.
 * @param {{ _id?: string, playlistId?: string, youTube?: { accountKey: string, playlistId: string } }} playlist
 * @returns {string}
 */
export function playlistGroupKey(playlist) {
  return playlist.youTube
    ? `youtube:${playlist.youTube.accountKey}:${playlist.youTube.playlistId}`
    : playlistKey(playlist)
}

/**
 * @template T
 * @param {T[]} playlists
 * @param {(playlist: T) => string} getKey
 * @param {string | null} groupId a group's ID, `UNGROUPED_PLAYLIST_GROUP_ID`, or `null` for all playlists
 * @param {PlaylistGroup[]} groups
 * @returns {T[]}
 */
export function filterPlaylistsByGroup(playlists, getKey, groupId, groups) {
  if (groupId === null) return playlists

  if (groupId === UNGROUPED_PLAYLIST_GROUP_ID) {
    const groupedIds = new Set(groups.flatMap(group => group.playlistIds))
    return playlists.filter(playlist => !groupedIds.has(getKey(playlist)))
  }

  const group = groups.find(group => group.id === groupId)
  if (group === undefined) return playlists
  const playlistIds = new Set(group.playlistIds)
  return playlists.filter(playlist => playlistIds.has(getKey(playlist)))
}
