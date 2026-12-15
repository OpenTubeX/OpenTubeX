import store from '../store/index'

/**
 * The playlist that the system share menu's "Save to playlist" entry saves to.
 * Watch Later or another playlist stand in for a deleted one.
 * @returns {string | null} null without playlists besides Favorites
 */
export function getSharePlaylistId() {
  const playlistId = store.getters.getSharePlaylistId
  if (playlistId !== 'favorites' && store.getters.getPlaylist(playlistId)) return playlistId
  if (store.getters.getPlaylist('watchLater')) return 'watchLater'
  return store.getters.getAllPlaylists.find(playlist => playlist._id !== 'favorites')?._id ?? null
}
