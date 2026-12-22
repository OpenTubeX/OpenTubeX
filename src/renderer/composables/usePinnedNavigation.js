import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'

import store from '../store/index'

import { youtubeImageUrlToInvidious } from '../helpers/api/invidious-image-url'
import { getSavedVideoThumbnailUrl } from '../helpers/utils'
import { getGroupIconProp } from '../helpers/groups'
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

  const pinnedPlaylists = computed(() => {
    const pinnedIds = store.getters.getPinnedPlaylistIds
    if (pinnedIds.length === 0) return []
    const playlists = new Map(store.getters.getAllPlaylists.map(playlist => [playlist._id, playlist]))
    return pinnedIds.map(id => playlists.get(id)).filter(playlist => playlist != null)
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

  /** @param {{ customThumbnail?: string, videos: { videoId: string, thumbnail?: string }[] }} playlist */
  function pinnedPlaylistThumbnail(playlist) {
    const thumbnailPreference = store.getters.getThumbnailPreference
    if (thumbnailPreference === 'hidden') return null
    if (playlist.customThumbnail) return playlist.customThumbnail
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
