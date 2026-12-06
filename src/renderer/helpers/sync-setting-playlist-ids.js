import { playlistGroupKey } from './playlist-groups.js'

// Settings that name playlists, by how their value holds the playlist keys
const PLAYLIST_ID_SETTINGS = {
  quickBookmarkTargetPlaylistId: (value, mapId) => typeof value === 'string' ? mapId(value) : value,
  sharePlaylistId: (value, mapId) => typeof value === 'string' ? mapId(value) : value,
  pinnedPlaylistIds: mapIds,
  userPlaylistsPinnedIds: mapIds,
  userPlaylistsCustomOrder: mapIds,
  playlistGroups: (value, mapId) => Array.isArray(value)
    ? value.map(group => Array.isArray(group?.playlistIds) ? { ...group, playlistIds: mapIds(group.playlistIds, mapId) } : group)
    : value,
}

function mapIds(value, mapId) {
  return Array.isArray(value) ? value.map(id => typeof id === 'string' ? mapId(id) : id) : value
}

export function isPlaylistIdSetting(key) {
  return Object.hasOwn(PLAYLIST_ID_SETTINGS, key)
}

/**
 * Translates the playlists that settings name between this device and the
 * server. The server knows a playlist by the ID the playlist sync gave it,
 * which differs from the local one where a legacy server created it, and a
 * playlist synced from a YouTube account by its account and YouTube playlist,
 * as each device imports it with another ID. Unknown keys stay as they are.
 * @param {{ _id: string, youTube?: { accountKey: string, playlistId: string } }[]} playlists
 * @param {Record<string, { remoteId?: string }> | null} playlistSnapshot the
 *   baselines of the playlist sync, by local ID, if playlists sync
 */
export function createSettingPlaylistIdMapping(playlists, playlistSnapshot) {
  const remoteIdByLocalId = new Map()
  const localIdBySyncId = new Map()
  // Playlist groups name YouTube playlists by their key on this device too.
  const localIdByRemoteId = new Map()
  for (const [localId, synced] of Object.entries(playlistSnapshot ?? {})) {
    if (typeof synced?.remoteId !== 'string' || synced.remoteId === localId) continue
    remoteIdByLocalId.set(localId, synced.remoteId)
    localIdBySyncId.set(synced.remoteId, localId)
    localIdByRemoteId.set(synced.remoteId, localId)
  }
  for (const playlist of playlists) {
    if (!playlist.youTube) continue
    const key = playlistGroupKey(playlist)
    remoteIdByLocalId.set(playlist._id, key)
    localIdBySyncId.set(key, playlist._id)
  }

  return {
    /** @param {string} key @param {unknown} value the local value */
    toSync: (key, value) => PLAYLIST_ID_SETTINGS[key](value, id => remoteIdByLocalId.get(id) ?? id),
    /** @param {string} key @param {unknown} value the synced value */
    toLocal: (key, value) => PLAYLIST_ID_SETTINGS[key](
      value,
      key === 'playlistGroups'
        ? id => localIdByRemoteId.get(id) ?? id
        : id => localIdBySyncId.get(id) ?? id
    ),
  }
}
