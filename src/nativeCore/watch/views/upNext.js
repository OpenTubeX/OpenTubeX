// @ts-check
import i18n from '../../../renderer/i18n/index'
import { loadDeArrowDetails } from '../../../renderer/helpers/sponsorblock.js'
import store from '../../../renderer/store/index'
import { listInfo, getList } from '../../lists.js'
import { toListVideo } from './listVideo.js'

export const PAGE_SIZE = 100

/**
 * @template T
 * @param {T[]} entries
 * @param {{ offset?: number, limit?: number }} input
 */
export function page(entries, { offset = 0, limit = PAGE_SIZE }) {
  return entries.slice(offset, offset + Math.min(limit, PAGE_SIZE))
}

/** Of `list.items`. @param {import('../WatchSession.js').WatchSession} session */
export const upNextListId = session => `${session.id}/upNext`

/** @param {any} vm */
const showsUpNext = vm => !vm.hideRecommendedVideos && !(vm.isFamilyFriendly === false && vm.showFamilyFriendlyOnly)

/**
 * The videos of Up Next. Blocked videos leave the list, or stay blurred when the settings say so.
 * @param {import('../WatchSession.js').WatchSession} session
 * @returns {any[]}
 */
export function listedRecommendations(session) {
  const vm = session.vm.value
  if (!vm || !showsUpNext(vm)) return []
  return vm.displayedRecommendations.filter((/** @type {any} */ video) => vm.isOffline || vm.isListedRecommendation(video))
}

/**
 * Up Next: recommendations, or downloads that can play offline. The app draws
 * them from `list`. `items` has them as plain videos when a `limit` asks for it.
 * @param {import('../WatchSession.js').WatchSession} session
 * @param {{ offset?: number, limit?: number }} input
 */
export function upNextView(session, input) {
  const vm = session.vm.value
  if (!vm) return null
  const { getters } = store
  const shown = showsUpNext(vm)
  const entries = listedRecommendations(session)
  return {
    shown,
    pending: shown && (vm.isLoading || !vm.secondaryContentReady || (vm.watchNextPending && entries.length === 0)),
    title: vm.isOffline ? i18n.global.t('Downloads.Available Offline') : i18n.global.t('Up Next'),
    offline: vm.isOffline,
    filtersHideAll: vm.upNextFiltersHideAll,
    hideSaved: getters.getHideSavedInUpNext,
    hideSubscribed: getters.getHideSubscribedInUpNext,
    list: listInfo(getList(upNextListId(session))),
    count: entries.length,
    offset: input.offset ?? 0,
    items: (input.limit === undefined ? [] : page(entries, input)).map(video => ({ ...toListVideo(video, { tabId: session.tabId }), blurred: !vm.isOffline && vm.isHiddenVideo(video) })),
  }
}

/** What plays next on a television: the queue, the rest of the playlist, then recommendations. @param {import('../WatchSession.js').WatchSession} session */
export function tvUpNextView(session) {
  const vm = session.vm.value
  if (!vm) return null
  const seen = new Set([vm.videoId])
  /** @type {any[]} */
  const videos = []
  const queue = store.getters.getWatchQueue
  const playlist = vm.watchingPlaylist ? vm.upcomingPlaylistVideos : []
  for (const video of [...queue, ...playlist, ...vm.tvUpNextRecommendations]) {
    if (!video.videoId || seen.has(video.videoId)) continue
    seen.add(video.videoId)
    videos.push(video)
    if (videos.length === 20) break
  }
  for (const { videoId } of videos) loadDeArrowDetails(videoId)
  return {
    items: videos.map(video => toListVideo(video, {
      tabId: session.tabId,
      ...(playlist.includes(video) ? { route: playlistRoute(vm, video), playlist: vm.selectedUserPlaylist } : {}),
    })),
  }
}

/** @param {any} vm @param {any} video */
const playlistRoute = (vm, video) => ({
  path: `/watch/${video.videoId}`,
  query: { playlistId: vm.playlistId, playlistType: vm.playlistType, playlistItemId: video.playlistItemId },
})
