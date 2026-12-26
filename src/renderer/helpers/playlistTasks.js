import { reactive, toRaw } from 'vue'

import store from '../store/index'
import i18n from '../i18n/index'
import { usesInvidiousApi } from '../../apiBackends'
import { DBPlaylistHandlers, getDataScope } from '../../datastores/handlers/index'
import { isExternalMediaHistoryId } from './externalMediaHistory.js'
import { withLock } from './locks'
import { waitForPageGestures } from './pageGestures'
import { getPlaylistSnapshot } from './api/playlist-snapshot'
import { createLocalPlaylistAvailabilityChecker } from './api/local'
import { getInvidiousVideoAvailability } from './api/invidious'
import { findDeadPlaylistItems, isUnavailableInvidiousResponse, isUnavailablePlayerResponse } from './playlist-dead-videos'
import { addsNewSourceVideos, extendSourceRead, getNewSourceVideos, getPlaylistSourceRead, isSourceUnchanged } from './playlist-source'
import { startProgressBarOperation } from './progressBar'
import { isVideoHiddenByPreferences } from './subscriptionFilters'
import { showToast } from './utils'

// Playlist actions that page through YouTube run here instead of in the page
// that started them, so leaving the page does not cancel them. The ones the
// user starts show their progress in a progress toast and report their result
// in a toast.

/** Ids of the user playlists that are getting their missing videos added */
export const addingMissingVideos = reactive(new Set())

/**
 * Running unavailable video checks, by user playlist id
 * @type {Map<string, { checked: number, total: number, uncertain: number, cancel: () => void }>}
 */
export const unavailableVideoScans = reactive(new Map())

/** Ids of the user playlists whose source is being checked for new videos */
const checkingSources = new Set()

/**
 * When this window last checked the source of each user playlist, by playlist id
 * @type {Map<string, number>}
 */
const sourceCheckTimes = new Map()

/** @param {{ videoId: string }[]} videos */
function withoutHiddenVideos(videos) {
  const membersOnlyChannelIds = store.getters.getMembersOnlyChannelIdSet
  return videos.filter(video => !isVideoHiddenByPreferences(video, { membersOnlyChannelIds }))
}

function showUpdateFailedToast(playlistName) {
  showToast({
    message: `${playlistName}: ${i18n.global.t('User Playlists.SinglePlaylistView.Toast["There was an issue with updating this playlist."]')}`,
    icon: ['fas', 'circle-exclamation'],
  })
}

/**
 * Loads every video of a remote playlist, without the ones hidden by the
 * members-only preferences. Resolves to `null` when loading fails or is
 * cancelled; failures have already been reported.
 * @param {string} id
 * @param {{ icon: string[], message: string }} progress
 * @returns {{ promise: Promise<object[] | null>, cancel: () => void }}
 */
export function loadPlaylistVideos(id, { icon, message }) {
  const controller = new AbortController()
  const progress = startProgressBarOperation(store, { icon, message, percentage: 0 })
  const loaded = getPlaylistSnapshot(id, {
    backend: store.getters.getBackendPreference,
    fallback: store.getters.getBackendFallback,
    signal: controller.signal,
    onProgress: (count, total) => {
      if (total > 0) progress.update({ percentage: Math.min(100, count / total * 100) })
    },
  }).then(snapshot => withoutHiddenVideos(snapshot.videos)).catch((error) => {
    if (!controller.signal.aborted) {
      console.error(error)
      showToast({
        message: i18n.global.t("User Playlists.SinglePlaylistView['This playlist could not be loaded.']"),
        icon: ['fas', 'circle-exclamation'],
      })
    }
    return null
  })
  // Requests already sent are not interrupted, so cancelling settles right away
  // instead of when they come back.
  const cancelled = new Promise((resolve) => {
    controller.signal.addEventListener('abort', () => resolve(null), { once: true })
  })
  const promise = Promise.race([loaded, cancelled]).finally(() => progress.finish())

  return { promise, cancel: () => controller.abort() }
}

/**
 * Held while videos of a playlist's source are added and remembered, so that
 * the checks of other windows don't overwrite each other's.
 * @param {string} playlistId
 */
const sourceLockName = playlistId => `opentubex-playlist-source:${playlistId}`

/**
 * What the playlist remembers of its source, from the database, as this window
 * may not have received the last check of another one yet.
 * @param {string} playlistId
 * @param {string} sourcePlaylistId
 */
async function findSourceRead(playlistId, sourcePlaylistId) {
  return getPlaylistSourceRead({ sourcePlaylistId, sourceRead: await DBPlaylistHandlers.findSourceRead(playlistId) })
}

/**
 * Adds the videos that a user playlist's source got since the last check, when
 * the playlist is set to do so. The first check adds every missing video.
 * Runs without progress or toasts, as the user didn't start it.
 * @param {string} playlistId
 * @param {{ ifOlderThan?: number }} [options] skips the check when the last one is more recent, in milliseconds
 */
