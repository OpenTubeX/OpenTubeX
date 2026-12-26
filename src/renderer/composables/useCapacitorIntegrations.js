import { nextTick, onBeforeUnmount, watch } from 'vue'
import { App as CapacitorApp } from '@capacitor/app'
import { Browser } from '@capacitor/browser'
import { Capacitor } from '@capacitor/core'
import { AppShortcuts } from '@capawesome/capacitor-app-shortcuts'

import { initializeAndroidBack } from '../helpers/androidBack'
import { initializeAndroidIncomingShare } from '../helpers/androidIncomingShare'
import {
  addAndroidMediaSessionActionListener,
  addAudioOutputLostListener,
  setAndroidMediaButtonsIgnored,
  setAndroidMediaNotificationButtons,
  setAndroidPictureInPictureButtons,
  shouldPauseAndroidPlaybackOnAppStateChange,
} from '../helpers/androidMediaSession'
import { isAndroidLauncherReturnInProgress } from '../helpers/androidUi'
import { setAndroidAppActive, setAndroidAppVisible } from '../helpers/appVisibility.js'
import { createAppShortcuts, getAppShortcutPath } from '../helpers/appShortcuts'
import { capacitorNotificationHistory } from '../helpers/capacitorNotificationHistory'
import { initializeCapacitorPullToRefresh } from '../helpers/capacitorPullToRefresh'
import { shouldOpenExternalMediaUrl } from '../helpers/externalMediaUrlChecks'
import { isTwitchSitePage } from '../../twitchUrls'
import { getHomeWidgetPage } from '../helpers/homeWidgetData'
import { syncHomeWidgets } from '../helpers/homeWidgets'
import { initializeCapacitorLiveReminderActions } from '../helpers/liveReminders'
import { initializeHapticFeedback } from '../helpers/mobileHaptics'
import { openNotificationEntry, showInAppNotification } from '../helpers/notificationHistory'
import { playbackScreenWake } from '../helpers/playbackScreenWake'
import { requestSubscriptionFeedRefresh } from '../helpers/subscriptionFeedRefreshRequest'
import { isSyncServerOidcCallbackUrl } from '../helpers/sync-server-oidc'
import { whenStartupSplashHidden } from '../helpers/startupSplash'
import { openInternalPath, showToast } from '../helpers/utils'
import { supportsYtDlp } from '../helpers/ytDlpCapabilities'
import { tabMediaCoordinator } from '../tabs/TabMediaCoordinator'
import { getLocalNotificationTarget, getNotificationOpenFeedItem, getNotificationOpenLiveStream, getNotificationOpenUrl } from '../../notificationHistory'

/**
 * The mobile apps' native integrations: opened app URLs, notification and home
 * screen widget links, app shortcuts, live reminder and media session actions,
 * the app state, Android's Back button, and, once the startup splash is gone,
 * tab previews, haptics, pull to refresh and incoming shares. Only the
 * Capacitor build calls the functions it returns.
 * @param {object} options
 * @param {import('vuex').Store} options.store
 * @param {(key: string, values?: object) => string} options.t
 * @param {import('vue').Ref<boolean>} options.dataReady
 * @param {import('vue').Ref<boolean>} options.isAnyPromptOpen
 * @param {{ isTabLoading: (tabId: string) => boolean }} options.navigation
 * @param {() => object[]} options.getHiddenTabs tabs that turning tabs off hid
 * @param {import('vue').Ref<object | null>} options.pageSwipe
 * @param {import('vue').Ref<boolean>} options.organizerSwipeActive
 * @param {import('vue').Ref<boolean>} options.organizerPrewarming
 * @param {(href: string, options?: object) => Promise<void>} options.handleYoutubeLink
 * @param {(href: string) => void} options.handleExternalLink
 * @param {(url: string, doCreateNewTab?: boolean) => Promise<unknown>} options.openExternalMedia
 * @param {(text: string) => Promise<void>} options.handleSharedText
 * @param {() => void} options.handleAndroidBack
 * @param {() => object | null} options.getAndroidBackPreview
 * @param {() => boolean} options.shouldInterceptAndroidBack
 */
