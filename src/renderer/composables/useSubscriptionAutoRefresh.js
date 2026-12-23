import { computed, watch } from 'vue'
import store from '../store/index'
import i18n from '../i18n/index'
import { resolveContentLanguage } from '../helpers/content-language'
import { withYouTubeTextLanguage } from '../helpers/youtube-text'
import { isAppHidden } from '../helpers/appVisibility.js'
import { supportsYtDlp } from '../helpers/ytDlpCapabilities'
import { NO_MEDIA_TEMPLATE, parseAutomaticDownloadRules } from '../helpers/automaticDownloadRules'
import { automaticThumbnailSavingEnabled, getThumbnailBaseUrl } from '../helpers/thumbnailSaving'
import { importLegacyThumbnailRecord } from '../helpers/androidStorage'
import { DEFAULT_THUMBNAIL_FILENAME_PATTERN } from '../helpers/thumbnailFileName'
import { getInvidiousApiErrorMessage, showApiErrorToast, showToast } from '../helpers/utils'
import { openNotificationSettings } from '../helpers/capacitorUi'
import {
  acknowledgeAndroidSubscriptionRefreshResults,
  addAndroidSubscriptionRefreshCancelledListener,
  configureAndroidSubscriptionRefresh,
  getAndroidSubscriptionRefreshPayloadUrl,
  getAndroidSubscriptionRefreshState,
  getNextAndroidSubscriptionRefreshResults,
  requestAndroidSubscriptionRefreshNotificationPermission,
  startAndroidSubscriptionRefresh,
  updateAndroidSubscriptionRefresh
} from '../helpers/androidSubscriptionRefresh'
import { configureUploadNotifications } from '../helpers/uploadNotifications'
import { getNotificationThumbnailUrl } from '../helpers/notificationHistory'
import { createUploadNotificationConfiguration } from '../../newUploadNotifications'
import { showsSystemNotifications } from '../../notificationModes'
import { parseTimeOfDay } from '../helpers/digitalWellbeing'
import {
  AndroidSubscriptionRefreshIncompleteError,
  AndroidSubscriptionRefreshPayloadError,
  createAndroidSubscriptionRefreshConfiguration,
  createSubscriptionRefreshStartGuard,
  importAndroidSubscriptionRefreshChannelResults,
  normalizeAndroidSubscriptionRefreshPayload,
  processAndroidSubscriptionRefreshChannelResult
} from '../helpers/androidSubscriptionRefreshData'
import { hasConfiguredRestrictedPlaybackAuthentication, shouldHideMembersOnlyContent } from '../helpers/restricted-playback'
import { normalizeLocalSubscriptionFeed } from '../helpers/api/local'
import { readAndroidSubscriptionRefreshPayload } from '../helpers/androidSubscriptionRefreshPayload'
import { invidiousGetVideoInformation, normalizeInvidiousSubscriptionFeed } from '../helpers/api/invidious'
import { fillYatteeShortDates } from '../helpers/api/yattee'
import { formatRequestDiagnostic } from '../helpers/api/requestDiagnostics'
import { reconcileFetchedSubscriptionEntries } from '../helpers/subscription-entries'
import { parseSubscriptionRss } from '../helpers/api/feed-rss'
import { runBackgroundJob } from '../helpers/background-jobs'
import { afterPageGestures, isPageGestureActive, waitForPageGestures } from '../helpers/pageGestures'
import { cancelRssFeedsRefresh } from '../helpers/rssFeeds'
import { clearSubscriptionChannelErrors, setSubscriptionChannelError } from '../helpers/subscriptionRefreshErrors'
import {
  enrichSubscriptionRssEntries,
  enrichScrapedPublicationDates,
  enrichSubscriptionShortDates,
  cancelSubscriptionRefresh,
  holdsSubscriptionRefreshLock,
  notifyNewSubscriptionChannelErrors,
  notifySubscriptionChannelRefreshed,
  refreshSubscriptionLiveFromRemote,
  refreshSubscriptionPostsFromRemote,
  refreshSubscriptionShortsFromRemote,
  refreshSubscriptionVideosFromRemote,
  SUBSCRIPTION_REFRESH_CANCEL_STORAGE_KEY,
  SUBSCRIPTION_REFRESH_CANCELLED_EVENT,
  SUBSCRIPTION_REFRESH_COMPLETED_EVENT,
  SUBSCRIPTION_REFRESH_FINISHED_EVENT,
  SUBSCRIPTION_REFRESH_LOCK_NAME,
  SUBSCRIPTION_REFRESH_PROGRESS_EVENT,
  SUBSCRIPTION_REFRESH_STARTED_EVENT
} from '../helpers/subscriptions'

const isElectron = process.env.IS_ELECTRON
const isCapacitor = process.env.IS_CAPACITOR

const SUBSCRIPTION_AUTO_REFRESH_FAILURE_RETRY_INTERVAL = 60 * 1000
const SUBSCRIPTION_AUTO_REFRESH_LOCK_RETRY_INTERVAL = 1000
const LEGACY_SUBSCRIPTION_AUTO_REFRESH_STORAGE_KEY_PREFIX = 'opentubex.subscriptionAutoRefresh.'
const SUBSCRIPTION_AUTO_REFRESH_COMPLETION_STORAGE_KEY_PREFIX = 'opentubex.subscriptionAutoRefresh.completed.'
const SUBSCRIPTION_AUTO_REFRESH_DEADLINE_STORAGE_KEY_PREFIX = 'opentubex.subscriptionAutoRefresh.deadline.'
const SUBSCRIPTION_AUTO_REFRESH_PROGRESS_STORAGE_KEY = 'opentubex.subscriptionAutoRefresh.inProgress'
const subscriptionAutoRefreshTabs = ['videos', 'shorts', 'live', 'posts']

/**
 * Refreshes the subscription feeds on their configured intervals while the
 * app is open, configures and imports the refreshes that the desktop main
 * process or the Android worker run while it is closed, and shares refresh
 * progress and deadlines between windows and tabs.
 *
 * It owns its timers, its listeners and its localStorage keys. Call `start`
 * once the app can handle refresh events, `listenForNativeCancellation` in the
 * mobile app once the library has loaded, and `stop` when the app unmounts.
 * @param {object} options
 * @param {import('vue').Ref<boolean>} options.dataReady Whether settings and the library have loaded
 * @param {(key: string, values?: object) => string} options.t
 */
