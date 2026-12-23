import { onScopeDispose, ref, watch } from 'vue'

import store from '../store/index'
import i18n from '../i18n/index'
import { getSavedVideoThumbnailUrl, showToast } from '../helpers/utils'
import { isHistoryEntryWatched } from '../helpers/history'
import { flushBeforeDataScopeSwitch, holdDataScope } from '../helpers/dataScopeActions'
import { applyEntryOrder, droppedIndex } from '../../orderedItems'

const UNDO_TIMEOUT_MS = 5000

function showUpdateFailedToast() {
  showToast({
    message: i18n.global.t('User Playlists.SinglePlaylistView.Toast["There was an issue with updating this playlist."]'),
    icon: ['fas', 'circle-exclamation'],
  })
}

function showRemovalFailedToast() {
  showToast({
    message: i18n.global.t('User Playlists.SinglePlaylistView.Toast.There was a problem with removing this video'),
    icon: ['fas', 'circle-exclamation'],
  })
}

/**
 * @param {string} videoId
 * @param {string | null | undefined} playlistItemId the entry, as entries of the same media can have different thumbnails
 * @param {string} [playlistId] whose entry of media from another site keeps its thumbnail
 */
function videoThumbnail(videoId, playlistItemId, playlistId) {
  const { getters } = store
  const video = (playlistId && getters.getPlaylist(playlistId)?.videos.find(entry => playlistItemId != null
    ? entry.playlistItemId === playlistItemId
    : entry.videoId === videoId)) || { videoId }
  return getSavedVideoThumbnailUrl(video, getters.getBackendPreference, getters.getCurrentInvidiousInstanceUrl, getters.getThumbnailPreference)
}

/**
 * Removes the watched videos from a user playlist.
 * @param {{ _id: string, videos: object[] }} playlist
 */
export async function removeWatchedVideos(playlist) {
  const { t } = i18n.global
  const historyCacheById = store.getters.getHistoryCacheById
  const watchedVideos = playlist.videos.filter(video => isHistoryEntryWatched(historyCacheById[video.videoId]))

  if (watchedVideos.length === 0) {
    showToast({
      message: t('User Playlists.SinglePlaylistView.Toast["There were no videos to remove."]'),
      icon: ['fas', 'circle-exclamation'],
    })
    return
  }

  try {
    // Remove the entries instead of saving the rest, so videos another window
    // added in the meantime stay
    await store.dispatch('removeVideos', {
      _id: playlist._id,
      playlistItemIds: watchedVideos.map(video => video.playlistItemId),
      videoIds: watchedVideos.map(video => video.videoId),
    })
    showToast({
      message: t('User Playlists.SinglePlaylistView.Toast.{videoCount} video(s) have been removed', {
        videoCount: watchedVideos.length
      }, watchedVideos.length),
      icon: ['fas', 'trash'],
    })
  } catch (error) {
    showUpdateFailedToast()
    console.error(error)
  }
}

/**
 * Moves and removes the videos of the user playlist a view shows. Moves show
 * their order right away and are saved one after another, so a later move
 * neither builds on nor gets overwritten by an earlier one that is still being
 * saved.
 * @param {object} options
 * @param {() => string} options.playlistId the playlist shown now
 * @param {import('vue').Ref<object[]>} options.items every loaded entry, in the order shown
 * @param {() => object[]} [options.shownItems] the entries the user can see, which moves up and down skip to
 * @param {(items: object[]) => object[]} [options.toSavedOrder] the entries shown, in the order they are saved in
 * @param {() => void} options.reload shows the saved playlist again, after the last
 *   queued order of the playlist shown now is saved or failed to save. Views show
 *   the saved playlist through `withPendingOrder` until then.
 * @param {() => boolean} [options.isLoading] whether the playlist shown now is loading
 * @param {import('vue').Ref<boolean>} [options.isDragging] whether a video is being dragged
 */
