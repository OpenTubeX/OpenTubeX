import { toRaw } from 'vue'

import { getDataScope } from '../../datastores/handlers/dataScope.js'
import i18n from '../i18n/index'
import store from '../store/index'
import { normalizeRemoveWatchedVideosThreshold } from './playlist-preferences-sync'
import { showToast } from './utils'

/**
 * Whether a user playlist has a video, or the item it names. Until the
 * playlists have loaded, it counts as listed.
 * @param {string} playlistId
 * @param {{ videoId: string, playlistItemId?: string | null }} video
 */
export function isListedInPlaylist(playlistId, { videoId, playlistItemId }) {
  return !store.getters.getPlaylistsReady || store.getters.getPlaylist(playlistId)?.videos.some(video =>
    video.videoId === videoId && (!playlistItemId || video.playlistItemId === playlistItemId)) === true
}

/**
 * Saves a video in a playlist and tells the user whether it worked.
 * @param {{ _id: string, playlistName: string }} playlist
 * @param {object} videoData
 * @param {string | null | undefined} image the thumbnail for the toast
 */
export async function saveVideoInPlaylist({ _id, playlistName }, videoData, image) {
  const { t } = i18n.global
  // The action mutates the passed object, so hand it a copy
  const saved = await store.dispatch('addVideo', { _id, videoData: { ...videoData } })
  showToast({
    message: saved
      ? t('Video.Video has been saved to {playlistName}', { playlistName })
      : t('Video.There was a problem saving the video to {playlistName}', { playlistName }),
    image,
    icon: saved ? ['fas', 'bookmark'] : ['fas', 'circle-exclamation'],
  })
}

/**
 * Removes a video from a playlist and tells the user whether it worked.
 * @param {{ _id: string, playlistName: string }} playlist
 * @param {{ videoId: string, playlistItemId?: string }} video every item with the video ID, unless it names one item
 * @param {string | null | undefined} image the thumbnail for the toast
 */
export function removeVideoFromPlaylist(playlist, video, image) {
  return removeVideoFromPlaylists([{ playlist, video }], image)
}

/**
 * Like `removeVideoFromPlaylist` for several playlists, with one toast for all.
 * @param {{ playlist: { _id: string, playlistName: string }, video: { videoId: string, playlistItemId?: string } }[]} removals
 * @param {string | null | undefined} image the thumbnail for the toast
 */
export async function removeVideoFromPlaylists(removals, image) {
  const { t, locale } = i18n.global
  const results = await Promise.all(removals.map(async ({ playlist: { _id, playlistName }, video }) => ({
    playlistName,
    removed: await store.dispatch('removeVideo', { _id, ...video }),
  })))
  for (const removed of [true, false]) {
    const names = results.filter(result => result.removed === removed).map(result => result.playlistName)
    if (names.length === 0) continue
    const playlistName = new Intl.ListFormat([locale.value, 'en'], { type: 'conjunction' }).format(names)
    showToast({
      message: removed
        ? t('Video.Video has been removed from {playlistName}', { playlistName })
        : t('Video.There was a problem removing the video from {playlistName}', { playlistName }),
      image,
      icon: removed ? ['fas', 'trash'] : ['fas', 'circle-exclamation'],
    })
  }
}

/** Playback that goes back to within this position starts over */
const REPLAY_START_SECONDS = 5

/**
 * Finds the playlists that lose the playing video although it doesn't play
 * from them, as they also remove videos watched elsewhere. Each playlist is
 * handled once until the video starts over, so a video saved again after it
 * was removed stays, and time updates don't search the playlists again.
 * Create one for each video that plays.
 */
export function createWatchedElsewhereRemovals() {
  /** @type {Set<string>} */
  const handled = new Set()
  let position = 0

  /**
   * @param {string} videoId
   * @param {string | undefined} playingPlaylistId the playlist it plays from, which only loses the playing entry
   * @param {number} seconds the playback position, also before the video counts as played
   * @param {(threshold: number | undefined) => boolean} hasWatchedEnough whether the video reached a playlist's threshold, or the global one
   */
  return function takeRemovals(videoId, playingPlaylistId, seconds, hasWatchedEnough) {
    // From the position, as Repeat, the queue, skips, the seek bar and opening it again all start it over differently
    if (seconds < position && seconds < REPLAY_START_SECONDS) handled.clear()
    position = seconds
    if (!store.getters.getPlaylistsReady) return []
    const removals = []
    for (const playlist of store.getters.getPlaylistsRemovingWatchedElsewhere) {
      if (playlist._id === playingPlaylistId) continue
      // Separate profiles can have playlists with the same ID
      const key = `${getDataScope() ?? ''}\n${playlist._id}`
      if (handled.has(key) || !hasWatchedEnough(normalizeRemoveWatchedVideosThreshold(playlist.removeWatchedVideosThreshold) ?? undefined)) continue
      handled.add(key)
      if (toRaw(playlist.videos).some(video => video.videoId === videoId)) removals.push({ playlist, video: { videoId } })
    }
    return removals
  }
}
