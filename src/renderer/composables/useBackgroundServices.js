import { effectScope, onBeforeUnmount } from 'vue'

import { startAndroidNotificationSuppressions } from '../helpers/androidNotificationSuppressions'
import { supportsNotificationHistory } from '../helpers/notificationHistory'
import { supportsYouTubeAccount } from '../helpers/youtube-account-state'
import { supportsYtDlp } from '../helpers/ytDlpCapabilities'

/**
 * The services that keep the library current once startup has read it: syncs
 * with other windows, the sync server and accounts, the feed auto refreshes,
 * the checks of source playlists, and the monitors that notify about new and removed content.
 * @param {object} options
 * @param {import('vuex').Store} options.store
 * @param {import('vue').Ref<boolean>} options.dataReady
 * @param {(key: string, values?: object, plural?: number) => string} options.t
 */
export function useBackgroundServices({ store, dataReady, t }) {
  const isCapacitor = process.env.IS_CAPACITOR
  let disposed = false

  // Syncs with other windows, the sync server, and accounts once the library is read.
  function startLibraryServices() {
    if (disposed) return
    if (process.env.IS_ELECTRON) {
      store.dispatch('setupListenersToSyncWindows')
    }
    store.dispatch('initializeSyncServer').catch(error => {
      console.error('Initial sync server sync failed', error)
    })
    if (supportsYouTubeAccount) {
      import('../helpers/youtube-sync')
        .then(({ startYouTubeSync }) => { if (!disposed) startYouTubeSync() })
        .catch(error => console.error('Failed to start YouTube sync', error))
    }
    if (supportsYtDlp) {
      import('../helpers/twitchFollowSync')
        .then(({ startTwitchFollowSync }) => { if (!disposed) startTwitchFollowSync() })
        .catch(error => console.error('Failed to start Twitch sync', error))
      import('../helpers/odyseeFollowSync')
        .then(({ startOdyseeFollowSync }) => { if (!disposed) startOdyseeFollowSync() })
        .catch(error => console.error('Failed to start Odysee sync', error))
    }
  }

  let subscriptionAutoRefresh = null
  let subscriptionAutoRefreshScope = null
  let subscriptionAutoRefreshPromise = null
  function startSubscriptionAutoRefresh() {
    if (subscriptionAutoRefreshPromise || disposed) return subscriptionAutoRefreshPromise
    subscriptionAutoRefreshPromise = import('./useSubscriptionAutoRefresh')
      .then(async ({ useSubscriptionAutoRefresh }) => {
        if (disposed) return
        subscriptionAutoRefreshScope = effectScope()
        subscriptionAutoRefresh = subscriptionAutoRefreshScope.run(() => useSubscriptionAutoRefresh({ dataReady, t }))
        subscriptionAutoRefresh.start()
        if (isCapacitor) {
          await subscriptionAutoRefresh.listenForNativeCancellation()
        }
      })
      .catch(error => console.error('Failed to start subscription auto refresh', error))
    return subscriptionAutoRefreshPromise
  }
  let rssFeedAutoRefresh = null
  let rssFeedAutoRefreshScope = null
  let platformFeedAutoRefresh = null
  let platformFeedAutoRefreshScope = null
  let playlistSourceChecks = null
  let playlistSourceChecksScope = null
  // Starts once the followed channels and the notification settings have loaded
  let stopPlatformLiveNotifications = null
  let stopCommentReplyNotifications = null
  let commentReplyNotificationsLoading = false
  let stopAndroidNotificationSuppressions = null
  let stopRemovedVideoChecks = null
  let stopChannelIndexCrawler = null
  let stopInactiveChannelNotifications = null
  function startBackgroundMonitors() {
    if (disposed) return
    if (rssFeedAutoRefresh === null) {
      rssFeedAutoRefresh = { stop: () => {} }
      import('./useRssFeedAutoRefresh')
        .then(({ useRssFeedAutoRefresh }) => {
          if (disposed) return
          rssFeedAutoRefreshScope = effectScope()
          rssFeedAutoRefresh = rssFeedAutoRefreshScope.run(() => useRssFeedAutoRefresh(dataReady))
          rssFeedAutoRefresh.start()
        })
        .catch(error => console.error('Failed to start RSS feed auto refresh', error))
    }
    if (platformFeedAutoRefresh === null) {
      platformFeedAutoRefresh = { stop: () => {} }
      import('./usePlatformFeedAutoRefresh')
        .then(({ usePlatformFeedAutoRefresh }) => {
          if (disposed) return
          platformFeedAutoRefreshScope = effectScope()
          platformFeedAutoRefresh = platformFeedAutoRefreshScope.run(() => usePlatformFeedAutoRefresh(dataReady))
          platformFeedAutoRefresh.start()
        })
        .catch(error => console.error('Failed to start platform feed auto refresh', error))
    }
    if (playlistSourceChecks === null) {
      playlistSourceChecks = { stop: () => {} }
      import('./usePlaylistSourceChecks')
        .then(({ usePlaylistSourceChecks }) => {
          if (disposed) return
          playlistSourceChecksScope = effectScope()
          playlistSourceChecks = playlistSourceChecksScope.run(() => usePlaylistSourceChecks(dataReady))
          playlistSourceChecks.start()
        })
        .catch(error => console.error('Failed to start the source playlist checks', error))
    }
    if (stopInactiveChannelNotifications === null) {
      // Notifies about channels that stopped uploading, see helpers/inactiveChannelNotifications.js
      stopInactiveChannelNotifications = () => {}
      import('../helpers/inactiveChannelNotifications')
        .then(({ startInactiveChannelNotifications }) => {
          if (!disposed) stopInactiveChannelNotifications = startInactiveChannelNotifications()
        })
        .catch(error => console.error('Failed to start inactive channel notifications', error))
    }
    if (stopPlatformLiveNotifications === null) {
      stopPlatformLiveNotifications = () => {}
      import('../helpers/platformLiveNotifications')
        .then(({ startPlatformLiveNotifications }) => {
          if (!disposed) stopPlatformLiveNotifications = startPlatformLiveNotifications()
        })
        .catch(error => console.error('Failed to start live notifications', error))
    }
    if (stopChannelIndexCrawler === null) {
      // Indexes the subscribed channels while the setting is on, see helpers/channelIndexCrawler.js
      stopChannelIndexCrawler = () => {}
      import('../helpers/channelIndexCrawler')
        .then(({ startChannelIndexCrawler }) => {
          if (!disposed) stopChannelIndexCrawler = startChannelIndexCrawler(store)
        })
        .catch(error => console.error('Failed to start the channel indexer', error))
    }
    if (process.env.IS_ELECTRON && stopRemovedVideoChecks === null) {
      // Checks the videos that disappeared from subscription feeds, see the main process' removedVideos.js
      stopRemovedVideoChecks = () => {}
      import('../helpers/removedVideos')
        .then(({ startRemovedVideoChecks }) => {
          if (!disposed) stopRemovedVideoChecks = startRemovedVideoChecks()
        })
        .catch(error => console.error('Failed to start removed video checks', error))
    }
    if (stopAndroidNotificationSuppressions === null) {
      stopAndroidNotificationSuppressions = startAndroidNotificationSuppressions()
    }
    if (supportsNotificationHistory && stopCommentReplyNotifications === null && !commentReplyNotificationsLoading) {
      commentReplyNotificationsLoading = true
      import('../helpers/commentReplyNotifications')
        .then(({ startCommentReplyNotifications }) => {
          if (disposed) return
          stopCommentReplyNotifications = startCommentReplyNotifications()
        })
        .catch(error => {
          commentReplyNotificationsLoading = false
          console.error('Failed to start comment reply notifications', error)
        })
    }
  }

  onBeforeUnmount(() => {
    disposed = true
    subscriptionAutoRefresh?.stop()
    subscriptionAutoRefreshScope?.stop()
    rssFeedAutoRefresh?.stop()
    rssFeedAutoRefreshScope?.stop()
    platformFeedAutoRefresh?.stop()
    platformFeedAutoRefreshScope?.stop()
    playlistSourceChecks?.stop()
    playlistSourceChecksScope?.stop()
    stopPlatformLiveNotifications?.()
    stopRemovedVideoChecks?.()
    stopChannelIndexCrawler?.()
    stopInactiveChannelNotifications?.()
    stopCommentReplyNotifications?.()
    stopAndroidNotificationSuppressions?.()
  })

  return {
    startLibraryServices,
    startSubscriptionAutoRefresh,
    startBackgroundMonitors,
  }
}
