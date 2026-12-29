import i18n from '../i18n/index'
import store from '../store/index'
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
export async function removeVideoFromPlaylist({ _id, playlistName }, video, image) {
  const { t } = i18n.global
  const removed = await store.dispatch('removeVideo', { _id, ...video })
  showToast({
    message: removed
      ? t('Video.Video has been removed from {playlistName}', { playlistName })
      : t('Video.There was a problem removing the video from {playlistName}', { playlistName }),
    image,
    icon: removed ? ['fas', 'trash'] : ['fas', 'circle-exclamation'],
  })
}
