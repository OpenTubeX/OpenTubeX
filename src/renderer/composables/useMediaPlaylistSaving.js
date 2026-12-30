import { computed } from 'vue'

import i18n from '../i18n/index'
import store from '../store/index'
import { playlistTakesVideo } from '../helpers/externalMediaHistory'
import { removeVideoFromPlaylist, saveVideoInPlaylist } from '../helpers/playlistVideos'

/**
 * Saving media from other sites in playlists, like the playlist buttons of
 * YouTube videos: the quick bookmark toggle, such as Watch Later, and whether
 * any playlist has it.
 * @param {() => object | null} getEntry the playlist entry, or null for media playlists can't save
 * @param {() => string | null} getThumbnail the image the toasts show
 * @param {() => Promise<object | null>} [loadEntry] the entry with its details, or null when they didn't load, for
 *   links, whose entry only has the ID
 */
export function useMediaPlaylistSaving(getEntry, getThumbnail, loadEntry) {
  const { t } = i18n.global

  const entry = computed(getEntry)
  const canSave = computed(() => entry.value !== null && !store.getters.getHidePlaylists)
  const isInAnyPlaylist = computed(() => canSave.value && store.getters.getPlaylistVideoCounts.has(entry.value.videoId))
  const quickBookmarkPlaylist = computed(() => store.getters.getQuickBookmarkPlaylist)
  const hasQuickBookmarkPlaylist = computed(() => canSave.value && quickBookmarkPlaylist.value != null)
  const isQuickBookmarked = computed(() => hasQuickBookmarkPlaylist.value && store.getters.getQuickBookmarkVideoIds.has(entry.value.videoId))
  // A playlist synced with YouTube only takes YouTube videos.
  const quickBookmarkEnabled = computed(() => hasQuickBookmarkPlaylist.value &&
    (isQuickBookmarked.value || playlistTakesVideo(quickBookmarkPlaylist.value, entry.value.videoId)))
  const quickBookmarkRefused = computed(() => hasQuickBookmarkPlaylist.value && !quickBookmarkEnabled.value)
  const quickBookmarkIcon = computed(() => isQuickBookmarked.value
    ? store.getters.getQuickBookmarkSavedIcon
    : store.getters.getQuickBookmarkIcon)
  const quickBookmarkLabel = computed(() => {
    if (!hasQuickBookmarkPlaylist.value) return ''
    const properties = { playlistName: quickBookmarkPlaylist.value.playlistName }
    if (quickBookmarkRefused.value) return t('User Playlists.Only YouTube Videos Can Be Saved In {playlistName}', properties)
    return isQuickBookmarked.value
      ? t('User Playlists.Remove from Favorites', properties)
      : t('User Playlists.Add to Favorites', properties)
  })
  const addToPlaylistIcon = computed(() => isInAnyPlaylist.value ? ['fac', 'playlist-check'] : ['fac', 'playlist-add'])

  async function toggleQuickBookmark() {
    if (!quickBookmarkEnabled.value) return
    const image = getThumbnail() || null
    if (isQuickBookmarked.value) {
      // Removes every entry of the media, like the button of YouTube videos
      await removeVideoFromPlaylist(quickBookmarkPlaylist.value, { videoId: entry.value.videoId }, image)
    } else {
      const playlist = quickBookmarkPlaylist.value
      const video = loadEntry ? await loadEntry() : entry.value
      if (video) await saveVideoInPlaylist(playlist, video, image)
    }
  }

  /** Opens the prompt that saves the media in chosen playlists */
  function openAddToPlaylistPrompt() {
    if (canSave.value) store.dispatch('showAddToPlaylistPromptForManyVideos', { videos: [{ ...entry.value }] })
  }

  return {
    canSave,
    addToPlaylistIcon,
    quickBookmarkEnabled,
    quickBookmarkRefused,
    quickBookmarkPlaylist,
    isQuickBookmarked,
    quickBookmarkIcon,
    quickBookmarkLabel,
    toggleQuickBookmark,
    openAddToPlaylistPrompt,
  }
}
