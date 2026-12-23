import { computed } from 'vue'
import i18n from '../i18n/index'
import store from '../store/index'

// Static card labels are identical across every video card for a given locale;
// computing them once per locale avoids repeating vue-i18n resolution on every card mount.
export const sharedVideoCardLabels = computed(() => {
  const locale = i18n.global.locale.value
  const translate = i18n.global.t
  return {
    locale,
    reorderHint: translate('User Playlists.Reorder Hint'),
    downloaded: translate('Downloads.Downloaded'),
    musicVideoBadge: translate('Video.Music Video Badge'),
    addToPlaylist: translate('User Playlists.Add to Playlist'),
    moveVideoUp: translate('User Playlists.Move Video Up'),
    moveVideoDown: translate('User Playlists.Move Video Down'),
    removeFromPlaylist: translate('User Playlists.Remove from Playlist'),
    notifyMe: translate('Video.Notify me'),
    notificationOn: translate('Video.Notification on'),
    watched: translate('Video.Watched'),
    possiblyAiGenerated: translate('Search Listing.Label.Possibly AI-generated'),
    membersOnly: translate('Search Listing.Label.Members Only'),
    newLabel: translate('Search Listing.Label.New'),
    label4k: translate('Search Listing.Label.4K'),
    label8k: translate('Search Listing.Label.8K'),
    vr180: translate('Search Listing.Label.VR180'),
    vr360: translate('Search Listing.Label.360 Video'),
    label3d: translate('Search Listing.Label.3D'),
    closedCaptions: translate('Search Listing.Label.Closed Captions'),
    subtitles: translate('Search Listing.Label.Subtitles'),
    moreOptions: translate('Video.More Options'),
  }
})

export const sharedQuickBookmarkLabels = computed(() => {
  const locale = i18n.global.locale.value
  const playlistName = store.getters.getQuickBookmarkPlaylist?.playlistName ?? ''
  if (!playlistName) return { locale, add: '', remove: '' }
  const translate = i18n.global.t
  return {
    locale,
    add: translate('User Playlists.Add to Favorites', { playlistName }),
    remove: translate('User Playlists.Remove from Favorites', { playlistName }),
  }
})

export const sharedSubscribeButtonLabels = computed(() => {
  const locale = i18n.global.locale.value
  const translate = i18n.global.t
  return {
    locale,
    notifyAboutNewUploads: translate('Channel.Notify about new uploads'),
    subscribe: translate('Channel.Subscribe'),
    unsubscribe: translate('Channel.Unsubscribe'),
    subscriptionSettings: translate('Channel.Subscription settings'),
  }
})
