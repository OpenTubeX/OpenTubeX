import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'

import store from '../store/index'

import { youtubeImageUrlToInvidious } from '../helpers/api/invidious-image-url'
import { getSavedVideoThumbnailUrl } from '../helpers/utils'
import { getGroupIconProp } from '../helpers/groups'
import { isValidPlaylistBookmark } from '../helpers/playlist-bookmarks'
import { isPlatformEnabled } from '../helpers/platformEnabled'
import { getPlatformChannelRoute } from '../../platforms/routes'

/** Whether the subscriptions page on screen shows a feed that its group filters, which that page sets */
export const subscriptionFeedShowsGroup = ref(false)

/**
 * The playlists, channels and subscription groups that the user pinned to the navigation.
 */
export function usePinnedNavigation() {
  const backendPreference = computed(() => store.getters.getBackendPreference)
  const currentInvidiousInstanceUrl = computed(() => store.getters.getCurrentInvidiousInstanceUrl)

  // Channels of other platforms only show while the user uses their platform,
  // which needs yt-dlp to play their media
  const pinnedChannels = computed(() => store.getters.getPinnedChannels.flatMap(channel => {
    channel = { ...channel, ...store.getters.getPinnedChannelMetadata[channel.id] }
    if (channel.platform) {
      return isPlatformEnabled(channel.platform) ? [{ ...channel, route: getPlatformChannelRoute(channel.platform, channel.channelId) }] : []
    }
    let thumbnail = channel.thumbnail?.replace(/=s\d+/, '=s35')
    if (backendPreference.value === 'invidious') {
      thumbnail = youtubeImageUrlToInvidious(thumbnail, currentInvidiousInstanceUrl.value)
    }
    return [{ ...channel, thumbnail, route: { path: `/channel/${channel.id}` } }]
  }))

  // User playlists, and playlists that the active profile saved
  const pinnedPlaylists = computed(() => {
    const pinnedIds = store.getters.getPinnedPlaylistIds
    if (pinnedIds.length === 0) return []
    const playlists = new Map(store.getters.getAllPlaylists.map(playlist => [playlist._id, playlist]))
    const bookmarks = new Map(store.getters.getPlaylistBookmarks.filter(isValidPlaylistBookmark).map(bookmark => [bookmark.playlist.id, bookmark]))
    return pinnedIds.flatMap(id => {
      const playlist = playlists.get(id)
      if (playlist != null) return [{ ...playlist, route: { path: `/playlist/${id}`, query: { playlistType: 'user' } } }]
      const bookmark = bookmarks.get(id)
      if (bookmark == null) return []
      // Synced data can hold anything here, so only a string address counts.
      const thumbnail = typeof bookmark.playlist.thumbnail_url === 'string' && bookmark.playlist.thumbnail_url !== '' ? bookmark.playlist.thumbnail_url : null
      const query = {
        ...(thumbnail ? { playlistThumbnail: thumbnail } : {}),
        ...(bookmark.isShow === true ? { show: '1' } : {}),
      }
      return [{ _id: id, playlistName: bookmark.playlist.title, bookmarkThumbnail: thumbnail, route: { path: `/playlist/${id}`, query } }]
    })
  })

  // A pinned group opens the subscriptions with that group selected
  const pinnedSubscriptionGroups = computed(() => {
    const pinnedIds = store.getters.getPinnedSubscriptionGroupIds
    if (pinnedIds.length === 0) return []
    const groups = new Map(store.getters.getSubscriptionGroupList.map(group => [group.id, group]))
    return pinnedIds.flatMap(id => {
      const group = groups.get(id)
      return group == null
        ? []
        : [{ id, name: group.name, icon: getGroupIconProp(group.icon) ?? ['fas', 'layer-group'], route: { path: '/subscriptions', query: { group: id } } }]
    })
  })

  /** @param {{ customThumbnail?: string, bookmarkThumbnail?: string | null, videos?: { videoId: string, thumbnail?: string }[] }} playlist */
  function pinnedPlaylistThumbnail(playlist) {
    const thumbnailPreference = store.getters.getThumbnailPreference
    if (thumbnailPreference === 'hidden') return null
    if (playlist.customThumbnail) return playlist.customThumbnail
    // Saved playlists load their thumbnail through Invidious only when it is the backend, like on the Playlists page.
    if (playlist.bookmarkThumbnail !== undefined) {
      // Invidious serves video thumbnails at the same path as YouTube.
      return playlist.bookmarkThumbnail && backendPreference.value === 'invidious'
        ? playlist.bookmarkThumbnail.replace('https://i.ytimg.com', currentInvidiousInstanceUrl.value)
        : playlist.bookmarkThumbnail
    }
    const video = playlist.videos[0]
    if (video?.videoId == null) return null
    // Media from other sites keeps the thumbnail saved with it, so its address
    // doesn't go to YouTube or Invidious.
    return getSavedVideoThumbnailUrl(video, backendPreference.value, currentInvidiousInstanceUrl.value, thumbnailPreference)
  }

  // Every group's pin leads to the subscriptions, so the router would mark all of them active
  const route = useRoute()
  /** The group the subscriptions show, while they show a feed that it filters */
  const shownSubscriptionGroupId = computed(() => route.path === '/subscriptions' && subscriptionFeedShowsGroup.value
    ? store.getters.getActiveSubscriptionGroupId
    : null)

  return { pinnedChannels, pinnedPlaylists, pinnedPlaylistThumbnail, pinnedSubscriptionGroups, shownSubscriptionGroupId }
}
