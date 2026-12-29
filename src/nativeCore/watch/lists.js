// @ts-check
// The lists of videos beside the one that plays, as lists of the core, so that
// their cards look and act like those of every other list.
import { effectScope, watch } from 'vue'
import { formatEntry } from '../format/items.js'
import store from '../../renderer/store/index'
import { createList } from '../lists.js'
import { resolveRoute } from './router.js'
import { playlistListId } from './views/playlist.js'
import { listedRecommendations, upNextListId } from './views/upNext.js'
import { readPart } from './views/video.js'

/** @typedef {import('./WatchSession.js').WatchSession} Session */

/**
 * Adds the lists of a page.
 * @param {Session} session
 * @returns {() => void} removes them
 */
export function createWatchLists(session) {
  const scope = effectScope(true)
  scope.run(() => {
    const upNext = createList(upNextListId(session), {
      items: () => listedRecommendations(session),
      // The page left out what the settings hide.
      filter: false,
      context: () => ({ page: 'other', incognito: session.incognito, canHideVideo: session.vm.value?.isOffline !== true }),
      hasMore: () => session.vm.value?.canLoadMoreRecommendations === true,
      async more() {
        const vm = session.vm.value
        await vm?.loadMoreRecommendations()
        if (vm?.recommendationsError) throw new Error(vm.recommendationsError)
      },
    })
    // Another video keeps the list, but not why the last page of this one failed.
    watch(() => session.vm.value?.videoLoadGeneration, () => upNext.restart(), { flush: 'sync' })
    createList(playlistListId(session), {
      items: () => readPart(session, 'playlist')?.playlistItems ?? [],
      filter: false,
      key: (video, index) => readPart(session, 'playlist')?.playlistItemKey(video) ?? `${index}`,
      context() {
        const list = readPart(session, 'playlist')
        return {
          page: 'other',
          incognito: session.incognito,
          playlist: list
            ? {
                id: list.props.playlistId,
                type: list.isUserPlaylist ? 'user' : '',
                canReorder: list.canMoveVideos,
                canRemove: list.isUserPlaylist,
                rowActions: list.isUserPlaylist && !store.getters.getShowWatchPlaylistMenuButtons,
                move(video, to) {
                  const moves = { up: list.moveVideoUp, down: list.moveVideoDown, top: list.moveVideoToTheTop, bottom: list.moveVideoToTheBottom }
                  moves[to](video.videoId, video.playlistItemId)
                },
                remove: video => list.removeVideo(video.videoId, video.playlistItemId),
              }
            : undefined,
        }
      },
      hasMore: () => readPart(session, 'playlist')?.canLoadMorePlaylistVideos === true,
      format(video, context, extra) {
        const item = formatEntry(video, context, extra)
        const list = readPart(session, 'playlist')
        // Its entries continue the playlist from where they are.
        return item && list ? { ...item, route: resolveRoute(list.playlistItemRoute(video)).fullPath } : item
      },
    })
  })
  return () => scope.stop()
}