export async function addNewSourceVideosToPlaylist(playlistId, { ifOlderThan = 0 } = {}) {
  const playlist = store.getters.getPlaylist(playlistId)
  if (!addsNewSourceVideos(playlist) || checkingSources.has(playlistId) || addingMissingVideos.has(playlistId)) return
  if (Date.now() - (sourceCheckTimes.get(playlistId) ?? 0) < ifOlderThan) return

  const { sourcePlaylistId } = playlist
  const scope = getDataScope()
  const videoIdsBefore = toRaw(playlist.videos).map(video => video.videoId)
  checkingSources.add(playlistId)
  try {
    const lastRead = getPlaylistSourceRead(playlist)
    const snapshot = await getPlaylistSnapshot(sourcePlaylistId, {
      backend: store.getters.getBackendPreference,
      fallback: store.getters.getBackendFallback,
      isUnchanged: page => isSourceUnchanged(lastRead, page),
    })
    sourceCheckTimes.set(playlistId, Date.now())
    if (snapshot === null) return
    const videos = withoutHiddenVideos(snapshot.videos)
    // Hidden videos can show later without a change of the source, so the next check reads every page again.
    const videoCount = videos.length === snapshot.videos.length ? snapshot.videoCount : null

    await waitForPageGestures()
    await withLock(sourceLockName(playlistId), async () => {
      const read = getDataScope() === scope ? await findSourceRead(playlistId, sourcePlaylistId) : null
      // The option, the source, or the profile can change while the source loads.
      const current = getDataScope() === scope ? store.getters.getPlaylist(playlistId) : null
      if (!addsNewSourceVideos(current) || current.sourcePlaylistId !== sourcePlaylistId) return
      // A copy whose videos are about to be saved would get them twice.
      if (store.getters.getShowAddToPlaylistPrompt) return

      // The first check knows no videos yet, so it would bring back those removed while the source loaded.
      const videoIdsNow = new Set(toRaw(current.videos).map(video => video.videoId))
      const removedVideoIds = new Set(videoIdsBefore.filter(videoId => !videoIdsNow.has(videoId)))
      const newVideos = getNewSourceVideos(read, videos).filter(video => !removedVideoIds.has(video.videoId))
      if (newVideos.length > 0 && !await store.dispatch('addVideos', { _id: playlistId, videos: newVideos, deduplicate: true })) return
      // Without new or removed videos, only the size and time of a source with more pages matter to the next check.
      if ((newVideos.length > 0 || removedVideoIds.size > 0 || snapshot.pageCount > 1) && getDataScope() === scope) {
        await store.dispatch('updatePlaylistSourceRead', {
          _id: playlistId,
          sourceRead: extendSourceRead(read, { playlistId: sourcePlaylistId, videos, videoCount }),
        })
      }
    })
  } catch (error) {
    console.error('Could not check the source of playlist %s for new videos', playlistId, error)
  } finally {
    checkingSources.delete(playlistId)
  }
}

/** Checks the playlists set to add new videos of their source one after another. */
export async function checkPlaylistSources() {
  await store.dispatch('ensurePlaylistsLoaded')
  const playlistIds = store.getters.getAllPlaylists.filter(addsNewSourceVideos).map(playlist => playlist._id)
  for (const playlistId of playlistIds) await addNewSourceVideosToPlaylist(playlistId)
}

/**
 * Adds the videos of a user playlist's source playlist that it does not contain yet.
 * @param {string} playlistId
 */
export async function addMissingPlaylistVideos(playlistId) {
  const playlist = store.getters.getPlaylist(playlistId)
  if (!playlist?.sourcePlaylistId || addingMissingVideos.has(playlistId)) return

  const { sourcePlaylistId } = playlist
  const scope = getDataScope()
  addingMissingVideos.add(playlistId)
  try {
    const videos = await loadPlaylistVideos(sourcePlaylistId, {
      icon: ['fas', 'playlist-merge'],
      message: i18n.global.t('User Playlists.Background Tasks.Adding missing videos to {playlistName}', { playlistName: playlist.playlistName }),
    }).promise
    if (!videos) return

    const added = await withLock(sourceLockName(playlistId), async () => {
      // A profile switch meanwhile shows other playlists, which can have the same IDs.
      if (getDataScope() !== scope) return null
      // Insert the snapshot as one ordered, deduplicated batch so a concurrent
      // preference change cannot split the refresh between the two ends.
      if (!await store.dispatch('addVideos', { _id: playlistId, videos, deduplicate: true })) return false
      // Removing one of these must last, also when the next automatic check would find it new.
      if (getDataScope() === scope && addsNewSourceVideos(store.getters.getPlaylist(playlistId))) {
        const read = await findSourceRead(playlistId, sourcePlaylistId)
        if (getDataScope() === scope) {
          await store.dispatch('updatePlaylistSourceRead', {
            _id: playlistId,
            sourceRead: extendSourceRead(read, { playlistId: sourcePlaylistId, videos, videoCount: null }),
          })
        }
      }
      return true
    })
    if (added === null) return

    const playlistName = store.getters.getPlaylist(playlistId)?.playlistName ?? playlist.playlistName
    if (added) {
      showToast({
        message: `${playlistName}: ${i18n.global.t('User Playlists.SinglePlaylistView.Toast["Playlist has been updated."]')}`,
        icon: ['fas', 'check'],
      })
    } else {
      showUpdateFailedToast(playlistName)
    }
  } finally {
    addingMissingVideos.delete(playlistId)
  }
}

