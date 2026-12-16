import { getLocalPlaylist, parseLocalPlaylistVideos } from './local'
import { invidiousGetPlaylistInfo } from './invidious'
import { loadInvidiousPlaylistSnapshot, loadLocalPlaylistSnapshot } from '../playlist-snapshot'
import { requestWithFallback } from './fallback'
import { extractNumberFromString } from '../feed-metadata'

export async function getPlaylistSnapshot(id, { backend, fallback, signal, onProgress }) {
  // A fallback restarts from page one on the other API, without mixing snapshots.
  const { result } = await requestWithFallback({
    local: attempt => loadLocalPlaylistSnapshot(id, {
      getPlaylist: playlistId => getLocalPlaylist(playlistId, attempt),
      // A snapshot must fail on an empty/invalid continuation instead of silently
      // accepting the partial result used by the browsing view.
      getContinuation: playlist => playlist.getContinuation(),
      parseVideos: parseLocalPlaylistVideos,
      getTotal: playlist => extractNumberFromString(playlist.info.total_items),
      signal: attempt,
      onProgress,
    }),
    invidious: attempt => loadInvidiousPlaylistSnapshot(id, {
      getPlaylist: (playlistId, page) => invidiousGetPlaylistInfo(playlistId, page, attempt),
      signal: attempt,
      onProgress,
    }),
  }, { backend, fallback, signal })
  return result
}
