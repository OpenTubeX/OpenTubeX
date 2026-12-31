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

  /** @type {(() => void)[]} */
  const stopServices = []
  let subscriptionAutoRefreshPromise = null
  function startSubscriptionAutoRefresh() {
    if (subscriptionAutoRefreshPromise || disposed) return subscriptionAutoRefreshPromise
    subscriptionAutoRefreshPromise = import('./useSubscriptionAutoRefresh')
      .then(async ({ useSubscriptionAutoRefresh }) => {
        if (disposed) return
        const scope = effectScope()
        const { start, listenForNativeCancellation, stop } = scope.run(() => useSubscriptionAutoRefresh({ dataReady, t }))
        stopServices.push(stop, () => scope.stop())
        start()
        if (isCapacitor) {
          await listenForNativeCancellation()
        }
      })
      .catch(error => console.error('Failed to start subscription auto refresh', error))
    return subscriptionAutoRefreshPromise
  }

  /**
   * @param {string} name names the service in the log when it fails
   * @param {() => Promise<() => () => void>} load resolves to a function that starts the service and returns one that stops it
   */
  function startService(name, load) {
    load()
      .then(start => {
        if (disposed) return
        const scope = effectScope()
        stopServices.push(scope.run(start), () => scope.stop())
      })
      .catch(error => console.error(`Failed to start ${name}`, error))
  }

  /** @param {(ready: typeof dataReady) => { start: () => void, stop: () => void }} useCheck */
  function startCheck(useCheck) {
    const { start, stop } = useCheck(dataReady)
    start()
    return stop
  }

  // Runs once, when the followed channels and the notification settings have loaded
  function startBackgroundMonitors() {
    if (disposed) return
    startService('RSS feed auto refresh', async () => {
      const { useRssFeedAutoRefresh } = await import('./useRssFeedAutoRefresh')
      return () => startCheck(useRssFeedAutoRefresh)
    })
    startService('platform feed auto refresh', async () => {
      const { usePlatformFeedAutoRefresh } = await import('./usePlatformFeedAutoRefresh')
      return () => startCheck(usePlatformFeedAutoRefresh)
    })
    startService('the source playlist checks', async () => {
      const { usePlaylistSourceChecks } = await import('./usePlaylistSourceChecks')
      return () => startCheck(usePlaylistSourceChecks)
    })
    // Notifies about channels that stopped uploading, see helpers/inactiveChannelNotifications.js
    startService('inactive channel notifications', async () => (await import('../helpers/inactiveChannelNotifications')).startInactiveChannelNotifications)
    startService('live notifications', async () => (await import('../helpers/platformLiveNotifications')).startPlatformLiveNotifications)
    // Indexes the subscribed channels while the setting is on, see helpers/channelIndexCrawler.js
    startService('the channel indexer', async () => {
      const { startChannelIndexCrawler } = await import('../helpers/channelIndexCrawler')
      return () => startChannelIndexCrawler(store)
    })
    if (process.env.IS_ELECTRON) {
      // Checks the videos that disappeared from subscription feeds, see the main process' removedVideos.js
      startService('removed video checks', async () => (await import('../helpers/removedVideos')).startRemovedVideoChecks)
      startService('system notification actions', async () => (await import('../helpers/systemNotificationActions')).startSystemNotificationActions)
    }
    stopServices.push(startAndroidNotificationSuppressions())
    if (supportsNotificationHistory) {
      startService('comment reply notifications', async () => (await import('../helpers/commentReplyNotifications')).startCommentReplyNotifications)
    }
  }

  onBeforeUnmount(() => {
    disposed = true
    for (const stop of stopServices) stop()
  })

  return {
    startLibraryServices,
    startSubscriptionAutoRefresh,
    startBackgroundMonitors,
  }
}
