import i18n from '../i18n/index'
import store from '../store/index'
import { showToast } from './utils'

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