/**
 * Checks which videos of a user playlist are no longer available, then offers
 * to remove them. Videos that could not be checked are kept.
 * @param {string} playlistId
 */
export async function scanPlaylistForUnavailableVideos(playlistId) {
  const playlist = store.getters.getPlaylist(playlistId)
  if (!playlist || unavailableVideoScans.has(playlistId)) return

  const { playlistName } = playlist
  // YouTube and Invidious only know YouTube videos. Media from other sites stays.
  const videos = playlist.videos.filter(video => !isExternalMediaHistoryId(video.videoId))
  const controller = new AbortController()
  const { signal } = controller
  const total = new Set(videos.map(video => video.videoId)).size
  unavailableVideoScans.set(playlistId, { checked: 0, total, uncertain: 0, cancel: () => controller.abort() })
  const scan = unavailableVideoScans.get(playlistId)
  const progressMessage = checked => i18n.global.t('User Playlists.Background Tasks.Checking {playlistName} for unavailable videos', { playlistName, checked, total })
  const progressOperation = startProgressBarOperation(store, {
    icon: ['fas', 'link-slash'],
    message: progressMessage(0),
    percentage: 0,
  })

  try {
    const useLocal = process.env.SUPPORTS_LOCAL_API && !usesInvidiousApi(store.getters.getBackendPreference)
    const checkLocal = useLocal ? await createLocalPlaylistAvailabilityChecker(signal) : null
    const result = await findDeadPlaylistItems(videos, async (videoId, scanSignal) => {
      const timeoutSignal = AbortSignal.any([scanSignal, AbortSignal.timeout(20_000)])
      if (checkLocal) {
        const response = await checkLocal(videoId, timeoutSignal)
        return isUnavailablePlayerResponse(response, videoId)
      }
      return isUnavailableInvidiousResponse(await getInvidiousVideoAvailability(videoId, timeoutSignal), videoId)
    }, signal, (progress) => {
      Object.assign(scan, progress)
      progressOperation.update({
        message: progressMessage(progress.checked),
        percentage: progress.total === 0 ? 0 : progress.checked / progress.total * 100,
      })
    })

    if (result.itemIds.size === 0) {
      showToast({
        message: `${playlistName}: ${result.uncertain > 0
          ? i18n.global.t('User Playlists.No Unavailable Videos Found With Unchecked Videos', { uncertain: result.uncertain })
          : i18n.global.t('User Playlists.SinglePlaylistView.Toast["There were no videos to remove."]')}`,
        icon: result.uncertain > 0 ? ['fas', 'circle-exclamation'] : ['fas', 'check'],
      })
      return
    }

    showToast({
      message: `${playlistName}: ${i18n.global.t('User Playlists.Remove Unavailable Videos Confirmation', { count: result.itemIds.size, uncertain: result.uncertain })}`,
      icon: ['fas', 'link-slash'],
      time: Infinity,
      buttons: [
        { label: i18n.global.t('Cancel'), icon: ['fas', 'xmark'] },
        {
          label: i18n.global.t('Yes, Delete'),
          icon: ['fas', 'trash'],
          primary: true,
          action: () => removePlaylistItems(playlistId, playlistName, result.itemIds),
        },
      ],
    })
  } catch (error) {
    if (!signal.aborted) {
      console.error(error)
      showToast({ message: i18n.global.t("User Playlists.SinglePlaylistView['This playlist could not be loaded.']"), icon: ['fas', 'circle-exclamation'] })
    }
  } finally {
    progressOperation.finish()
    unavailableVideoScans.delete(playlistId)
  }
}

/**
 * @param {string} playlistId
 * @param {string} playlistName shown if the playlist was deleted in the meantime
 * @param {Set<string>} itemIds
 */
async function removePlaylistItems(playlistId, playlistName, itemIds) {
  const playlist = store.getters.getPlaylist(playlistId)
  if (!playlist) {
    showUpdateFailedToast(playlistName)
    return
  }

  const removedVideos = playlist.videos.filter(video => itemIds.has(video.playlistItemId))
  const removed = removedVideos.length
  if (removed === 0) return

  try {
    // Remove the entries instead of saving the rest, so videos another window
    // added in the meantime stay
    await store.dispatch('removeVideos', {
      _id: playlistId,
      playlistItemIds: removedVideos.map(video => video.playlistItemId),
    })
    showToast({
      message: `${playlist.playlistName}: ${i18n.global.t('User Playlists.SinglePlaylistView.Toast.{videoCount} video(s) have been removed', { videoCount: removed }, removed)}`,
      icon: ['fas', 'trash'],
    })
  } catch (error) {
    console.error(error)
    showUpdateFailedToast(playlist.playlistName)
  }
}
