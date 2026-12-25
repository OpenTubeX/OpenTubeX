// @ts-check
let remoteSyncDispatchDepth = 0

// Vuex calls action subscribers synchronously when dispatch starts. Scope this
// marker to that call, not its promise, so concurrent user actions stay local.
export function dispatchRemoteSyncAction(dispatch, ...args) {
  remoteSyncDispatchDepth++
  try {
    return dispatch(...args)
  } finally {
    remoteSyncDispatchDepth--
  }
}

export function isRemoteSyncDispatch() {
  return remoteSyncDispatchDepth > 0
}

export const AUTO_SYNC_INTERVAL_MS = 5 * 60 * 1000

/** The reason to schedule a sync with for an edit of a setting, by the sync option it syncs with */
export const SYNC_OPTION_REASONS = Object.freeze({
  syncServerSyncSettings: 'settings',
  syncServerSyncSubscriptions: 'subscriptionSettings',
  syncServerSyncPlaylists: 'playlists',
})

export const SYNC_ACTION_REASONS = new Map([
  ['addChannelToProfiles', 'profilesOrSubscriptions'],
  ['addPlaylist', 'playlists'],
  ['addPlaylists', 'playlists'],
  ['importPlaylist', 'playlists'],
  ['mergePlaylistBackup', 'playlists'],
  ['repairPlaylistMetadata', 'playlists'],
  ['addVideo', 'playlists'],
  ['addVideos', 'playlists'],
  ['createProfile', 'profiles'],
  ['mergeImportedProfile', 'profilesOrSubscriptions'],
  ['markAllHistoryAsWatched', 'history'],
  ['mergeSubscriptionSeenVideos', 'history'],
  ['mergeSubscriptionSeenPosts', 'history'],
  ['mergeRssFeedSeenItems', 'history'],
  ['overwriteHistory', 'history'],
  ['importHistory', 'history'],
  ['mergeHistoryBackup', 'history'],
  ['removeAllHistory', 'history'],
  ['removeAllPlaylists', 'playlists'],
  ['removeAllVideos', 'playlists'],
  ['removeChannelFromProfiles', 'profilesOrSubscriptions'],
  ['removeFromHistory', 'history'],
  ['removeHistoryOlderThan', 'history'],
  ['removePlaylist', 'playlists'],
  ['removePlaylistBookmark', 'playlists'],
  ['removePlaylists', 'playlists'],
  ['removeProfile', 'profiles'],
  ['removeVideo', 'playlists'],
  ['removeVideos', 'playlists'],
  ['updateHistory', 'history'],
  ['updateSubscriptionHistory', 'history'],
  ['updateCustomThemes', 'settings'],
  ['updateChannelSettings', 'subscriptionSettings'],
  ['batchUpdateChannelSettings', 'subscriptionSettings'],
  ['setProfileOwnSettingsEnabled', 'settings'],
  ['useSharedSettingValue', 'settings'],
  ['restoreProfileSettings', 'settings'],
  ['updatePlaylist', 'playlists'],
  ['updatePlaylistSortOrder', 'playlists'],
  ['reorderPlaylistVideos', 'playlists'],
  ['addPlaylistBookmarks', 'playlists'],
  ['savePlaylistBookmark', 'playlists'],
  ['updateProfile', 'profilesOrSubscriptions'],
  ['updateProfileDetails', 'profiles'],
  ['updateWatchProgress', 'history'],
  ['updatePlaybackWatchProgress', 'playbackHistory'],
  ['recordWatchTime', 'watchStats'],
  ['adjustHistoricalWatchTime', 'watchStats'],
  ['clearWatchStats', 'watchStats'],
  ['updateSearchHistoryEntry', 'searchHistory'],
  ['importSearchHistory', 'searchHistory'],
  ['removeSearchHistoryEntry', 'searchHistory'],
  ['removeAllSearchHistoryEntries', 'searchHistory'],
])

