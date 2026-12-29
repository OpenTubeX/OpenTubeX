// @ts-check
// The playlist that plays. Its order, its pages and what plays next come from
// the WebView interface's panel, see watchPage.js.
import { watch } from 'vue'
import { getList, listInfo } from '../../lists.js'
import { readPart } from './video.js'

/** Of `list.items`. @param {import('../WatchSession.js').WatchSession} session */
export const playlistListId = session => `${session.id}/playlist`

/** @param {import('../WatchSession.js').WatchSession} session */
function getPlaylist(session) {
  const part = session.parts.playlist
  if (!part) throw new Error('No playlist is playing')
  return part
}

/** @param {import('../WatchSession.js').WatchSession} session */
export function playlistView(session) {
  const list = readPart(session, 'playlist')
  if (!list) return null
  const count = list.playlistItems.length
  const items = getList(playlistListId(session))
  return {
    id: list.props.playlistId,
    isUserPlaylist: list.isUserPlaylist,
    title: list.playlistTitle,
    channelId: list.channelId || null,
    channelName: list.channelName || null,
    route: list.playlistPageLinkTo && `${list.playlistPageLinkTo.path}?playlistType=${list.playlistPageLinkTo.query.playlistType}`,
    loading: list.isLoading,
    loadingMore: list.isFetchingPlaylistContinuation,
    hasMore: list.canLoadMorePlaylistVideos,
    failed: list.playlistContinuationFailed,
    list: listInfo(items),
    count,
    total: list.playlistVideoCount,
    /** The playing entry in the list, and its place in the whole playlist from 1 on. */
    currentIndex: list.playingVideoIndex,
    currentKey: items?.entries.value[list.playingVideoIndex]?.key ?? null,
    position: list.currentPlaylistPosition,
    unavailableCount: Math.max(0, list.playlistUnavailableVideoCount || 0),
    loop: list.loopEnabled,
    shuffle: list.shuffleEnabled,
    reverse: list.reversePlaylist,
    canReorder: list.canMoveVideos,
    canRemove: list.isUserPlaylist,
    watchedCount: list.userPlaylistWatchedVideoCount,
    removeWatchedPrompt: list.isUserPlaylist && list.userPlaylistWatchedVideoCount > 0 ? list.removeWatchedVideosPromptLabel : null,
    skip: { next: list.canPlayNextVideo, previous: list.canPlayPreviousVideo },
  }
}

/**
 * Loads the pages up to a place of the playlist, such as one picked on the
 * progress bar.
 * @param {import('../WatchSession.js').WatchSession} session
 * @param {{ position: number }} input from 1 on
 * @returns {Promise<{ index: number | null }>} where the video is in the loaded list, null
 *   once another place was picked or the playlist changed
 */
export function loadPlaylistUntil(session, { position }) {
  const list = getPlaylist(session)
  /** Null while a page that can hold the video is still to come. */
  const find = () => {
    // Only the first page tells whether there are more
    if (list.isLoading.value) return null
    // Reversed playlists add later pages at the start
    const index = list.playlistArrayIndex(position - 1)
    const { length } = list.playlistItems.value
    if ((index < 0 || index >= length) && list.canLoadMorePlaylistVideos.value) return null
    // Hidden and unavailable videos can leave the playlist shorter than its total
    return Math.max(0, Math.min(index, length - 1))
  }
  const loaded = find()
  // Without loading towards a place picked before
  list.requestedPlaylistVideoCount.value = loaded === null ? position : 0
  if (loaded !== null) return Promise.resolve({ index: loaded })
  return new Promise(resolve => {
    const stop = watch([() => list.playlistItems.value.length, list.canLoadMorePlaylistVideos, list.isLoading, list.requestedPlaylistVideoCount, () => session.parts.playlist], () => {
      // Another playlist resets the requested count
      const isObsolete = list.requestedPlaylistVideoCount.value !== position || session.parts.playlist !== list
      const index = isObsolete ? null : find()
      if (index === null && !isObsolete) return
      stop()
      resolve({ index })
    }, { flush: 'post' })
  })
}

export const playlistActions = {
  /** @param {import('../WatchSession.js').WatchSession} session */
  toggleLoop: session => getPlaylist(session).toggleLoop(),
  /** @param {import('../WatchSession.js').WatchSession} session */
  toggleShuffle: session => getPlaylist(session).toggleShuffle(),
  /** @param {import('../WatchSession.js').WatchSession} session */
  toggleReverse: session => getPlaylist(session).toggleReversePlaylist(),
  /** The end of the list is near, so the next page loads. @param {import('../WatchSession.js').WatchSession} session */
  more(session) {
    const list = getPlaylist(session)
    // A page that failed is tried again
    list.playlistContinuationFailed.value = false
    list.playlistPanelNearEnd.value = true
  },
  /**
   * An entry was dragged to another place.
   * @param {import('../WatchSession.js').WatchSession} session
   * @param {{ playlistItemId: string, index: number }} input
   */
  drop(session, { playlistItemId, index }) {
    const list = getPlaylist(session)
    const order = list.playlistItems.value.map((/** @type {any} */ item) => item.playlistItemId).filter((/** @type {string} */ id) => id !== playlistItemId)
    order.splice(index, 0, playlistItemId)
    list.moveDroppedVideo(playlistItemId, order)
  },
  /** Once the user confirmed it. @param {import('../WatchSession.js').WatchSession} session */
  removeWatched: session => getPlaylist(session).handleRemoveWatchedVideosPromptAnswer('delete'),
}
