import { computed, ref, toRaw, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'
import { savedVideoRoute } from '../helpers/externalMediaHistory'
import { hasReachedWatchedThreshold } from '../helpers/history'
import { normalizeRemoveWatchedVideosThreshold } from '../helpers/playlist-preferences-sync'
import { fillMissingPlaylistVideoDurations, getPlaylistSortOrder, getSortedPlaylistItems, isDurationSortOrder, isSortedByYouTube, SORT_BY_VALUES } from '../helpers/playlists'
import { showToast } from '../helpers/utils'

/**
 * The user playlist that the media page plays an entry of, so it continues
 * with the playlist's next entry like the watch page does: in the order the
 * playlist shows, and removing watched entries when the playlist does.
 * @param {{ route: import('vue-router').RouteLocationNormalizedLoaded, getHistoryId: () => string | null, isIncognito: () => boolean, getThumbnail: () => string | null }} options
 */
export function useMediaPagePlaylist({ route, getHistoryId, isIncognito, getThumbnail }) {
  const { locale, t } = useI18n()

  const playlist = computed(() => route.query.playlistType === 'user' && typeof route.query.playlistId === 'string'
    ? store.getters.getPlaylist(route.query.playlistId) ?? null
    : null)
  const playlistItemId = computed(() => typeof route.query.playlistItemId === 'string' ? route.query.playlistItemId : null)

  const orderedItems = computed(() => {
    const current = playlist.value
    if (!current) return []
    const sortOrder = getPlaylistSortOrder(current, store.getters.getUserPlaylistSortOrder)
    // Synced playlists are saved in the order YouTube lists them
    const order = isSortedByYouTube(current, sortOrder) ? SORT_BY_VALUES.Custom : sortOrder
    const items = isDurationSortOrder(order)
      ? fillMissingPlaylistVideoDurations(current.videos, toRaw(store.getters.getHistoryCacheById)).items
      : current.videos
    const reversed = store.getters.getPlaylistReverseStates?.[`user:${current._id}`] === true
    return getSortedPlaylistItems(items, order, locale.value, reversed)
  })

  function findCurrentIndex(items) {
    const id = playlistItemId.value
    const videoId = getHistoryId()
    return id ? items.findIndex(item => item.playlistItemId === id) : items.findIndex(item => item.videoId === videoId)
  }

  // The playing entry can leave the playlist, as when it is removed once
  // watched, and the next one stays the one that followed it.
  const followingItem = ref(null)
  watch([orderedItems, playlistItemId, () => route.query.url], ([items]) => {
    const index = findCurrentIndex(items)
    if (index !== -1) {
      followingItem.value = items[index + 1] ?? null
    } else if (followingItem.value && !items.some(item => item.playlistItemId === followingItem.value.playlistItemId)) {
      followingItem.value = null
    }
  }, { immediate: true })

  /** The next entry, in the shape of a queued item, whose route continues the playlist */
  const nextItem = computed(() => {
    const item = followingItem.value
    const current = playlist.value
    if (!item || !current) return null
    return {
      ...item,
      route: savedVideoRoute(item.videoId, { playlistId: current._id, playlistType: 'user', playlistItemId: item.playlistItemId }),
    }
  })

  let removedEntry = null

  /**
   * Like the watch page, removes the playing entry once it reaches the
   * playlist's removal threshold, or the watched threshold.
   * @param {number} seconds
   * @param {number} duration
   * @param {{ finished: boolean, playing: boolean }} state
   */
  function removeIfWatched(seconds, duration, { finished, playing }) {
    const current = playlist.value
    if (current?.removeWatchedVideos !== true || isIncognito()) return
    if (!finished && (!playing || !hasReachedWatchedThreshold(seconds, duration,
      normalizeRemoveWatchedVideosThreshold(current.removeWatchedVideosThreshold) ?? store.getters.getWatchedPercentageThreshold))) return
    const index = findCurrentIndex(orderedItems.value)
    const entry = orderedItems.value[index]
    if (!entry) return
    const key = `${current._id}\n${entry.playlistItemId}`
    if (removedEntry === key) return
    removedEntry = key
    const playlistName = current.playlistName
    const image = getThumbnail()
    store.dispatch('removeVideo', { _id: current._id, videoId: entry.videoId, playlistItemId: entry.playlistItemId }).then(removed => {
      showToast({
        message: removed
          ? t('Video.Video has been removed from {playlistName}', { playlistName })
          : t('Video.There was a problem removing the video from {playlistName}', { playlistName }),
        image,
        icon: removed ? ['fas', 'trash'] : ['fas', 'circle-exclamation'],
      })
    })
  }

  return { playlist, nextItem, removeIfWatched }
}