export function useSubscriptionAutoRefresh({ dataReady, t }) {
  const subscriptionAutoRefreshTimers = {
    videos: null,
    shorts: null,
    live: null,
    posts: null
  }
  let removeSubscriptionAutoRefreshActiveChangedListener = null
  let removeSubscriptionAutoRefreshCancelListener = null
  let removeSubscriptionAutoRefreshStateChangedListener = null
  let removeBackgroundResultsAvailableListener = null
  let removeAndroidSubscriptionRefreshCancelledListener = null
  let androidSubscriptionRefreshStateTimer = null
  let androidExternalRefreshProgress = null
  let androidExternalRefreshReloadTime = null
  let androidSubscriptionRefreshStateVersion = 0
  const pendingSubscriptionAutoRefreshes = []
  const pendingSubscriptionAutoRefreshKeys = new Set()
  const cancelledSubscriptionAutoRefreshKeys = new Set()
  let processingSubscriptionAutoRefreshes = false
  const subscriptionRefreshStartGuard = createSubscriptionRefreshStartGuard()
  let androidSubscriptionRefreshNotificationWarningShown = false
  let reconcilingAndroidSubscriptionRefreshResults = null
  let activeProgressStorageState = null
  let lastProgressStorageWriteAt = 0
  let pendingGestureProgress = null
  let gestureProgressFlushScheduled = false

  /** @type {import('vue').ComputedRef<string>} */
  const subscriptionFeedAutoRefreshInterval = computed(() => store.getters.getSubscriptionFeedAutoRefreshInterval)

  /** @type {import('vue').ComputedRef<string>} */
  const subscriptionShortsAutoRefreshInterval = computed(() => store.getters.getSubscriptionShortsAutoRefreshInterval)

  /** @type {import('vue').ComputedRef<string>} */
  const subscriptionLiveAutoRefreshInterval = computed(() => store.getters.getSubscriptionLiveAutoRefreshInterval)

  /** @type {import('vue').ComputedRef<string>} */
  const subscriptionPostsAutoRefreshInterval = computed(() => store.getters.getSubscriptionPostsAutoRefreshInterval)

  /** @type {import('vue').ComputedRef<boolean>} */
  const enableClosedAppSubscriptionRefresh = computed(() => store.getters.getEnableClosedAppSubscriptionRefresh)

  /** @type {import('vue').ComputedRef<string | null>} */
  const activeSubscriptionProfileId = computed(() => store.getters.getActiveProfile?._id ?? null)

  /** @type {import('vue').ComputedRef<boolean>} */
  const hideSubscriptionsVideos = computed(() => store.getters.getHideSubscriptionsVideos)

  /** @type {import('vue').ComputedRef<boolean>} */
  const hideSubscriptionsShorts = computed(() => store.getters.getHideSubscriptionsShorts)

  /** @type {import('vue').ComputedRef<boolean>} */
  const hideSubscriptionsLive = computed(() => store.getters.getHideLiveStreams || store.getters.getHideSubscriptionsLive)

  /** @type {import('vue').ComputedRef<boolean>} */
  const hideSubscriptionsPosts = computed(() => store.getters.getHideSubscriptionsCommunity || store.getters.getUseRssFeeds)

  const hiddenSubscriptionFeedTypes = computed(() => [
    ...(hideSubscriptionsVideos.value ? ['videos'] : []),
    ...(hideSubscriptionsShorts.value ? ['shorts'] : []),
    ...(hideSubscriptionsLive.value ? ['live'] : []),
    ...(hideSubscriptionsPosts.value ? ['posts'] : [])
  ])

  const subscriptionCacheReady = computed(() => store.getters.getSubscriptionCacheReady)

  watch([dataReady, activeSubscriptionProfileId], ([ready, profileId]) => {
    clearSubscriptionFeedAutoRefreshTimer()
    if (ready && profileId) {
      migrateLegacySubscriptionAutoRefreshDeadlines()
      synchronizeSubscriptionAutoRefreshProfile(profileId)
    }
  }, { immediate: true })

  watch([subscriptionFeedAutoRefreshInterval, hideSubscriptionsVideos], () => {
    resetSubscriptionTabAutoRefreshForAllProfiles('videos')
  })

  watch([subscriptionShortsAutoRefreshInterval, hideSubscriptionsShorts], () => {
    resetSubscriptionTabAutoRefreshForAllProfiles('shorts')
  })

  watch([subscriptionLiveAutoRefreshInterval, hideSubscriptionsLive], () => {
    resetSubscriptionTabAutoRefreshForAllProfiles('live')
  })

  watch([subscriptionPostsAutoRefreshInterval, hideSubscriptionsPosts], () => {
    resetSubscriptionTabAutoRefreshForAllProfiles('posts')
  })

  const androidSubscriptionRefreshConfiguration = computed(() => {
    if (process.env.IS_IOS || (!isCapacitor && !isElectron) || !dataReady.value) return null

    const downloadsMedia = supportsYtDlp && store.getters.getEnableDownloads
    const savesThumbnails = automaticThumbnailSavingEnabled()
    return createAndroidSubscriptionRefreshConfiguration({
      profiles: store.getters.getProfileList,
      automaticDownloadRules: Object.fromEntries(Object.entries(parseAutomaticDownloadRules(store.getters.getYtDlpAutomaticDownloadRules))
        .filter(([, rule]) => (downloadsMedia && rule?.template !== NO_MEDIA_TEMPLATE) || (savesThumbnails && rule?.saveThumbnail === true))),
      thumbnails: savesThumbnails
        ? {
            folder: store.getters.getThumbnailFolderPath,
            pattern: store.getters.getThumbnailFilenamePattern || DEFAULT_THUMBNAIL_FILENAME_PATTERN,
            baseUrl: getThumbnailBaseUrl()
          }
        : null,
      closedAppRefreshEnabled: enableClosedAppSubscriptionRefresh.value,
      backend: store.getters.getBackendPreference,
      useRss: store.getters.getUseRssFeeds,
      fallback: store.getters.getBackendFallback,
      region: store.getters.getRegion,
      language: resolveContentLanguage(store.getters.getContentLanguage, i18n.global.locale.value),
      intervals: {
        videos: subscriptionFeedAutoRefreshInterval.value,
        shorts: subscriptionShortsAutoRefreshInterval.value,
        live: subscriptionLiveAutoRefreshInterval.value,
        posts: subscriptionPostsAutoRefreshInterval.value
      },
      // Yattee servers have no posts, so only the local API fallback can refresh them
      hiddenFeedTypes: store.getters.getBackendPreference === 'yattee' && !store.getters.getBackendFallback
        ? [...new Set([...hiddenSubscriptionFeedTypes.value, 'posts'])]
        : hiddenSubscriptionFeedTypes.value,
      instanceUrl: store.getters.getApiServerUrl,
      authorization: store.getters.getApiServerAuthorization,
      titles: Object.fromEntries(subscriptionAutoRefreshTabs.map(tab => [
        tab,
        getSubscriptionRefreshNotificationTitle(tab)
      ])),
      cancelLabel: t('Feed.Cancel Refresh')
    })
  })

  // Both configurations are rebuilt from every subscription whenever a profile
  // changes, such as after each feed refresh. Only send ones that differ.
  let configuredBackground = null
  // Tells the latest configuration from older ones that are still being sent
  let backgroundGeneration = 0
  watch(androidSubscriptionRefreshConfiguration, async configuration => {
    if (configuration === null) return
    const fingerprint = JSON.stringify([configuration, enableClosedAppSubscriptionRefresh.value])
    if (fingerprint === configuredBackground) return
    configuredBackground = fingerprint
    const generation = ++backgroundGeneration
    try {
      if (isElectron) {
        await window.ftElectron.subscriptionAutoRefresh.configureBackground({
          ...configuration, enabled: enableClosedAppSubscriptionRefresh.value
        })
        return
      }
      // Closed-app refreshes skip the thumbnails that earlier builds saved, so they save
      // none until those are imported, which the next configuration tries again.
      const imported = !configuration.thumbnails || await importLegacyThumbnailRecord()
      // A newer configuration may have been sent while this one waited.
      if (generation !== backgroundGeneration) return
      if (!imported) configuredBackground = null
      await configureAndroidSubscriptionRefresh(imported ? configuration : { ...configuration, thumbnails: null })
      if (Object.values(configuration.intervals).some(interval => interval > 0)) {
        const denied = await requestAndroidSubscriptionRefreshNotificationPermission()
        if (denied) showAndroidSubscriptionRefreshNotificationWarning()
      }
    } catch (error) {
      // Retried with the next change, unless a newer configuration replaced it
      if (generation === backgroundGeneration) configuredBackground = null
      console.error('Failed to configure closed-app subscription refreshes', error)
    }
  }, { immediate: true })

  const uploadNotificationConfiguration = computed(() => {
    if (process.env.IS_IOS || (!isCapacitor && !isElectron) || !dataReady.value) return null

    return createUploadNotificationConfiguration({
      enabled: store.getters.getEnableUploadNotifications && store.getters.getNotificationMode !== 'off',
      mode: store.getters.getNotificationMode,
      thumbnailUrl: getNotificationThumbnailUrl('{id}'),
      subscriptions: store.getters.getAllRootSubscriptions,
      hiddenFeedTypes: hiddenSubscriptionFeedTypes.value,
      showMembersOnly: hasConfiguredRestrictedPlaybackAuthentication(store.getters),
      quietHours: store.getters.getBedtimeSilenceNotifications
        ? { start: parseTimeOfDay(store.getters.getBedtimeStart), end: parseTimeOfDay(store.getters.getBedtimeEnd) }
        : null,
      originalTitles: store.getters.getAvoidTranslation === 'entire_app',
      // Other types use just the channel name, so narrow notifications don't cut it off.
      titles: {
        live: t('Subscriptions.{channel} is live', { channel: '{channel}' })
      }
    })
  })

  let configuredUploadNotifications = null
  watch(uploadNotificationConfiguration, async configuration => {
    if (configuration === null) return
    const fingerprint = JSON.stringify(configuration)
    if (fingerprint === configuredUploadNotifications) return
    configuredUploadNotifications = fingerprint
    try {
      await configureUploadNotifications(configuration)
      // In-app only shows them without the permission.
      if (configuration.enabled && isCapacitor && showsSystemNotifications(configuration.mode) &&
        await requestAndroidSubscriptionRefreshNotificationPermission()) {
        showAndroidSubscriptionRefreshNotificationWarning()
      }
    } catch (error) {
      configuredUploadNotifications = null
      console.error('Failed to configure upload notifications', error)
    }
  }, { immediate: true })

  watch([dataReady, subscriptionCacheReady], ([ready, cacheReady]) => {
    if ((isCapacitor || isElectron) && ready && cacheReady) {
      reconcileAndroidSubscriptionRefreshResults()
    }
  }, { immediate: true })

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   */
  function resetSubscriptionTabAutoRefreshForAllProfiles(tab) {
    if (!dataReady.value) {
      return
    }

    const interval = parseInt(getSubscriptionAutoRefreshInterval(tab).value, 10)
    const enabled = isSubscriptionTabAutoRefreshEnabled(tab)
    const timestamp = enabled ? Date.now() + interval : null

    for (const profile of store.getters.getProfileList) {
      setStoredSubscriptionTabNextAutoRefreshTimestamp(profile._id, tab, timestamp)
    }

    const profileId = activeSubscriptionProfileId.value
    if (profileId) {
      scheduleSubscriptionTabAutoRefresh(tab, profileId, timestamp)
    }
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   * @param {string} profileId
   * @param {number | null} [scheduledTimestamp]
   */
  function scheduleSubscriptionTabAutoRefresh(tab, profileId, scheduledTimestamp) {
    clearSubscriptionTabAutoRefreshTimer(tab)

    if (!dataReady.value || profileId !== activeSubscriptionProfileId.value) {
      return
    }

    if (!isSubscriptionTabAutoRefreshEnabled(tab)) {
      setSubscriptionTabNextAutoRefreshTimestamp(tab, profileId, null)
      return
    }

    const interval = parseInt(getSubscriptionAutoRefreshInterval(tab).value, 10)
    const now = Date.now()
    const storedTimestamp = scheduledTimestamp === undefined
      ? getStoredSubscriptionTabNextAutoRefreshTimestamp(profileId, tab)
      : scheduledTimestamp
    const nextAutoRefreshTimestamp = storedTimestamp ?? now + interval

    setSubscriptionTabNextAutoRefreshTimestamp(tab, profileId, nextAutoRefreshTimestamp)
    subscriptionAutoRefreshTimers[tab] = setTimeout(() => {
      subscriptionAutoRefreshTimers[tab] = null
      enqueueSubscriptionAutoRefresh(tab, profileId)
    }, Math.max(0, nextAutoRefreshTimestamp - now))
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   * @param {string} profileId
   */
  function enqueueSubscriptionAutoRefresh(tab, profileId) {
    const key = `${profileId}:${tab}`
    if (pendingSubscriptionAutoRefreshKeys.has(key)) {
      return
    }

    pendingSubscriptionAutoRefreshKeys.add(key)
    pendingSubscriptionAutoRefreshes.push({ tab, profileId, key })
    processPendingSubscriptionAutoRefreshes()
  }

  async function processPendingSubscriptionAutoRefreshes() {
    if (processingSubscriptionAutoRefreshes) {
      return
    }

    processingSubscriptionAutoRefreshes = true
    try {
      while (pendingSubscriptionAutoRefreshes.length > 0) {
        const { tab, profileId, key } = pendingSubscriptionAutoRefreshes.shift()

        try {
          if (
            profileId !== activeSubscriptionProfileId.value ||
            !isSubscriptionTabAutoRefreshEnabled(tab) ||
            navigator.onLine === false ||
            isAppHidden()
          ) {
            continue
          }

          if (process.env.IS_ELECTRON && !await window.ftElectron.tabs.isActive()) {
            continue
          }

          const storedTimestamp = getStoredSubscriptionTabNextAutoRefreshTimestamp(profileId, tab)
          if (storedTimestamp !== null && storedTimestamp > Date.now()) {
            scheduleSubscriptionTabAutoRefresh(tab, profileId, storedTimestamp)
            continue
          }

          if (isElectron || isCapacitor) {
            await reconcileAndroidSubscriptionRefreshResults()
            const refreshedTimestamp = getStoredSubscriptionTabNextAutoRefreshTimestamp(profileId, tab)
            if (refreshedTimestamp !== null && refreshedTimestamp > Date.now()) {
              scheduleSubscriptionTabAutoRefresh(tab, profileId, refreshedTimestamp)
              continue
            }
          }
          cancelledSubscriptionAutoRefreshKeys.delete(key)
          const result = await getSubscriptionTabRefreshHandler(tab)({
            t,
            showStartToast: true,
            automatic: true
          })
          const wasCancelled = cancelledSubscriptionAutoRefreshKeys.delete(key)

          if (result === null) {
            if (wasCancelled) {
              scheduleSubscriptionTabAutoRefresh(tab, profileId, Date.now() + getSubscriptionTabAutoRefreshInterval(tab))
            } else {
              scheduleSubscriptionTabAutoRefreshLockRetry(tab, profileId)
            }
          }
        } catch (error) {
          cancelledSubscriptionAutoRefreshKeys.delete(key)
          console.error(`Failed to auto refresh subscription ${tab}`, error)
          scheduleSubscriptionTabAutoRefreshRetry(
            tab,
            profileId,
            SUBSCRIPTION_AUTO_REFRESH_FAILURE_RETRY_INTERVAL
          )
        } finally {
          pendingSubscriptionAutoRefreshKeys.delete(key)
        }
      }
    } finally {
      processingSubscriptionAutoRefreshes = false
    }
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   * @param {string} profileId
   */
  function scheduleSubscriptionTabAutoRefreshLockRetry(tab, profileId) {
    scheduleSubscriptionTabAutoRefreshRetry(tab, profileId, SUBSCRIPTION_AUTO_REFRESH_LOCK_RETRY_INTERVAL)
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   * @param {string} profileId
   * @param {number} delay
   */
  function scheduleSubscriptionTabAutoRefreshRetry(tab, profileId, delay) {
    if (profileId !== activeSubscriptionProfileId.value) {
      return
    }

    clearSubscriptionTabAutoRefreshTimer(tab)
    subscriptionAutoRefreshTimers[tab] = setTimeout(() => {
      subscriptionAutoRefreshTimers[tab] = null
      enqueueSubscriptionAutoRefresh(tab, profileId)
    }, delay)
  }

  function refreshOverdueSubscriptionFeeds() {
    const profileId = activeSubscriptionProfileId.value
    if (!dataReady.value || !profileId) {
      return
    }

    for (const tab of subscriptionAutoRefreshTabs) {
      const timestamp = getStoredSubscriptionTabNextAutoRefreshTimestamp(profileId, tab)
      if (timestamp !== null && timestamp <= Date.now() && isSubscriptionTabAutoRefreshEnabled(tab)) {
        enqueueSubscriptionAutoRefresh(tab, profileId)
      } else {
        scheduleSubscriptionTabAutoRefresh(tab, profileId, timestamp)
      }
    }
  }

  async function handleSubscriptionAutoRefreshVisibilityChange() {
    if (!isAppHidden()) {
      synchronizeSubscriptionRefreshInProgress()
      if ((isCapacitor || isElectron) && subscriptionCacheReady.value) {
        await reconcileAndroidSubscriptionRefreshResults()
      }
      refreshOverdueSubscriptionFeeds()
    }
  }

  async function synchronizeSubscriptionRefreshInProgress() {
    const version = ++androidSubscriptionRefreshStateVersion
    clearTimeout(androidSubscriptionRefreshStateTimer)
    androidSubscriptionRefreshStateTimer = null
    try {
      let state
      if (process.env.IS_ELECTRON) {
        state = await window.ftElectron.subscriptionAutoRefresh.isInProgress()
        if (holdsSubscriptionRefreshLock()) return
      } else if (process.env.IS_ANDROID) {
        state = await getAndroidSubscriptionRefreshState()
        if (version !== androidSubscriptionRefreshStateVersion) return
        // This renderer already publishes its own start/progress/finish events.
        // In particular, an idle Refresh All batch must not block its next feed.
        if (state.ownedByRenderer) return
        applySubscriptionAutoRefreshState(state)
        if (subscriptionCacheReady.value && !isAppHidden()) {
          await reconcileAndroidSubscriptionRefreshResults()
          // A newer read (visibility change, poll, storage event) takes over.
          if (version !== androidSubscriptionRefreshStateVersion) return
          // A retained renderer writes directly to the shared cache rather than
          // the scheduled worker's result queue. Limit full cache/feed rebuilds
          // while progress moves, then flush the remaining writes on completion.
          // The first read of an active refresh also catches writes after the
          // startup cache load; without one, that load is current.
          const progress = state.rendererActive ? `${state.tab}:${state.percentage}` : null
          if (progress !== androidExternalRefreshProgress &&
            (progress === null || androidExternalRefreshProgress === null ||
              performance.now() - androidExternalRefreshReloadTime >= 5000)) {
            if (isPageGestureActive.value) await waitForPageGestures()
            if (version !== androidSubscriptionRefreshStateVersion) return
            // Claimed before reloading, so overlapping reads don't reload again.
            androidExternalRefreshProgress = progress
            androidExternalRefreshReloadTime = performance.now()
            await store.dispatch('grabAllSubscriptions')
            for (const tab of subscriptionAutoRefreshTabs) notifySubscriptionChannelRefreshed(tab)
          }
        }
        if (version === androidSubscriptionRefreshStateVersion && state.inProgress && !isAppHidden()) {
          androidSubscriptionRefreshStateTimer = setTimeout(synchronizeSubscriptionRefreshInProgress, 1000)
        }
        return
      } else if (navigator.locks) {
        const { held } = await navigator.locks.query()
        if (holdsSubscriptionRefreshLock()) return
        const inProgress = held.some(lock => lock.name === SUBSCRIPTION_REFRESH_LOCK_NAME)
        if (!inProgress) {
          localStorage.removeItem(SUBSCRIPTION_AUTO_REFRESH_PROGRESS_STORAGE_KEY)
        }
        const progressState = inProgress ? getStoredSubscriptionRefreshProgressState() : null
        state = {
          inProgress,
          percentage: progressState?.percentage ?? 0,
          tab: progressState?.tab ?? null
        }
      } else {
        const progressState = getStoredSubscriptionRefreshProgressState()
        state = {
          inProgress: progressState !== null,
          percentage: progressState?.percentage ?? 0,
          tab: progressState?.tab ?? null
        }
      }

      applySubscriptionAutoRefreshState(state)
    } catch {
      // Live start/finish events still keep the common path synchronized.
      if (process.env.IS_ANDROID && version === androidSubscriptionRefreshStateVersion && !isAppHidden()) {
        androidSubscriptionRefreshStateTimer = setTimeout(synchronizeSubscriptionRefreshInProgress, 1000)
      }
    }
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   */
  function getSubscriptionAutoRefreshInterval(tab) {
    switch (tab) {
      case 'shorts':
        return subscriptionShortsAutoRefreshInterval
      case 'live':
        return subscriptionLiveAutoRefreshInterval
      case 'posts':
        return subscriptionPostsAutoRefreshInterval
      default:
        return subscriptionFeedAutoRefreshInterval
    }
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   */
  function getSubscriptionTabRefreshHandler(tab) {
    switch (tab) {
      case 'shorts':
        return refreshSubscriptionShortsFromRemote
      case 'live':
        return refreshSubscriptionLiveFromRemote
      case 'posts':
        return refreshSubscriptionPostsFromRemote
      default:
        return refreshSubscriptionVideosFromRemote
    }
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   */
  function getSubscriptionTabAutoRefreshInterval(tab) {
    return parseInt(getSubscriptionAutoRefreshInterval(tab).value, 10)
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   */
  function isSubscriptionTabAutoRefreshEnabled(tab) {
    const interval = getSubscriptionTabAutoRefreshInterval(tab)

    return (
      dataReady.value &&
      !isSubscriptionTabHidden(tab) &&
      !Number.isNaN(interval) &&
      interval > 0
    )
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   */
  function isSubscriptionTabHidden(tab) {
    switch (tab) {
      case 'shorts':
        return hideSubscriptionsShorts.value
      case 'live':
        return hideSubscriptionsLive.value
      case 'posts':
        return hideSubscriptionsPosts.value
      default:
        return hideSubscriptionsVideos.value
    }
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   * @param {string} profileId
   * @param {number | null} timestamp
   */
  function setSubscriptionTabNextAutoRefreshTimestamp(tab, profileId, timestamp) {
    setStoredSubscriptionTabNextAutoRefreshTimestamp(profileId, tab, timestamp)

    if (profileId === activeSubscriptionProfileId.value) {
      commitSubscriptionTabNextAutoRefreshTimestamp(tab, timestamp)
    }
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   * @param {number | null} timestamp
   */
  function commitSubscriptionTabNextAutoRefreshTimestamp(tab, timestamp) {
    switch (tab) {
      case 'shorts':
        store.commit('setSubscriptionShortsNextAutoRefreshTimestamp', timestamp)
        break
      case 'live':
        store.commit('setSubscriptionLiveNextAutoRefreshTimestamp', timestamp)
        break
      case 'posts':
        store.commit('setSubscriptionPostsNextAutoRefreshTimestamp', timestamp)
        break
      default:
        store.commit('setSubscriptionFeedNextAutoRefreshTimestamp', timestamp)
    }
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   * @param {number | null} timestamp
   */
  function commitSubscriptionTabLastRefreshTimestamp(tab, timestamp) {
    switch (tab) {
      case 'shorts':
        store.commit('setSubscriptionShortsLastRefreshTimestamp', timestamp)
        break
      case 'live':
        store.commit('setSubscriptionLiveLastRefreshTimestamp', timestamp)
        break
      case 'posts':
        store.commit('setSubscriptionPostsLastRefreshTimestamp', timestamp)
        break
      default:
        store.commit('setSubscriptionFeedLastRefreshTimestamp', timestamp)
    }
  }

  /**
   * @param {string} prefix
   * @param {string} profileId
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   */
  function getSubscriptionAutoRefreshStorageKey(prefix, profileId, tab) {
    return `${prefix}${encodeURIComponent(profileId)}/${tab}`
  }

  /**
   * @param {string} key
   */
  function getStoredSubscriptionAutoRefreshTimestamp(key) {
    try {
      const timestamp = Number(localStorage.getItem(key))
      return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null
    } catch {
      return null
    }
  }

  /**
   * @param {string} key
   * @param {number | null} timestamp
   */
  function setStoredSubscriptionAutoRefreshTimestamp(key, timestamp) {
    try {
      if (timestamp === null) {
        localStorage.removeItem(key)
      } else {
        localStorage.setItem(key, String(timestamp))
      }
    } catch {
      // Auto refresh still works for the current session when storage is unavailable.
    }
  }

  /**
   * @param {string} profileId
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   */
  function getStoredSubscriptionTabNextAutoRefreshTimestamp(profileId, tab) {
    const key = getSubscriptionAutoRefreshStorageKey(
      SUBSCRIPTION_AUTO_REFRESH_DEADLINE_STORAGE_KEY_PREFIX,
      profileId,
      tab
    )
    const timestamp = getStoredSubscriptionAutoRefreshTimestamp(key)
    return timestamp
  }

  function migrateLegacySubscriptionAutoRefreshDeadlines() {
    for (const tab of subscriptionAutoRefreshTabs) {
      const legacyKey = `${LEGACY_SUBSCRIPTION_AUTO_REFRESH_STORAGE_KEY_PREFIX}${tab}`
      const legacyTimestamp = getStoredSubscriptionAutoRefreshTimestamp(legacyKey)
      if (legacyTimestamp === null) {
        continue
      }

      for (const profile of store.getters.getProfileList) {
        const profileKey = getSubscriptionAutoRefreshStorageKey(
          SUBSCRIPTION_AUTO_REFRESH_DEADLINE_STORAGE_KEY_PREFIX,
          profile._id,
          tab
        )
        if (getStoredSubscriptionAutoRefreshTimestamp(profileKey) === null) {
          setStoredSubscriptionAutoRefreshTimestamp(profileKey, legacyTimestamp)
        }
      }

      setStoredSubscriptionAutoRefreshTimestamp(legacyKey, null)
    }
  }

  /**
   * @param {string} profileId
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   * @param {number | null} timestamp
   */
  function setStoredSubscriptionTabNextAutoRefreshTimestamp(profileId, tab, timestamp) {
    setStoredSubscriptionAutoRefreshTimestamp(
      getSubscriptionAutoRefreshStorageKey(
        SUBSCRIPTION_AUTO_REFRESH_DEADLINE_STORAGE_KEY_PREFIX,
        profileId,
        tab
      ),
      timestamp
    )
  }

  /**
   * @param {string} profileId
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   */
  function getStoredSubscriptionTabLastRefreshTimestamp(profileId, tab) {
    return getStoredSubscriptionAutoRefreshTimestamp(
      getSubscriptionAutoRefreshStorageKey(
        SUBSCRIPTION_AUTO_REFRESH_COMPLETION_STORAGE_KEY_PREFIX,
        profileId,
        tab
      )
    )
  }

  /**
   * @param {string} profileId
   */
  function synchronizeSubscriptionAutoRefreshProfile(profileId) {
    for (const tab of subscriptionAutoRefreshTabs) {
      commitSubscriptionTabLastRefreshTimestamp(
        tab,
        getStoredSubscriptionTabLastRefreshTimestamp(profileId, tab)
      )
      scheduleSubscriptionTabAutoRefresh(tab, profileId)
    }
  }

  /**
   * @param {CustomEvent<{tab: 'videos' | 'shorts' | 'live' | 'posts', profileId: string}>} event
   */
  function handleSubscriptionRefreshCancelled(event) {
    const { tab, profileId } = event.detail
    if (
      profileId !== activeSubscriptionProfileId.value ||
      !subscriptionAutoRefreshTabs.includes(tab)
    ) {
      return
    }

    cancelledSubscriptionAutoRefreshKeys.add(`${profileId}:${tab}`)
    const now = Date.now()
    for (const feed of subscriptionAutoRefreshTabs) {
      const storedTimestamp = getStoredSubscriptionTabNextAutoRefreshTimestamp(profileId, feed)
      // A reopened Android renderer has no local refresh promise to reschedule the
      // cancelled feed. Other overdue feeds wait in the queue or for the refresh lock,
      // and would start as soon as this one stops, as if the cancellation had failed.
      const cancelsFeed = feed === tab && process.env.IS_ANDROID
      if (!cancelsFeed && (storedTimestamp === null || storedTimestamp > now)) continue
      const timestamp = !isSubscriptionTabAutoRefreshEnabled(feed)
        ? null
        : storedTimestamp === null || storedTimestamp <= now
          ? now + getSubscriptionTabAutoRefreshInterval(feed)
          : storedTimestamp
      setStoredSubscriptionTabNextAutoRefreshTimestamp(profileId, feed, timestamp)
      scheduleSubscriptionTabAutoRefresh(feed, profileId, timestamp)
    }
  }

  /**
   * @param {CustomEvent<{tab: 'videos' | 'shorts' | 'live' | 'posts', profileId: string, timestamp: number}>} event
   */
  function handleSubscriptionRefreshCompleted(event) {
    const { tab, profileId, timestamp } = event.detail
    if (
      !subscriptionAutoRefreshTabs.includes(tab) ||
      typeof profileId !== 'string' ||
      !Number.isFinite(timestamp) ||
      timestamp < getStoredSubscriptionTabLastRefreshTimestamp(profileId, tab)
    ) {
      return
    }

    if (isElectron) {
      window.ftElectron.subscriptionAutoRefresh.backgroundCompleted({ profileId, feedType: tab, timestamp }).catch(console.error)
    }
    setStoredSubscriptionAutoRefreshTimestamp(
      getSubscriptionAutoRefreshStorageKey(
        SUBSCRIPTION_AUTO_REFRESH_COMPLETION_STORAGE_KEY_PREFIX,
        profileId,
        tab
      ),
      timestamp
    )

    const interval = parseInt(getSubscriptionAutoRefreshInterval(tab).value, 10)
    const nextTimestamp = isSubscriptionTabAutoRefreshEnabled(tab) ? timestamp + interval : null
    setStoredSubscriptionTabNextAutoRefreshTimestamp(profileId, tab, nextTimestamp)

    if (profileId === activeSubscriptionProfileId.value) {
      commitSubscriptionTabLastRefreshTimestamp(tab, timestamp)
      scheduleSubscriptionTabAutoRefresh(tab, profileId, nextTimestamp)
    }
  }

  /**
   * @param {CustomEvent<{tab: string, profileId: string, refreshId: number}>} event
   */
  async function handleSubscriptionRefreshStarted(event) {
    const isCurrentStart = subscriptionRefreshStartGuard.begin()
    activeProgressStorageState = { ...event.detail, percentage: 0 }
    lastProgressStorageWriteAt = performance.now()
    pendingGestureProgress = null
    if (!process.env.IS_ELECTRON) {
      try {
        localStorage.setItem(SUBSCRIPTION_AUTO_REFRESH_PROGRESS_STORAGE_KEY, JSON.stringify(activeProgressStorageState))
      } catch {
        // The owner still has its renderer-local progress state.
      }
    }
    // Shown before the native start returns, so the feed's tab shows the refresh
    // as soon as it is in progress
    applySubscriptionAutoRefreshState({
      inProgress: true,
      percentage: 0,
      tab: event.detail.tab
    })
    if (isCapacitor) {
      const { acquired, notificationsDenied } = await startAndroidSubscriptionRefresh(
        event.detail.refreshId,
        getSubscriptionRefreshNotificationTitle(event.detail.tab),
        t('Feed.Cancel Refresh'),
        event.detail.tab
      )
      if (!isCurrentStart()) return
      if (notificationsDenied) showAndroidSubscriptionRefreshNotificationWarning()
      if (!acquired) {
        cancelSubscriptionRefresh()
      }
    }
  }

  function showAndroidSubscriptionRefreshNotificationWarning() {
    if (androidSubscriptionRefreshNotificationWarningShown) return
    androidSubscriptionRefreshNotificationWarningShown = true
    showToast({
      message: t('Video.Notification unavailable'),
      icon: ['fas', 'triangle-exclamation'],
      buttons: [{
        label: t('Settings.Settings'),
        primary: true,
        action: () => openNotificationSettings()
      }]
    })
  }

  /**
   * @param {CustomEvent<{
   *   percentage: number,
   *   ownerTabId?: string | null,
   *   refreshId?: number
   * }>} event
   */
  function handleSubscriptionRefreshProgress(event) {
    const percentage = normalizeSubscriptionRefreshProgress(event.detail.percentage)
    if (isPageGestureActive.value) {
      pendingGestureProgress = percentage
      if (!gestureProgressFlushScheduled) {
        gestureProgressFlushScheduled = true
        afterPageGestures(() => {
          gestureProgressFlushScheduled = false
          if (pendingGestureProgress !== null && store.getters.getSubscriptionFeedRefreshInProgress) {
            store.commit('setSubscriptionFeedRefreshProgress', pendingGestureProgress)
          }
          pendingGestureProgress = null
        })
      }
    } else {
      pendingGestureProgress = null
      store.commit('setSubscriptionFeedRefreshProgress', percentage)
    }

    if (isCapacitor) {
      updateAndroidSubscriptionRefresh(event.detail.refreshId, percentage)
    }

    if (process.env.IS_ELECTRON) {
      window.ftElectron.subscriptionAutoRefresh.setProgress(
        event.detail.ownerTabId ?? store.getters.getActiveTabId,
        percentage
      )
      return
    }

    const now = performance.now()
    if (percentage > 0 && percentage < 100 && now - lastProgressStorageWriteAt < 500) {
      return
    }
    lastProgressStorageWriteAt = now
    try {
      const progressState = activeProgressStorageState ?? getStoredSubscriptionRefreshProgressState() ?? {}
      activeProgressStorageState = {
        ...progressState,
        percentage
      }
      localStorage.setItem(SUBSCRIPTION_AUTO_REFRESH_PROGRESS_STORAGE_KEY, JSON.stringify(activeProgressStorageState))
    } catch {
      // The owner still has its renderer-local progress state.
    }
  }

  /**
   * @param {CustomEvent<{refreshId: number}>} event
   */
  function handleSubscriptionRefreshFinished(event) {
    subscriptionRefreshStartGuard.finish()
    activeProgressStorageState = null
    pendingGestureProgress = null
    if (!process.env.IS_ELECTRON) {
      try {
        localStorage.removeItem(SUBSCRIPTION_AUTO_REFRESH_PROGRESS_STORAGE_KEY)
      } catch {
        // The owner still clears its renderer-local progress state.
      }
    }
    applySubscriptionAutoRefreshState({ inProgress: false, percentage: 0 })
  }

  function getSubscriptionRefreshNotificationTitle(tab) {
    switch (tab) {
      case 'shorts':
        return t('Subscriptions.Refreshing Subscription Shorts')
      case 'live':
        return t('Subscriptions.Refreshing Subscription Live Streams')
      case 'posts':
        return t('Subscriptions.Refreshing Subscription Posts')
      default:
        return t('Subscriptions.Refreshing Subscription Videos')
    }
  }

  function reconcileAndroidSubscriptionRefreshResults() {
    if (reconcilingAndroidSubscriptionRefreshResults) return reconcilingAndroidSubscriptionRefreshResults
    const importing = isElectron
      ? navigator.locks.request('opentubex-background-subscription-import', importAndroidSubscriptionRefreshResults)
      : importAndroidSubscriptionRefreshResults()
    reconcilingAndroidSubscriptionRefreshResults = importing.finally(() => {
      reconcilingAndroidSubscriptionRefreshResults = null
    })
    return reconcilingAndroidSubscriptionRefreshResults
  }

  async function importAndroidSubscriptionRefreshResults() {
    const newErrors = []
    let feedType
    let importedChannels = 0
    // A rate limit can fail every queued result, which would flood the log
    const skipped = { count: 0, firstError: null }
    // Acknowledged once per batch, as each bridge call takes a while. Importing
    // a result again after a crash changes nothing, as the cache is newer.
    const acknowledged = { ids: [], skippedIds: [] }
    const acknowledge = (id, skip = false) => {
      if (typeof id !== 'string') return
      acknowledged.ids.push(id)
      if (skip) acknowledged.skippedIds.push(id)
    }
    const flushAcknowledged = async () => {
      const { ids, skippedIds } = acknowledged
      acknowledged.ids = []
      acknowledged.skippedIds = []
      await acknowledgeAndroidSubscriptionRefreshResults(ids, skippedIds)
    }
    let channelResults = []
    const importChannelResults = async () => {
      if (channelResults.length === 0) return
      const pending = channelResults
      channelResults = []
      // Results can take a while to apply, for example when Shorts need their dates
      // looked up, and their entries show up meanwhile like those of a refresh.
      store.commit('setSubscriptionFeedImportTab', pending[0].feedType)
      // Like foreground refreshes on phones
      await importAndroidSubscriptionRefreshChannelResults(pending, 4, async result => {
        if (importedChannels++ > 0) {
          // Let input and navigation tasks run between imported channels.
          await new Promise(resolve => setTimeout(resolve, 0))
          if (isPageGestureActive.value) await waitForPageGestures()
        }
        const skipError = await processAndroidSubscriptionRefreshChannelResult(
          result,
          reconcileAndroidSubscriptionRefreshChannelResult,
          acknowledge
        )
        if (skipError !== null) {
          skipped.firstError ??= { result, error: skipError }
          skipped.count++
        }
      })
    }
    try {
      while (true) {
        if (isPageGestureActive.value) await waitForPageGestures()
        const results = await getNextAndroidSubscriptionRefreshResults(feedType)
        if (results.length === 0) return

        for (const result of results) {
          if (
            typeof result.id !== 'string' ||
            typeof result.profileId !== 'string' ||
            !subscriptionAutoRefreshTabs.includes(result.feedType)
          ) {
            acknowledge(result.id)
            continue
          }
          feedType = result.feedType

          if (result.kind === 'channel') {
            channelResults.push(result)
            continue
          }
          // After the channel results queued before it
          await importChannelResults()
          // A skipped result is only retried once Android forgets its fingerprint,
          // so the refresh must not count as complete if that fails.
          if (result.kind === 'completion' && acknowledged.skippedIds.length > 0) await flushAcknowledged()
          if (result.kind === 'channelFailure') {
            if (importSubscriptionChannelFailure(result)) {
              newErrors.push({ feed: result.feedType, channelId: result.channelId })
            }
          } else if (result.kind === 'completion' && store.getters.profileById(result.profileId)) {
            handleSubscriptionRefreshCompleted({
              detail: {
                tab: result.feedType,
                profileId: result.profileId,
                timestamp: Number(result.timestamp) || Date.now()
              }
            })
          } else if (
            result.kind === 'failure' &&
            result.diagnostic &&
            store.getters.profileById(result.profileId)
          ) {
            const diagnostic = formatRequestDiagnostic(result.diagnostic)
            console.error(`Closed-app subscription refresh request failed: ${diagnostic}`)
            // Like the foreground refresh, network failures stay quiet. The
            // profile's refresh is not marked complete, so it is retried later.
            if (result.diagnostic.failure !== 'network') showApiErrorToast(store.getters.getBackendPreference === 'local' ? t('Local API Error (Click to copy)') : getInvidiousApiErrorMessage(store.getters.getBackendPreference), diagnostic)
          }

          acknowledge(result.id)
        }
        await importChannelResults()
        // The same results would come again
        await flushAcknowledged()
      }
    } catch (error) {
      console.error('Failed to reconcile closed-app subscription refresh data', error)
    } finally {
      // Those imported before a failure
      if (acknowledged.ids.length > 0) {
        await flushAcknowledged().catch(error => {
          console.error('Failed to acknowledge closed-app subscription refresh data', error)
        })
      }
      if (skipped.firstError !== null) {
        const { result, error } = skipped.firstError
        console.warn(`Skipped ${skipped.count} closed-app results that could not be completed, starting with ${result.feedType} of ${result.channelId}`, error)
      }
      if (store.getters.getSubscriptionFeedImportTab !== null) store.commit('setSubscriptionFeedImportTab', null)
      notifyNewSubscriptionChannelErrors(newErrors, t)
    }
  }

  /**
   * Lists a channel that failed in a background refresh above its feed, like
   * a foreground refresh does.
   * @returns {boolean} whether the channel had no errors before
   */
  function importSubscriptionChannelFailure(result) {
    // Background refreshes cover the channels of every profile.
    const channel = store.getters.getAllRootSubscriptionsById.get(result.channelId)
    // Like the foreground refresh, network failures stay quiet
    if (channel === undefined || typeof result.diagnostic?.message !== 'string' || result.diagnostic.failure === 'network') {
      return false
    }
    // A later refresh of the channel succeeded
    const cache = getAndroidSubscriptionCacheConfig(result.feedType).getCache()[result.channelId]
    if (cache?.timestamp >= new Date(Number(result.timestamp))) return false

    const channelLabel = channel.name ? `${channel.name} (${channel.id})` : channel.id
    return setSubscriptionChannelError(channel.id, result.feedType, {
      reasons: [result.diagnostic.message],
      trace: `${channelLabel}: ${formatRequestDiagnostic(result.diagnostic)}`,
      unavailable: result.unavailable === true
    }, Number(result.timestamp))
  }

  async function reconcileAndroidSubscriptionRefreshChannelResult(result) {
    if (
      typeof result.channelId !== 'string' ||
      !store.getters.getAllRootSubscriptionsById.has(result.channelId)
    ) {
      return
    }

    const feedType = result.feedType
    const timestamp = new Date(Number(result.timestamp) || Date.now())
    const config = getAndroidSubscriptionCacheConfig(feedType)
    const previousCache = config.getCache()[result.channelId]
    // Every profile with this channel gets the same fetch, which only needs one import.
    if (previousCache?.timestamp >= timestamp) return
    let payload = result.payload
    // Android leaves large payloads in the result's file
    const payloadUrl = payload === undefined ? getAndroidSubscriptionRefreshPayloadUrl(result) : null
    let backgroundFormat = payload?.backgroundFormat
    let entries
    if (backgroundFormat === 'entries') {
      entries = payload.entries
    } else if (isCapacitor) {
      try {
        const processed = await runBackgroundJob('processSubscriptionFeed', {
          format: 'backgroundPayload',
          ...(payloadUrl === null ? { payload } : { file: { url: payloadUrl, id: result.id } }),
          feedType,
          channelId: result.channelId,
          instanceUrl: store.getters.getApiServerUrl,
          proxyImages: store.getters.getBackendPreference !== 'yattee',
          timestamp: timestamp.getTime(),
          hideMembersOnly: shouldHideMembersOnlyContent(true, store.getters),
          preferOriginalChannelNames: store.getters.getAvoidTranslation === 'entire_app',
        })
        // The newer result that replaced this one comes next
        if (processed.replaced) return
        entries = processed.entries
        backgroundFormat = processed.backgroundFormat ?? backgroundFormat
      } catch (error) {
        // A failed worker must not discard the saved result, so only the
        // renderer's own parse below decides that a payload is invalid.
        console.warn('Background feed processing failed; parsing in the renderer:', error)
      }
    }
    if (entries === undefined && payloadUrl !== null) {
      payload = await readAndroidSubscriptionRefreshPayload(payloadUrl, result.id).catch(error => {
        // A damaged file, which the next refresh writes again once its fingerprint is gone
        throw error instanceof SyntaxError ? new AndroidSubscriptionRefreshIncompleteError(error) : error
      })
      if (payload === null) return
      backgroundFormat = payload?.backgroundFormat
      if (backgroundFormat === 'entries') entries = payload.entries
    }
    if (entries === undefined && backgroundFormat !== 'entries') {
      entries = backgroundFormat === 'rss'
        ? (() => {
            try { return parseSubscriptionRss(payload.text, result.channelId).videos } catch (error) {
              throw new AndroidSubscriptionRefreshPayloadError(error)
            }
          })()
        : normalizeAndroidSubscriptionRefreshPayload(
            backgroundFormat?.startsWith('local')
              // In the language the refresh requested, which can be an earlier setting's.
              // Payloads without one come from versions that requested English.
              ? (type, payload, id) => withYouTubeTextLanguage(payload.language ?? 'en', () =>
                  normalizeLocalSubscriptionFeed(type, payload, id, timestamp.getTime()))
              : normalizeInvidiousSubscriptionFeed,
            feedType,
            payload,
            result.channelId
          )
    }
    if (!Array.isArray(entries)) throw new AndroidSubscriptionRefreshPayloadError(new Error('Invalid saved entries'))
    entries = entries.filter(entry => !shouldHideMembersOnlyContent(entry.isMembersOnly, store.getters))
    if (feedType !== 'posts') {
      const channel = store.getters.getAllRootSubscriptionsById.get(result.channelId)
      const cachedThumbnails = new Map((previousCache?.videos ?? []).map(video => [video.videoId, video.thumbnailUrl]))
      for (const entry of entries) {
        if (!entry.author || entry.author === 'N/A') entry.author = channel?.name
        if (!entry.authorId || entry.authorId === 'N/A') entry.authorId = result.channelId
        if (feedType === 'shorts') {
          entry.isShort = true
          // RSS has no selected portrait image; keep the last known Shorts thumbnail.
          entry.thumbnailUrl ||= cachedThumbnails.get(entry.videoId)
        }
      }
    }
    if (feedType === 'shorts') {
      // Yattee Shorts are dated through the server like in foreground refreshes, not by YouTube
      entries = store.getters.getBackendPreference === 'yattee' && !backgroundFormat?.startsWith('local')
        ? await fillYatteeShortDates(entries, previousCache?.[config.entriesKey], invidiousGetVideoInformation)
        : await enrichSubscriptionShortDates(entries, result.channelId, backgroundFormat === 'localPlaylist').catch(error => {
            throw new AndroidSubscriptionRefreshIncompleteError(error)
          })
    }
    entries = await enrichSubscriptionRssEntries(entries)
    if (feedType === 'videos' || feedType === 'live') {
      entries = await enrichScrapedPublicationDates(feedType, result.channelId, entries)
    }
    const reconciledEntries = reconcileFetchedSubscriptionEntries(
      entries,
      previousCache?.[config.entriesKey],
      config.idKey,
      previousCache?.timestamp,
      feedType === 'posts' ? undefined : store.getters.getHistoryCacheById
    )

    if (isPageGestureActive.value) await waitForPageGestures()
    const applied = await store.dispatch(config.action, {
      channelId: result.channelId,
      [config.entriesKey]: reconciledEntries,
      timestamp
    })
    if (applied === false) return

    const committedTimestamp = config.getCache()[result.channelId]?.timestamp
    if (!(committedTimestamp instanceof Date) || committedTimestamp.getTime() < timestamp.getTime()) {
      throw new Error(`The ${feedType} cache write did not complete`)
    }
    clearSubscriptionChannelErrors(result.channelId, [feedType], timestamp.getTime())
    notifySubscriptionChannelRefreshed(feedType)
  }

  function getAndroidSubscriptionCacheConfig(feedType) {
    switch (feedType) {
      case 'shorts':
        return {
          action: 'updateSubscriptionShortsCacheByChannel',
          entriesKey: 'videos',
          idKey: 'videoId',
          getCache: () => store.getters.getShortsCache
        }
      case 'live':
        return {
          action: 'updateSubscriptionLiveCacheByChannel',
          entriesKey: 'videos',
          idKey: 'videoId',
          getCache: () => store.getters.getLiveCache
        }
      case 'posts':
        return {
          action: 'updateSubscriptionPostsCacheByChannel',
          entriesKey: 'posts',
          idKey: 'postId',
          getCache: () => store.getters.getPostsCache
        }
      default:
        return {
          action: 'updateSubscriptionVideosCacheByChannel',
          entriesKey: 'videos',
          idKey: 'videoId',
          getCache: () => store.getters.getVideoCache
        }
    }
  }

  /**
   * @param {StorageEvent} event
   */
  function handleSubscriptionAutoRefreshStorage(event) {
    if (!process.env.IS_ELECTRON && event.key === SUBSCRIPTION_REFRESH_CANCEL_STORAGE_KEY) {
      if (event.newValue !== null) {
        cancelSubscriptionRefresh()
      }
      return
    }

    if (!process.env.IS_ELECTRON && event.key === SUBSCRIPTION_AUTO_REFRESH_PROGRESS_STORAGE_KEY) {
      if (process.env.IS_ANDROID) {
        synchronizeSubscriptionRefreshInProgress()
        return
      }
      const state = getSubscriptionRefreshProgressState(event.newValue)
      applySubscriptionAutoRefreshState({
        inProgress: state !== null,
        percentage: state?.percentage ?? 0,
        tab: state?.tab ?? null
      })
      return
    }

    const deadline = parseSubscriptionAutoRefreshStorageKey(
      event.key,
      SUBSCRIPTION_AUTO_REFRESH_DEADLINE_STORAGE_KEY_PREFIX
    )
    if (deadline && deadline.profileId === activeSubscriptionProfileId.value) {
      const timestamp = Number(event.newValue)
      if (event.newValue === null || !Number.isFinite(timestamp) || timestamp <= 0) {
        clearSubscriptionTabAutoRefreshTimer(deadline.tab)
        commitSubscriptionTabNextAutoRefreshTimestamp(deadline.tab, null)
      } else {
        scheduleSubscriptionTabAutoRefresh(deadline.tab, deadline.profileId, timestamp)
      }
      return
    }

    const completion = parseSubscriptionAutoRefreshStorageKey(
      event.key,
      SUBSCRIPTION_AUTO_REFRESH_COMPLETION_STORAGE_KEY_PREFIX
    )
    if (completion && completion.profileId === activeSubscriptionProfileId.value) {
      const timestamp = Number(event.newValue)
      commitSubscriptionTabLastRefreshTimestamp(
        completion.tab,
        Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null
      )
    }
  }

  /**
   * @param {{inProgress: boolean, percentage: number, tab?: string | null}} state
   */
  function applySubscriptionAutoRefreshState(state) {
    const wasInProgress = store.getters.getSubscriptionFeedRefreshInProgress
    const previousTab = store.getters.getSubscriptionFeedRefreshTab
    const nextTab = state.inProgress ? state.tab ?? null : null
    let percentage = normalizeSubscriptionRefreshProgress(state.percentage)

    // The refresh owner updates progress locally before the main process broadcasts
    // it to every renderer. An older broadcast can therefore arrive after a newer
    // local update, so keep progress monotonic for the duration of this refresh.
    if (state.inProgress && wasInProgress && nextTab === previousTab) {
      percentage = Math.max(store.getters.getSubscriptionFeedRefreshProgress, percentage)
    }

    store.commit('setSubscriptionFeedRefreshInProgress', state.inProgress)
    store.commit('setSubscriptionFeedRefreshTab', nextTab)
    store.commit('setSubscriptionFeedRefreshProgress', percentage)
  }

  /**
   * @param {number} percentage
   */
  function normalizeSubscriptionRefreshProgress(percentage) {
    return Number.isFinite(percentage) ? Math.min(100, Math.max(0, percentage)) : 0
  }

  function getStoredSubscriptionRefreshProgressState() {
    try {
      return getSubscriptionRefreshProgressState(
        localStorage.getItem(SUBSCRIPTION_AUTO_REFRESH_PROGRESS_STORAGE_KEY)
      )
    } catch {
      return null
    }
  }

  /**
   * @param {string | null} value
   * @returns {{percentage: number, tab?: string} | null}
   */
  function getSubscriptionRefreshProgressState(value) {
    if (value === null) {
      return null
    }

    try {
      const state = JSON.parse(value)
      return {
        ...state,
        percentage: normalizeSubscriptionRefreshProgress(state.percentage)
      }
    } catch {
      return null
    }
  }

  /**
   * @param {string | null} key
   * @param {string} prefix
   * @returns {{profileId: string, tab: 'videos' | 'shorts' | 'live' | 'posts'} | null}
   */
  function parseSubscriptionAutoRefreshStorageKey(key, prefix) {
    if (!key?.startsWith(prefix)) {
      return null
    }

    const separatorIndex = key.lastIndexOf('/')
    const tab = key.slice(separatorIndex + 1)
    if (separatorIndex < prefix.length || !subscriptionAutoRefreshTabs.includes(tab)) {
      return null
    }

    try {
      return {
        profileId: decodeURIComponent(key.slice(prefix.length, separatorIndex)),
        tab
      }
    } catch {
      return null
    }
  }

  function clearSubscriptionFeedAutoRefreshTimer() {
    clearSubscriptionTabAutoRefreshTimer('videos')
    clearSubscriptionTabAutoRefreshTimer('shorts')
    clearSubscriptionTabAutoRefreshTimer('live')
    clearSubscriptionTabAutoRefreshTimer('posts')
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
   */
  function clearSubscriptionTabAutoRefreshTimer(tab) {
    clearTimeout(subscriptionAutoRefreshTimers[tab])
    subscriptionAutoRefreshTimers[tab] = null
  }

  function start() {
    window.addEventListener('online', refreshOverdueSubscriptionFeeds)
    window.addEventListener('storage', handleSubscriptionAutoRefreshStorage)
    window.addEventListener(SUBSCRIPTION_REFRESH_CANCELLED_EVENT, handleSubscriptionRefreshCancelled)
    window.addEventListener(SUBSCRIPTION_REFRESH_COMPLETED_EVENT, handleSubscriptionRefreshCompleted)
    window.addEventListener(SUBSCRIPTION_REFRESH_FINISHED_EVENT, handleSubscriptionRefreshFinished)
    window.addEventListener(SUBSCRIPTION_REFRESH_PROGRESS_EVENT, handleSubscriptionRefreshProgress)
    window.addEventListener(SUBSCRIPTION_REFRESH_STARTED_EVENT, handleSubscriptionRefreshStarted)
    document.addEventListener('visibilitychange', handleSubscriptionAutoRefreshVisibilityChange)
    if (process.env.IS_ELECTRON) {
      removeBackgroundResultsAvailableListener = window.ftElectron.subscriptionAutoRefresh.onBackgroundResultsAvailable(
        handleSubscriptionAutoRefreshVisibilityChange
      )
      removeSubscriptionAutoRefreshStateChangedListener = window.ftElectron.subscriptionAutoRefresh.onStateChanged(state => {
        if (!holdsSubscriptionRefreshLock()) applySubscriptionAutoRefreshState(state)
      })
      removeSubscriptionAutoRefreshCancelListener = window.ftElectron.subscriptionAutoRefresh.onCancelRequested(
        cancelSubscriptionRefresh
      )
      synchronizeSubscriptionRefreshInProgress()
      removeSubscriptionAutoRefreshActiveChangedListener = window.ftElectron.tabs.onActiveChanged((isActive) => {
        if (isActive) {
          synchronizeSubscriptionRefreshInProgress()
          refreshOverdueSubscriptionFeeds()
        }
      })
    } else {
      synchronizeSubscriptionRefreshInProgress()
    }
  }

  /** Lets the cancel action of the native refresh notification stop the refresh. */
  async function listenForNativeCancellation() {
    removeAndroidSubscriptionRefreshCancelledListener =
      await addAndroidSubscriptionRefreshCancelledListener(() => {
        cancelSubscriptionRefresh()
        // Only YouTube refreshes show the notification, but refreshing all
        // feeds refreshes the RSS feeds alongside them.
        cancelRssFeedsRefresh()
      })
  }

  function stop() {
    clearSubscriptionFeedAutoRefreshTimer()
    window.removeEventListener('online', refreshOverdueSubscriptionFeeds)
    window.removeEventListener('storage', handleSubscriptionAutoRefreshStorage)
    window.removeEventListener(SUBSCRIPTION_REFRESH_CANCELLED_EVENT, handleSubscriptionRefreshCancelled)
    window.removeEventListener(SUBSCRIPTION_REFRESH_COMPLETED_EVENT, handleSubscriptionRefreshCompleted)
    window.removeEventListener(SUBSCRIPTION_REFRESH_FINISHED_EVENT, handleSubscriptionRefreshFinished)
    window.removeEventListener(SUBSCRIPTION_REFRESH_PROGRESS_EVENT, handleSubscriptionRefreshProgress)
    window.removeEventListener(SUBSCRIPTION_REFRESH_STARTED_EVENT, handleSubscriptionRefreshStarted)
    document.removeEventListener('visibilitychange', handleSubscriptionAutoRefreshVisibilityChange)
    removeSubscriptionAutoRefreshActiveChangedListener?.()
    removeSubscriptionAutoRefreshCancelListener?.()
    removeSubscriptionAutoRefreshStateChangedListener?.()
    removeBackgroundResultsAvailableListener?.()
    removeAndroidSubscriptionRefreshCancelledListener?.()
    clearTimeout(androidSubscriptionRefreshStateTimer)
    androidSubscriptionRefreshStateVersion++
  }

  return { start, listenForNativeCancellation, stop }
}