export function useCapacitorIntegrations({
  store,
  t,
  dataReady,
  isAnyPromptOpen,
  navigation,
  getHiddenTabs,
  pageSwipe,
  organizerSwipeActive,
  organizerPrewarming,
  handleYoutubeLink,
  handleExternalLink,
  openExternalMedia,
  handleSharedText,
  handleAndroidBack,
  getAndroidBackPreview,
  shouldInterceptAndroidBack,
}) {
  let disposed = false
  let removeCapacitorIntegrationListeners = null
  let removeAndroidIncomingShare = null
  let removeShareActions = null
  let capacitorPullToRefreshSetup = null
  let removeCapacitorTabPreviews = null
  let removeCapacitorTabAvatars = null

  async function playDownloadFromHomeWidget(id) {
    const [{ ytDlp }, { playDownloadedFile, refreshDownloadRecords }] = await Promise.all([
      import('../helpers/ytDlp'),
      import('../helpers/downloadPlayback')
    ])
    return playDownloadedFile(id, null, {
      // A download that cannot be looked up is reported like a missing one.
      refreshDownloads: ids => refreshDownloadRecords(ytDlp, store, ids).catch(error => {
        console.error('Failed to read the downloads', error)
        return []
      }),
      playNative: (id, path) => ytDlp.ytDlpPlayDownload(id, path),
      navigate: ({ state, ...route }) => openInternalPath({ ...route, title: state?.tabTitle }),
      // A widget link that launched the app would otherwise show it behind the startup splash.
      fileNotFound: () => whenStartupSplashHidden(() => {
        showToast({ message: t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] })
      }),
    })
  }

  async function registerCapacitorIntegrations(startupTabsReady) {
    const openUrl = async url => {
      if (!url) return
      await startupTabsReady
      // RSS feed items and live streams open their media page, like in the feeds
      const media = getNotificationOpenFeedItem(url) ?? getNotificationOpenLiveStream(url)
      if (media) {
        if (!supportsYtDlp) return
        await store.dispatch('hideSettingsWindow')
        // A cold start presents the new tab only after this setup returns, so do not wait for it
        Promise.resolve(openInternalPath({ path: media.path, query: media.query, doCreateNewTab: true }))
          .catch(error => console.error('Failed to open a notification link', error))
        return
      }
      // Android notifications wrap their link, so it opens in a new tab like the notification list's.
      const notificationUrl = getNotificationOpenUrl(url)
      const doCreateNewTab = notificationUrl != null
      if (doCreateNewTab) url = notificationUrl
      if (isSyncServerOidcCallbackUrl(url)) {
        // The browser stays open over the app on iOS.
        if (Capacitor.getPlatform() === 'ios') Browser.close().catch(() => {})
        store.dispatch('receiveSyncServerOidcCallback', url)
        return
      }
      // The iOS share extension opens the app to run the actions it queued,
      // which the app reads when it becomes active, see appShareActions.
      if (/^opentubex(?:-nightly)?:\/\/share\/?$/.test(url)) return
      const widgetPage = getHomeWidgetPage(url)
      if (widgetPage) {
        if (widgetPage.route?.settings) {
          if (supportsYtDlp) await store.dispatch('showSettingsWindow', widgetPage.route.settings)
          return
        }
        await store.dispatch('hideSettingsWindow')
        if (widgetPage.downloadId !== undefined) {
          if (supportsYtDlp) await playDownloadFromHomeWidget(widgetPage.downloadId)
          return
        }
        if (widgetPage.route) return openInternalPath(widgetPage.route)
        const focusSearch = () => {
          if (document.getElementById('app')?.inert) {
            // The startup splash keeps the app inert until it is hidden.
            document.addEventListener('startup-splash-hidden', focusSearch, { once: true })
          } else {
            window.dispatchEvent(new CustomEvent('opentubex:focus-search'))
          }
        }
        // A cold start opens the URL before the top navigation is mounted, and
        // open prompts make it inert, so its search cannot take focus yet.
        const canFocusSearch = () => dataReady.value && !isAnyPromptOpen.value
        if (canFocusSearch()) {
          focusSearch()
        } else {
          const stop = watch(canFocusSearch, ready => {
            if (!ready) return
            stop()
            // Let the update render and mount the top navigation first.
            nextTick(focusSearch)
          })
        }
        return
      }
      // iOS URL handling can remove the embedded protocol's colon.
      const target = url.replace(/^opentubex(?:-nightly)?:(?:\/\/)?/, '').replace(/^(https?)\/\//, '$1://')
      if (supportsYtDlp && shouldOpenExternalMediaUrl(target, store.getters.getCurrentInvidiousInstanceUrl)) {
        const mediaUrl = new URL(target)
        // Android intent filters cannot require Facebook's video ID query parameter,
        // or tell Twitch's own pages from channels by case or by the shape of a login.
        if (((mediaUrl.hostname === 'facebook.com' || mediaUrl.hostname.endsWith('.facebook.com')) &&
          /^\/watch\/?$/.test(mediaUrl.pathname) && !/^\d+$/.test(mediaUrl.searchParams.get('v') ?? '')) ||
          isTwitchSitePage(target)) {
          return handleExternalLink(target)
        }
        await store.dispatch('hideSettingsWindow')
        const opening = openExternalMedia(target, doCreateNewTab)
        if (!doCreateNewTab) return opening
        // A new tab is presented once it mounts, and on a cold start tabs mount
        // only after this setup returns. Like YouTube links, do not wait for it.
        opening.catch(error => console.error('Failed to open a notification link', error))
        return
      }
      return handleYoutubeLink(target, { doCreateNewTab })
    }
    const backButtonHandlePromise = Capacitor.getPlatform() === 'android'
      ? CapacitorApp.addListener('backButton', handleAndroidBack)
      : Promise.resolve(null)
    const isAndroidPlatform = Capacitor.getPlatform() === 'android'
    // Register independent Capacitor plugin listeners concurrently instead of
    // serializing each bridge round-trip before the first frame renders.
    let launchUrl = null
    let retainedLaunchUrl = null
    let receivedAppState = false
    let backgroundStateTimeout = null
    let appStateVersion = 0

    // The listener also receives the launch URL, which it retains until the app
    // subscribes. Open it once, since notification links open a new tab each time.
    const urlHandlePromise = CapacitorApp.getLaunchUrl().then(result => {
      launchUrl = result?.url
      retainedLaunchUrl = launchUrl
      return CapacitorApp.addListener('appUrlOpen', ({ url }) => {
        if (retainedLaunchUrl && url === retainedLaunchUrl) {
          retainedLaunchUrl = null
          return
        }
        // A link tapped during the setup below replaces the launch URL it opens at
        // its end. Sign-in callbacks are not destinations, so they neither replace
        // the launch URL nor get replaced.
        if (!isSyncServerOidcCallbackUrl(url) && !isSyncServerOidcCallbackUrl(launchUrl)) launchUrl = null
        retainedLaunchUrl = null
        openUrl(url).catch(error => console.error('Failed to open an app link', error))
      })
    })

    const [
      backButtonHandle,
      removeAndroidBack,
      urlHandle,
      shortcutHandle,
      removeReminderActions,
      removeMediaActions,
      removeAudioOutputLost,
      appStateHandle,
      appState,
    ] = await Promise.all([
      backButtonHandlePromise,
      isAndroidPlatform
        ? initializeAndroidBack({
            back: handleAndroidBack,
            getPreview: getAndroidBackPreview,
            shouldIntercept: shouldInterceptAndroidBack
          }).catch(error => {
            console.error('Unable to enable predictive back', error)
            return null
          })
        : Promise.resolve(null),
      urlHandlePromise,
      AppShortcuts.addListener('click', async ({ shortcutId }) => {
        // A shortcut that launched the app arrives before the saved tabs are
        // restored, which would replace the page it opens.
        await startupTabsReady
        if (shortcutId === 'downloads') {
          await store.dispatch('showSettingsWindow', 'downloads')
          return
        }
        const path = getAppShortcutPath(shortcutId)
        if (!path) return
        if (shortcutId === 'refreshSubscriptions') requestSubscriptionFeedRefresh()
        await store.dispatch('hideSettingsWindow')
        await openInternalPath({ path })
      }),
      initializeCapacitorLiveReminderActions(async (videoId) => {
        await startupTabsReady
        handleYoutubeLink(`https://www.youtube.com/watch?v=${videoId}`, { doCreateNewTab: true })
      }, showInAppNotification, async ({ actionId, notification }) => {
        // The notifications that iOS shows for Twitch broadcasts, comments, and RSS feed items
        const target = getLocalNotificationTarget(notification?.extra)
        if (!target) return
        capacitorNotificationHistory.markTargetsRead([target])
        if (actionId === 'dismiss') return
        await startupTabsReady
        openNotificationEntry({ ...target, read: true })
      }),
      addAndroidMediaSessionActionListener(({ action, ...details }) => {
        tabMediaCoordinator.dispatchAction(action, details)
      }),
      addAudioOutputLostListener(() => {
        if (store.getters.getPauseWhenHeadphonesDisconnect) tabMediaCoordinator.pauseAll()
      }),
      CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isAndroidPlatform) setAndroidAppActive(isActive)
        receivedAppState = true
        appStateVersion += 1
        const version = appStateVersion
        playbackScreenWake?.setAppActive(isActive)
        clearTimeout(backgroundStateTimeout)
        if (isAndroidPlatform && !isActive) {
          // The launcher briefly stops the PiP Activity while returning to its
          // existing task. Do not hide or pause playback for that handoff.
          const checkBackgroundState = async () => {
            if (await isAndroidLauncherReturnInProgress()) {
              if (version === appStateVersion) {
                backgroundStateTimeout = setTimeout(checkBackgroundState, 10_000)
              }
              return
            }
            const state = await CapacitorApp.getState().catch(() => ({ isActive: false }))
            if (version !== appStateVersion || state.isActive) return
            setAndroidAppVisible(false)
            if (shouldPauseAndroidPlaybackOnAppStateChange(
              false,
              store.getters.getContinuePlaybackWhenScreenIsLocked
            )) tabMediaCoordinator.pauseAll()
          }
          backgroundStateTimeout = setTimeout(checkBackgroundState, 250)
          return
        }
        setAndroidAppVisible(isActive)
        if (shouldPauseAndroidPlaybackOnAppStateChange(
          isActive,
          store.getters.getContinuePlaybackWhenScreenIsLocked
        )) tabMediaCoordinator.pauseAll()
      }),
      urlHandlePromise.then(() => CapacitorApp.getState().catch(() => ({ isActive: true }))),
    ])

    let disposed = false
    let stopShortcutUpdates = () => {}
    let stopHomeWidgetUpdates = () => {}
    let stopMediaButtonSetting = () => {}
    let stopNotificationButtonSetting = () => {}
    let stopPictureInPictureButtonSetting = () => {}
    whenStartupSplashHidden(() => {
      if (disposed) return
      // Watch the labels rather than the locale: its messages can change
      // without it, such as when AI translation completions are toggled.
      stopShortcutUpdates = watch([
        () => t('Feed.Refresh Feed', { subscriptionName: t('Subscriptions.Subscriptions') }),
        () => t('Playlists'),
        () => t('History.History'),
        () => t('Settings.Download Settings.Download Settings'),
      ], ([refreshSubscriptions, userplaylists, history, downloads]) => {
        const shortcuts = createAppShortcuts({ refreshSubscriptions, userplaylists, history, downloads })
        AppShortcuts.set({ shortcuts: supportsYtDlp ? shortcuts : shortcuts.filter(shortcut => shortcut.id !== 'downloads') }).catch(error => console.error('Failed to update app shortcuts', error))
      }, { immediate: true })
      stopHomeWidgetUpdates = syncHomeWidgets(store, watch)
      stopMediaButtonSetting = watch(
        () => store.getters.getIgnoreHeadphoneControls,
        setAndroidMediaButtonsIgnored,
        { immediate: true }
      )
      stopNotificationButtonSetting = watch(
        () => store.getters.getMediaNotificationButtons,
        setAndroidMediaNotificationButtons,
        { immediate: true }
      )
      stopPictureInPictureButtonSetting = watch(
        () => store.getters.getPictureInPictureButtons,
        setAndroidPictureInPictureButtons,
        { immediate: true }
      )
    })
    const handleTaskRemoved = () => tabMediaCoordinator.pauseAll()
    window.addEventListener('opentubex:android-task-removed', handleTaskRemoved)
    if (!receivedAppState) {
      if (isAndroidPlatform) setAndroidAppActive(appState.isActive)
      playbackScreenWake?.setAppActive(appState.isActive)
      setAndroidAppVisible(appState.isActive)
    }
    retainedLaunchUrl = null
    // Startup waits for the launch link, so a link that cannot open must not keep the app from showing.
    if (launchUrl) await openUrl(launchUrl).catch(error => console.error('Failed to open the launch link', error))

    return () => {
      disposed = true
      clearTimeout(backgroundStateTimeout)
      stopShortcutUpdates()
      stopHomeWidgetUpdates()
      shortcutHandle.remove()
      backButtonHandle?.remove()
      removeAndroidBack?.()
      urlHandle.remove()
      appStateHandle.remove()
      window.removeEventListener('opentubex:android-task-removed', handleTaskRemoved)
      playbackScreenWake?.setAppActive(false)
      setAndroidAppActive(null)
      setAndroidAppVisible(null)
      removeReminderActions()
      removeMediaActions()
      removeAudioOutputLost()
      stopMediaButtonSetting()
      stopNotificationButtonSetting()
      stopPictureInPictureButtonSetting()
    }
  }

  /**
   * Registers the native listeners and opens the launch URL. Startup calls it
   * right away, so their bridge round-trips overlap with settings and tabs
   * initialization.
   * @param {Promise<void>} startupTabsReady resolves once the saved tabs are restored
   */
  async function enableCapacitorIntegrations(startupTabsReady) {
    const cleanup = await registerCapacitorIntegrations(startupTabsReady)
    if (disposed) cleanup()
    else removeCapacitorIntegrationListeners = cleanup
  }

  /**
   * Starts the integrations that the first screen does not need, once the
   * startup splash has uncovered the app.
   * @param {Promise<void>} tabsReady resolves once the saved tabs are restored
   */
  async function startDeferredCapacitorIntegrations(tabsReady) {
    Promise.all([
      import('../tabs/capacitorTabPreviews'),
      import('../tabs/capacitorTabAvatars')
    ]).then(([{ initializeCapacitorTabPreviews }, { initializeCapacitorTabAvatars }]) => {
      if (disposed) return
      removeCapacitorTabPreviews = initializeCapacitorTabPreviews(store, { pageSwipe, organizerSwipeActive, organizerPrewarming }, tabsReady, navigation, getHiddenTabs)
      removeCapacitorTabAvatars = initializeCapacitorTabAvatars(store, tabsReady, getHiddenTabs)
    }).catch(error => console.error('Failed to initialize mobile tab previews', error))
    initializeHapticFeedback(store)
    capacitorPullToRefreshSetup = initializeCapacitorPullToRefresh()
      .catch(error => console.error('Failed to initialize pull to refresh', error))
    store.dispatch('loadAndroidProxySettings').catch(error => {
      console.error('Failed to read the proxy settings', error)
      showToast({
        message: t('Settings.Proxy Settings["Error getting network information. Is your proxy configured properly?"]'),
        icon: ['fas', 'circle-exclamation'],
      })
    })
    try {
      const removeIncomingShare = await initializeAndroidIncomingShare(handleSharedText)
      if (disposed) {
        removeIncomingShare?.()
        return
      }
      removeAndroidIncomingShare = removeIncomingShare
      // Loaded later, as it includes the link parsers and the playlist and download code.
      const removeActions = await import('../helpers/appShareActions').then(({ initializeAppShareActions }) => initializeAppShareActions(handleSharedText))
      if (disposed) removeActions?.()
      else removeShareActions = removeActions
    } catch (error) {
      console.error('Failed to initialize incoming shares', error)
    }
  }

  onBeforeUnmount(() => {
    disposed = true
    removeCapacitorTabPreviews?.()
    removeCapacitorTabAvatars?.()
    removeCapacitorIntegrationListeners?.()
    removeAndroidIncomingShare?.()
    removeShareActions?.()
    capacitorPullToRefreshSetup?.then(remove => remove?.())
  })

  return {
    enableCapacitorIntegrations,
    startDeferredCapacitorIntegrations,
  }
}