export const SYNC_MUTATION_REASONS = new Map([
  ['setHistoryEntryScroll', 'sessions'],
  ['setPresentedTab', 'sessions'],
  ['setTabContentTitle', 'sessions'],
  ['setTabNavigation', 'sessions'],
  ['setTabsState', 'sessions'],
  ['setCustomThemes', 'settings'],
  ['setProfileOwnSettings', 'settings'],
  ['setProfileSettingValue', 'settings'],
  ['updateChannelSettings', 'subscriptionSettings'],
  ['addProfileToList', 'profiles'],
  ['addChannelToProfiles', 'profilesOrSubscriptions'],
  ['removeChannelFromProfiles', 'profilesOrSubscriptions'],
  ['removeProfileFromList', 'profiles'],
  ['upsertProfileToList', 'profilesOrSubscriptions'],
  ['updateProfileDetails', 'profiles'],
  ['addPlaylist', 'playlists'],
  ['addPlaylists', 'playlists'],
  ['addVideo', 'playlists'],
  ['addVideos', 'playlists'],
  ['removeAllPlaylists', 'playlists'],
  ['removeAllVideos', 'playlists'],
  ['removePlaylist', 'playlists'],
  ['removePlaylists', 'playlists'],
  ['removeVideo', 'playlists'],
  ['removeVideos', 'playlists'],
  ['setPlaylistBookmarks', 'playlists'],
  ['setProfilePlaylistBookmarks', 'playlists'],
  ['upsertPlaylistToList', 'playlists'],
  ['applyPlaylistMetadataRepairs', 'playlists'],
  ['upsertToHistoryCache', 'history'],
  ['applyHistorySyncChanges', 'history'],
  ['setHistoryCacheSorted', 'history'],
  ['setHistoryCacheById', 'history'],
  ['setSubscriptionSeenVideos', 'history'],
  ['applySeenMarkChanges', 'history'],
  ['setSubscriptionSeenPosts', 'history'],
  ['setRssFeedSeenItems', 'history'],
  ['removeFromHistoryCacheById', 'history'],
  ['removeMultipleFromHistoryCache', 'history'],
  ['updateRecordWatchProgressInHistoryCache', 'history'],
  ['addWatchTime', 'watchStats'],
  ['setWatchStats', 'watchStats'],
  ['resetWatchStats', 'watchStats'],
  ['upsertSearchHistoryEntryToList', 'searchHistory'],
  ['removeSearchHistoryEntryFromList', 'searchHistory'],
  ['setSearchHistoryEntries', 'searchHistory'],
])

export function isSyncReasonEnabled(settings, reason) {
  switch (reason) {
    case 'subscriptions':
      return settings.syncServerSyncSubscriptions
    case 'playlists':
      return settings.syncServerSyncPlaylists
    case 'history':
    case 'playbackHistory':
      return settings.syncServerSyncHistory
    case 'watchStats':
      return settings.syncServerPrivacyMode === 'enhanced' && settings.syncServerSyncWatchStats
    case 'liveReminders':
      return settings.syncServerPrivacyMode === 'enhanced' && settings.syncServerSyncLiveReminders
    case 'notificationDismissals':
      return settings.syncServerPrivacyMode === 'enhanced' && settings.syncServerSyncNotifications
    case 'searchHistory':
      return settings.syncServerPrivacyMode === 'enhanced' && settings.syncServerSyncSearchHistory && settings.rememberSearchHistory
    case 'commentPins':
      return settings.syncServerPrivacyMode === 'enhanced' && settings.syncServerSyncCommentPins
    case 'profiles':
      return settings.syncServerSyncProfiles
    case 'profilesOrSubscriptions':
      return settings.syncServerSyncProfiles || settings.syncServerSyncSubscriptions
    case 'sessions':
      return settings.syncServerPrivacyMode === 'enhanced' &&
        settings.syncServerSyncSessions
    case 'settings':
      return settings.syncServerPrivacyMode === 'enhanced' &&
        settings.syncServerSyncSettings
    // Channel settings sync in the settings collection.
    case 'subscriptionSettings':
      return settings.syncServerPrivacyMode === 'enhanced' &&
        settings.syncServerSyncSubscriptions
    case 'data':
    case 'automatic':
      return settings.syncServerSyncSubscriptions ||
        settings.syncServerSyncPlaylists ||
        settings.syncServerSyncHistory ||
        (settings.syncServerPrivacyMode === 'enhanced' && settings.syncServerSyncWatchStats) ||
        (settings.syncServerPrivacyMode === 'enhanced' && settings.syncServerSyncLiveReminders) ||
        (settings.syncServerPrivacyMode === 'enhanced' && settings.syncServerSyncNotifications) ||
        (settings.syncServerPrivacyMode === 'enhanced' && settings.syncServerSyncSearchHistory && settings.rememberSearchHistory) ||
        (settings.syncServerPrivacyMode === 'enhanced' && settings.syncServerSyncCommentPins) ||
        settings.syncServerSyncProfiles ||
        (settings.syncServerPrivacyMode === 'enhanced' && (
          settings.syncServerSyncSessions || settings.syncServerSyncSettings
        ))
    default:
      return false
  }
}

export function isRecentSync(lastSyncAt, now = Date.now()) {
  const age = now - lastSyncAt
  return Number.isFinite(lastSyncAt) && lastSyncAt > 0 &&
    age >= 0 && age < AUTO_SYNC_INTERVAL_MS
}
