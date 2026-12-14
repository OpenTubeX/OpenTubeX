import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'
import { showToast } from '../helpers/utils'

/**
 * Saving media from other sites in playlists, like the playlist buttons of
 * YouTube videos: the quick bookmark toggle, such as Watch Later, and whether
 * any playlist has it.
 * @param {() => object | null} getEntry the playlist entry, or null for media playlists can't save
 * @param {() => string | null} getThumbnail the image the toasts show
 */
export function useMediaPlaylistSaving(getEntry, getThumbnail) {
  const { t } = useI18n()

  const entry = computed(getEntry)
  const canSave = computed(() => entry.value !== null && !store.getters.getHidePlaylists)
  const isInAnyPlaylist = computed(() => canSave.value && store.getters.getPlaylistVideoCounts.has(entry.value.videoId))
  const quickBookmarkPlaylist = computed(() => store.getters.getQuickBookmarkPlaylist)
  const quickBookmarkEnabled = computed(() => canSave.value && quickBookmarkPlaylist.value != null)
  const isQuickBookmarked = computed(() => quickBookmarkEnabled.value && store.getters.getQuickBookmarkVideoIds.has(entry.value.videoId))
  const quickBookmarkIcon = computed(() => store.getters.getQuickBookmarkIcon)
  const quickBookmarkLabel = computed(() => {
    if (!quickBookmarkEnabled.value) return ''
    const properties = { playlistName: quickBookmarkPlaylist.value.playlistName }
    return isQuickBookmarked.value
      ? t('User Playlists.Remove from Favorites', properties)
      : t('User Playlists.Add to Favorites', properties)
  })
  const addToPlaylistIcon = computed(() => isInAnyPlaylist.value ? ['fac', 'playlist-check'] : ['fac', 'playlist-add'])

  async function toggleQuickBookmark() {
    if (!quickBookmarkEnabled.value) return
    // The playlist and the media can change while the write waits.
    const { _id, playlistName } = quickBookmarkPlaylist.value
    const videoData = { ...entry.value }
    const image = getThumbnail() || null
    if (isQuickBookmarked.value) {
      // Removes every entry of the media, like the button of YouTube videos
      const removed = await store.dispatch('removeVideo', { _id, videoId: videoData.videoId })
      showToast({
        message: removed
          ? t('Video.Video has been removed from {playlistName}', { playlistName })
          : t('Video.There was a problem removing the video from {playlistName}', { playlistName }),
        image,
        icon: removed ? ['fas', 'trash'] : ['fas', 'circle-exclamation'],
      })
    } else {
      const saved = await store.dispatch('addVideo', { _id, videoData })
      showToast({
        message: saved
          ? t('Video.Video has been saved to {playlistName}', { playlistName })
          : t('Video.There was a problem saving the video to {playlistName}', { playlistName }),
        image,
        icon: saved ? ['fas', 'bookmark'] : ['fas', 'circle-exclamation'],
      })
    }
  }

  /** Opens the prompt that saves the media in chosen playlists */
  function openAddToPlaylistPrompt() {
    if (canSave.value) store.dispatch('showAddToPlaylistPromptForManyVideos', { videos: [{ ...entry.value }] })
  }

  return {
    entry,
    canSave,
    isInAnyPlaylist,
    addToPlaylistIcon,
    quickBookmarkEnabled,
    quickBookmarkPlaylist,
    isQuickBookmarked,
    quickBookmarkIcon,
    quickBookmarkLabel,
    toggleQuickBookmark,
    openAddToPlaylistPrompt,
  }
}
