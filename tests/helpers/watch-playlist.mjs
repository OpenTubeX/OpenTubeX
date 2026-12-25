import * as apiBackends from '../../src/apiBackends.js'
import * as invidiousPlaylists from '../../src/renderer/helpers/api/invidious-playlists.js'
import * as externalMediaHistory from '../../src/renderer/helpers/externalMediaHistory.js'
import * as playlists from '../../src/renderer/helpers/playlists.js'
import * as playlistSession from '../../src/renderer/helpers/playlistSession.js'
import * as youtubeText from '../../src/renderer/helpers/youtube-text.js'
import { mountComponent } from './mount-component.mjs'

const modules = {
  'src/apiBackends.js': apiBackends,
  'src/renderer/helpers/api/invidious-playlists.js': invidiousPlaylists,
  'src/renderer/helpers/externalMediaHistory.js': externalMediaHistory,
  'src/renderer/helpers/playlists.js': playlists,
  'src/renderer/helpers/playlistSession.js': playlistSession,
  'src/renderer/helpers/youtube-text.js': youtubeText,
}

/**
 * Mounts the playlist of the Watch view without rendering it. It loads its
 * videos when the test calls one of its functions for that, or changes the
 * playlist.
 * @param {Record<string, any>} props also listeners, such as `onUpcomingVideosChange`
 * @param {Record<string, any>} [stand]
 * @param {Record<string, any>} [getters]
 */
export function mountWatchPlaylist(props, stand, getters) {
  return mountComponent('src/renderer/components/WatchVideoPlaylist/WatchVideoPlaylist.vue', {
    props: { watchViewLoading: false, ...props },
    stand: {
      onMounted() {},
      store: {
        commit() {},
        getters: { getHistoryCacheById: {}, getPlaylist: () => null, getPlaylistSession: () => null, getCachedPlaylist: () => null, ...getters },
      },
      process: { env: { SUPPORTS_LOCAL_API: true } },
      isVideoHiddenByPreferences: () => false,
      ...stand,
    },
    load: { shallow: true, modules },
  })
}