export function usePlaylistItemEditing({
  playlistId,
  items,
  shownItems = () => items.value,
  toSavedOrder = entries => entries,
  reload,
  isLoading = () => false,
  isDragging = ref(false),
}) {
  const { t } = i18n.global

  /** @type {Promise<void> | null} the last queued order save */
  let orderSave = null
  /** @type {Map<string, { count: number, playlistItemIds: string[] }>} the queued order saves of each playlist, and the order of the last one */
  const queuedOrderSaves = new Map()

  /**
   * Shows saved entries of a playlist in the order its queued saves will save,
   * so a view that shows the saved playlist while they run doesn't undo a move.
   * Entries other windows added or removed meanwhile stay that way.
   * @template {{ playlistItemId: string }} T
   * @param {string} id
   * @param {T[]} videos the saved entries, in their saved order
   * @returns {T[]}
   */
  function withPendingOrder(id, videos) {
    const queued = queuedOrderSaves.get(id)
    return queued ? applyEntryOrder(videos, queued.playlistItemIds) : videos
  }

  /** Resolves once every queued order is saved, including ones queued meanwhile. */
  async function whenOrderSaved() {
    for (let save = orderSave; save; save = orderSave) await save
  }

  /**
   * Saves an order after the earlier moves and drags, in the playlist shown now.
   * @param {object[]} entries the entries in the order shown
   * @returns {Promise<void>} once it is saved, or failed to save
   */
  function queueOrderSave(entries) {
    const id = playlistId()
    const playlistItemIds = toSavedOrder(entries).map(video => video.playlistItemId)
    queuedOrderSaves.set(id, { count: (queuedOrderSaves.get(id)?.count ?? 0) + 1, playlistItemIds })
    const save = (orderSave ?? Promise.resolve()).then(() => saveOrder(id, playlistItemIds)).finally(() => {
      if (orderSave === save) orderSave = null
    })
    orderSave = save
    // Its request is made once the earlier ones finish, which must still be in
    // the profile the move was made in.
    holdDataScope(save)
    return save
  }

  /**
   * @param {string} id the playlist the move happened in, which may no longer be the one shown
   * @param {string[]} playlistItemIds
   */
  async function saveOrder(id, playlistItemIds) {
    try {
      // Apply the order to the saved entries, so videos another window added
      // or removed in the meantime stay that way.
      const saved = await store.dispatch('reorderPlaylistVideos', { _id: id, playlistItemIds })
      if (!saved) throw new Error('Could not update playlist')
    } catch (error) {
      showUpdateFailedToast()
      console.error(error)
    } finally {
      const queued = queuedOrderSaves.get(id)
      if (--queued.count === 0) {
        queuedOrderSaves.delete(id)
        // Show the saved playlist, which drops an order that failed to save.
        if (playlistId() === id) reload()
      }
    }
  }

  /** @param {object[]} entries */
  function showAndSaveOrder(entries) {
    items.value = entries
    queueOrderSave(entries)
  }

  /**
   * @param {string} videoId
   * @param {string} playlistItemId
   */
  function indexOf(videoId, playlistItemId) {
    return items.value.findIndex(video => video.videoId === videoId && video.playlistItemId === playlistItemId)
  }

  /**
   * @param {string} message
   */
  function showCannotMoveToast(message) {
    showToast({ message, icon: ['fas', 'circle-exclamation'] })
  }

  /**
   * Swaps a video with the one shown next to it. Videos that are not shown keep their places.
   * @param {string} videoId
   * @param {string} playlistItemId
   * @param {-1 | 1} offset
   */
  function swapWithShownNeighbor(videoId, playlistItemId, offset) {
    const shown = shownItems()
    const shownIndex = shown.findIndex(video => video.videoId === videoId && video.playlistItemId === playlistItemId)
    if (shownIndex === -1) return

    const neighbor = shown[shownIndex + offset]
    if (neighbor == null) {
      showCannotMoveToast(offset < 0
        ? t('User Playlists.SinglePlaylistView.Toast["This video cannot be moved up."]')
        : t('User Playlists.SinglePlaylistView.Toast["This video cannot be moved down."]'))
      return
    }

    const entries = items.value.slice()
    const index = entries.findIndex(video => video.playlistItemId === playlistItemId)
    const neighborIndex = entries.findIndex(video => video.playlistItemId === neighbor.playlistItemId)
    if (index === -1 || neighborIndex === -1) return
    const video = entries[index]
    entries[index] = entries[neighborIndex]
    entries[neighborIndex] = video
    showAndSaveOrder(entries)
  }

  /**
   * @param {string} videoId
   * @param {string} playlistItemId
   */
  function moveVideoUp(videoId, playlistItemId) {
    swapWithShownNeighbor(videoId, playlistItemId, -1)
  }

  /**
   * @param {string} videoId
   * @param {string} playlistItemId
   */
  function moveVideoDown(videoId, playlistItemId) {
    swapWithShownNeighbor(videoId, playlistItemId, 1)
  }

  /**
   * @param {number} index
   * @param {number} targetIndex
   */
  function moveEntry(index, targetIndex) {
    const entries = items.value.slice()
    entries.splice(targetIndex, 0, ...entries.splice(index, 1))
    showAndSaveOrder(entries)
  }

  /**
   * @param {string} videoId
   * @param {string} playlistItemId
   */
  function moveVideoToTheTop(videoId, playlistItemId) {
    const index = indexOf(videoId, playlistItemId)
    if (index === -1) return
    if (index === 0) {
      showCannotMoveToast(t('User Playlists.SinglePlaylistView.Toast["This video cannot be moved up."]'))
      return
    }
    moveEntry(index, 0)
  }

  /**
   * @param {string} videoId
   * @param {string} playlistItemId
   */
  function moveVideoToTheBottom(videoId, playlistItemId) {
    const index = indexOf(videoId, playlistItemId)
    if (index === -1) return
    if (index === items.value.length - 1) {
      showCannotMoveToast(t('User Playlists.SinglePlaylistView.Toast["This video cannot be moved down."]'))
      return
    }
    moveEntry(index, items.value.length - 1)
  }

  /**
   * Moves a video to where it was dropped among the videos shown. Entries that
   * are not shown, such as removals that can still be undone, keep their places.
   * @param {string} playlistItemId
   * @param {string[]} order the shown videos' new order, as rendered
   */
  function moveDroppedVideo(playlistItemId, order) {
    const shown = shownItems().slice()
    const ids = shown.map(video => video.playlistItemId)
    const from = ids.indexOf(playlistItemId)
    const index = droppedIndex(ids, playlistItemId, order)
    if (from === -1 || index === -1 || from === index) return
    shown.splice(index, 0, ...shown.splice(from, 1))
    showAndSaveOrder(applyEntryOrder(items.value, shown.map(video => video.playlistItemId)))
  }

  /**
   * Removes a video right away.
   * @param {string} videoId
   * @param {string} playlistItemId
   */
  async function removeVideo(videoId, playlistItemId) {
    try {
      // Read before the entry is gone
      const image = videoThumbnail(videoId, playlistItemId, playlistId())
      const removed = await store.dispatch('removeVideo', { _id: playlistId(), videoId, playlistItemId })
      if (!removed) {
        showRemovalFailedToast()
        return
      }
      showToast({
        message: t('User Playlists.SinglePlaylistView.Toast.Video has been removed'),
        image,
        icon: ['fas', 'trash'],
      })
    } catch (error) {
      showRemovalFailedToast()
      console.error(error)
    }
  }

  /** @type {import('vue').Ref<string[]>} Videos removed with `removeVideoWithUndo` whose removal is not saved yet */
  const toBeDeletedPlaylistItemIds = ref([])
  /** @type {string[]} The video IDs of `toBeDeletedPlaylistItemIds`, in the same order */
  let videosWithPlaylistToUnset = []
  const pendingDeletionRemovalInProgress = ref(false)
  /** @type {AbortController | null} */
  let undoToastAbortController = null
  let removePendingVideosAfterDrag = false
  let removePendingVideosAfterLoad = false
  /** The playlist the pending removals belong to, which may be left before they run */
  let pendingRemovalPlaylistId = null
  let pendingRemovalTimeout = null
  /** @type {Set<string>} Pending removals that are being saved */
  const savingPlaylistItemIds = new Set()

  /**
   * Hides a video and removes it after a few seconds, unless the toast that
   * offers to undo it is clicked first. Views leave out the videos in
   * `toBeDeletedPlaylistItemIds` and call `removePendingVideos` when leaving the playlist.
   * @param {string} videoId
   * @param {string} playlistItemId
   */
  function removeVideoWithUndo(videoId, playlistItemId) {
    try {
      if (indexOf(videoId, playlistItemId) === -1) return

      pendingRemovalPlaylistId = playlistId()
      toBeDeletedPlaylistItemIds.value.push(playlistItemId)
      videosWithPlaylistToUnset.push(videoId)

      // Only show toast when no existing toast shown
      if (undoToastAbortController == null) {
        undoToastAbortController = new AbortController()

        pendingRemovalTimeout = setTimeout(() => {
          pendingRemovalTimeout = null
          removePendingVideos()
        }, UNDO_TIMEOUT_MS)

        showToast({
          message: t('User Playlists.SinglePlaylistView.Toast["Video has been removed. Click here to undo."]'),
          time: UNDO_TIMEOUT_MS,
          action: () => {
            clearTimeout(pendingRemovalTimeout)
            pendingRemovalTimeout = null
            // Removals an earlier toast already saves stay hidden
            const saving = toBeDeletedPlaylistItemIds.value.map(id => savingPlaylistItemIds.has(id))
            toBeDeletedPlaylistItemIds.value = toBeDeletedPlaylistItemIds.value.filter((_, index) => saving[index])
            videosWithPlaylistToUnset = videosWithPlaylistToUnset.filter((_, index) => saving[index])
            undoToastAbortController = null
          },
          abortSignal: undoToastAbortController.signal,
          image: videoThumbnail(videoId, playlistItemId, pendingRemovalPlaylistId),
          icon: ['fas', 'trash'],
        })
      }
    } catch (error) {
      showRemovalFailedToast()
      console.error(error)
    }
  }

  /**
   * Saves the pending removals, or once the playlist shown now has loaded or
   * the drag has ended.
   * @param {boolean} [now] also while it loads or a video is dragged
   */
  async function removePendingVideos(now = false) {
    const removalPlaylistId = pendingRemovalPlaylistId
    if (!now && isLoading() && removalPlaylistId === playlistId()) {
      removePendingVideosAfterLoad = true
      return
    }
    if (!now && isDragging.value) {
      removePendingVideosAfterDrag = true
      return
    }
    removePendingVideosAfterLoad = false

    // Create new non-reactive arrays to avoid Electron erroring about Proxy objects not being clonable
    const playlistItemIds = []
    const videoIds = []
    toBeDeletedPlaylistItemIds.value.forEach((playlistItemId, index) => {
      if (savingPlaylistItemIds.has(playlistItemId)) return
      playlistItemIds.push(playlistItemId)
      videoIds.push(videosWithPlaylistToUnset[index])
    })

    if (playlistItemIds.length === 0) return

    for (const id of playlistItemIds) savingPlaylistItemIds.add(id)
    // Videos removed while this batch saves get their own undo toast
    clearTimeout(pendingRemovalTimeout)
    pendingRemovalTimeout = null
    undoToastAbortController?.abort()
    undoToastAbortController = null
    pendingDeletionRemovalInProgress.value = true

    try {
      await store.dispatch('removeVideos', {
        _id: removalPlaylistId,
        playlistItemIds,
        videoIds,
      })
    } catch (error) {
      showRemovalFailedToast()
      console.error(error)
    } finally {
      for (const id of playlistItemIds) savingPlaylistItemIds.delete(id)
      pendingDeletionRemovalInProgress.value = savingPlaylistItemIds.size > 0
      // Both lists hold one entry per removed item, in the same order
      const saved = new Set(playlistItemIds)
      const pending = toBeDeletedPlaylistItemIds.value.map(id => !saved.has(id))
      toBeDeletedPlaylistItemIds.value = toBeDeletedPlaylistItemIds.value.filter((_, index) => pending[index])
      videosWithPlaylistToUnset = videosWithPlaylistToUnset.filter((_, index) => pending[index])
    }
  }

  // Videos removed during a drag wait until it ends and every order it saves is saved.
  watch(isDragging, async dragging => {
    if (dragging || !removePendingVideosAfterDrag) return
    await whenOrderSaved()
    // A later drag can start meanwhile and handle the removal once it ends.
    if (isDragging.value || !removePendingVideosAfterDrag) return
    removePendingVideosAfterDrag = false
    await removePendingVideos()
  })

  watch(isLoading, loading => {
    if (!loading && removePendingVideosAfterLoad) removePendingVideos()
  })

  // Removals that can still be undone belong to the profile they were made in.
  onScopeDispose(flushBeforeDataScopeSwitch(() => removePendingVideos(true)))

  return {
    withPendingOrder,
    queueOrderSave,
    moveVideoUp,
    moveVideoDown,
    moveVideoToTheTop,
    moveVideoToTheBottom,
    moveDroppedVideo,
    removeVideo,
    toBeDeletedPlaylistItemIds,
    pendingDeletionRemovalInProgress,
    removeVideoWithUndo,
    removePendingVideos,
  }
}
