import { toRaw } from 'vue'
import {
  isRssUpcomingPremiere,
  isUpcomingPremiere,
  isVideoHiddenByPreferences,
  updateVideoListAfterProcessing
} from './subscriptionFilters'
import { enrichShortPublicationDates } from './api/short-publication'
import { parseSubscriptionRss, parseRssUpcomingInfo, isRssUpcomingPremiereCandidate } from './api/feed-rss'
import {
  clearSubscriptionChannelErrors,
  isSubscriptionChannelErrorShown,
  setSubscriptionChannelError,
  subscriptionChannelErrors
} from './subscriptionRefreshErrors'
import { isMissingChannelError } from './channels'
import store from '../store/index'
import { syncYouTubeSubscriptionsBeforeRefresh } from './youtube-sync'
import { usesInvidiousApi } from '../../apiBackends'
import {
  getInvidiousChannelLive,
  getInvidiousChannelShorts,
  getInvidiousChannelVideos,
  invidiousFetch,
  invidiousGetCommunityPosts,
  invidiousGetVideoInformation
} from './api/invidious'
import { fillYatteeShortDates } from './api/yattee'
import {
  getLocalChannel,
  getLocalChannelCommunity,
  getLocalChannelLiveStreams,
  getLocalChannelCollaborations,
  getLocalChannelVideos,
  getLocalSubscriptionPlaylistVideos,
  isLocalChannelRemovedError,
  isLocalPlaylistAlertError,
  localApiFetch,
  parseLocalChannelShorts
} from './api/local'
import { parseInRequestLanguage } from './youtube-text'
import {
  getInvidiousApiErrorMessage,
  showInvidiousFallbackToast,
  getChannelPlaylistId,
  openInternalPath,
  showApiErrorToast,
  showToast,
  showToastOnAllTabs,
} from './utils'
import { getSubscriptionsForFeed, listsSubscriptionChannelError } from './subscription-channels'
import { filterSubscriptionsForFeed } from './subscription-groups'
import {
  applyRssPremiereVerdict,
  collectResolvedNonPremiereVideoIds,
  lacksExactPublicationDates,
  mergeExactPublicationDates,
  mergeSubscriptionShortThumbnails,
  mergeUpcomingSubscriptionFeedPublished,
  reconcileFetchedSubscriptionEntries
} from './subscription-entries'
import { createSlots, mapConcurrently } from './concurrent-map'
import { waitUnlessAborted } from './abortable'
import { waitForPageGestures } from './pageGestures'
import { waitForPlaybackStartup } from './playbackStartup'
import { runBackgroundJob } from './background-jobs'
import { includeAutomaticDownloadChannels, startAutomaticDownloadsForChannel } from './automaticDownloads'
import { includeNotificationChannels, reportSubscriptionUploads } from './uploadNotifications'
import { getInvidiousSubscriptionPremiereUpdate, getLocalSubscriptionPremiereUpdate, shouldRefreshSubscriptionPremiere } from './subscription-premieres'
import { shouldShowProgressStartToast } from './progressPresentation'
import { cancelAndroidSubscriptionRefresh, finishAndroidSubscriptionRefresh, isAndroidSubscriptionRefreshActive } from './androidSubscriptionRefresh'
import { isRecoverableNetworkError } from './networkRecovery'
import { createSubscriptionNetworkRecovery, SubscriptionNetworkError } from './subscriptionNetworkRecovery'
import { buildRequestDiagnostic, formatRequestDiagnostic } from './api/requestDiagnostics'
import {
  canKeepSubscriptionFeedWithoutNewUploads,
  hasNoNewSubscriptionUploads,
  isSubscriptionFeedRecentlyFetched
} from './subscriptionUploadCheck'
import { selectSubscriptionCollaborationChecks } from './subscriptionCollaborationChecks'

const AUTO_REFRESH_TOAST_DURATION = 5000
// Kept in sync with ./subscriptionRefreshEvents.js so components listening for
// refresh events do not pull this module's API graph into the startup bundle.
// Unit tests evaluate this file without its imports, so it cannot import it.
export const SUBSCRIPTION_REFRESH_CHANNEL_EVENT = 'opentubex-subscription-refresh-channel'
export const SUBSCRIPTION_REFRESH_CANCELLED_EVENT = 'opentubex-subscription-refresh-cancelled'
export const SUBSCRIPTION_REFRESH_COMPLETED_EVENT = 'opentubex-subscription-refresh-completed'
export const SUBSCRIPTION_REFRESH_FINISHED_EVENT = 'opentubex-subscription-refresh-finished'
export const SUBSCRIPTION_REFRESH_LOCK_NAME = 'opentubex-subscription-refresh'
export const SUBSCRIPTION_REFRESH_PROGRESS_EVENT = 'opentubex-subscription-refresh-progress'
export const SUBSCRIPTION_REFRESH_STARTED_EVENT = 'opentubex-subscription-refresh-started'
export const SUBSCRIPTION_REFRESH_RESERVED_EVENT = 'opentubex-subscription-refresh-reserved'
export const SUBSCRIPTION_REFRESH_CANCEL_STORAGE_KEY = 'opentubex.subscriptionAutoRefresh.cancel'

// The tab id the Electron refresh lock was acquired with. Progress reports to the
// main process must use this id, as the active tab may change during the refresh.
let electronRefreshOwnerTabId = null
// Whether this renderer holds the refresh lock, from acquiring it until its
// release is done.
let refreshLockHeld = false

/**
 * Whether this renderer holds the shared refresh lock. Its own start, progress
 * and finish events keep its state current then, ahead of the shared state:
 * the main process can still deliver a progress broadcast after the refresh
 * has finished here, which would bring the finished refresh back until the
 * release reaches the renderer.
 */
export function holdsSubscriptionRefreshLock() {
  return refreshLockHeld
}

/**
 * Cancellation state of the refresh this renderer is running, if any.
 * `partial` refreshes only fetch some channels again, so they don't count as a refresh of the feed.
 * `pageOnlyChannels` tells whether a channel needed nothing but its channel page.
 * @type {{ cancelled: boolean, tab: 'videos' | 'shorts' | 'live' | 'posts', profileId: string, refreshId: number, controller: AbortController, slots: ReturnType<typeof createSlots>, pageOnlyChannels: Map<string, boolean>, lostConnection: SubscriptionNetworkError | null, errors: Map<string, Map<string, string>>, unavailableChannelIds: Set<string>, removedChannelIds: Set<string>, rateLimitedChannelIds: Set<string>, newErrorChannelIds: Set<string>, partial: boolean, networkRecovery: ReturnType<typeof createSubscriptionNetworkRecovery> | null } | null}
 */
let activeRefresh = null
let nextRefreshId = 0
/**
 * Controls the collaboration checks that run after a video refresh, if any.
 * @type {AbortController | null}
 */
let collaborationChecks = null
/** When the last collaboration check of a channel failed, by channel id */
const failedCollaborationChecks = new Map()
let rendererRefreshReserved = false

// Announced, so that requests to refresh can wait for a refresh that may turn
// out to fetch nothing, such as an automatic one when the app resumes.
function setRendererRefreshReserved(reserved) {
  rendererRefreshReserved = reserved
  window.dispatchEvent(new CustomEvent(SUBSCRIPTION_REFRESH_RESERVED_EVENT, { detail: reserved }))
}

// Incremented on every cancellation request, so that a cancellation is not
// missed when it arrives between two feed refreshes.
let cancelCount = 0

const SUBSCRIPTION_FETCH_BATCH_SIZE = 80
const SUBSCRIPTION_FETCH_BATCH_DELAY_MS = 2000
// Mobile WebViews deliver native HTTP responses over the UI thread. On Android,
// eight at once refresh faster than four without more slow frames, and sixteen
// gain nothing. iOS has not been measured.
const SUBSCRIPTION_FETCH_CONCURRENCY = process.env.IS_IOS ? 4 : 8
// The desktop app requests the channel pages of a whole batch at once and parses
// them in its utility process. Other requests keep the limit above, since YouTube
// answers bursts of RSS feed and watch page requests with HTTP 429.
const CHANNEL_PAGE_FETCH_CONCURRENCY = process.env.IS_ELECTRON ? SUBSCRIPTION_FETCH_BATCH_SIZE : SUBSCRIPTION_FETCH_CONCURRENCY
const RSS_ENRICHMENT_CONCURRENCY = 3
const UPLOAD_CACHE_ACTIONS = {
  videos: 'updateSubscriptionVideosCacheByChannel',
  shorts: 'updateSubscriptionShortsCacheByChannel',
  live: 'updateSubscriptionLiveCacheByChannel'
}
const RSS_ENRICHMENT_TIMEOUT_MS = 15_000
const COLLABORATION_CHECK_CONCURRENCY = 2
const COLLABORATION_CHECK_TIMEOUT_MS = 30_000

// YouTube's feeds can be down for hours, answering every request with 404,
// and rate limit large refreshes. After such failures, feed requests are
// skipped for a while and refreshes use the API instead.
const YOUTUBE_FEED_PAUSE_MS = 15 * 60 * 1000
const YOUTUBE_FEED_OUTAGE_FAILURES = 3
let youTubeFeedsPausedUntil = 0
let consecutiveYouTubeFeedFailures = 0
// Lets a paused feed take the fallbacks of a failed one without reporting an error
const youTubeFeedsPausedError = new Error('YouTube feeds are paused')

/**
 * Fetches a YouTube RSS feed. Resolves to null while feed requests are paused.
 * @param {string} query `channel_id=…` or `playlist_id=…`
 * @param {RequestInit & { nativeTimeoutMs?: number }} [init]
 */
async function fetchYouTubeFeed(query, init = { signal: activeRefresh?.controller.signal }) {
  if (Date.now() < youTubeFeedsPausedUntil) return null

  const response = await localApiFetch(
    `https://www.youtube.com/feeds/videos.xml?${query}`,
    process.env.IS_CAPACITOR ? { ...init, rawText: true } : init
  )
  // Playlist feeds of tabs a channel doesn't have are missing, while every
  // channel has a channel feed.
  const outageFailure = response.status >= 500 || (response.status === 404 && query.startsWith('channel_id='))
  if (response.ok) {
    consecutiveYouTubeFeedFailures = 0
  } else if (response.status === 429 || (outageFailure && ++consecutiveYouTubeFeedFailures >= YOUTUBE_FEED_OUTAGE_FAILURES)) {
    youTubeFeedsPausedUntil = Date.now() + YOUTUBE_FEED_PAUSE_MS
    consecutiveYouTubeFeedFailures = 0
  }
  return response
}

/**
 * Channel upload feeds shared by the feed refreshes of one refresh-all.
 * @type {Map<string, Promise<{ videoId: string, published: number, isShort?: boolean }[] | null>> | null}
 */
let sharedChannelUploads = null
/**
 * Channels that YouTube or Invidious reported as removed during one
 * refresh-all, with the errors that said so. The later feeds list them with
 * these errors instead of requesting them again.
 * @type {Map<string, Map<string, string>> | null}
 */
let sharedRemovedChannels = null
let sharedChannelRequestDepth = 0

/**
 * Refresh only due premieres, preserving the channel's full-refresh timestamp
 * and any newer cache data written while the request was in flight.
 * @param {() => boolean} isActive
 */
export async function refreshSubscriptionPremieres(isActive) {
  if (!store.getters.getSubscriptionCacheReady || store.getters.getSubscriptionFeedRefreshInProgress) return
  const profile = store.getters.getActiveProfile
  const channels = getSubscriptionsForFeed(profile.subscriptions, 'videos')
  for (const channel of channels) {
    if (!isActive() || store.getters.getActiveProfile._id !== profile._id) return
    const cache = store.getters.getVideoCache[channel.id]
    const entries = cache?.videos
    const candidates = entries?.filter(video => shouldRefreshSubscriptionPremiere(video, Date.now())) ?? []
    if (candidates.length === 0) continue
    const updates = new Map()
    await mapConcurrently(candidates, RSS_ENRICHMENT_CONCURRENCY, async video => {
      if (!isActive()) return
      try {
        const options = { signal: AbortSignal.timeout(RSS_ENRICHMENT_TIMEOUT_MS) }
        let update
        if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(store.getters.getBackendPreference)) {
          const url = `${store.getters.getApiServerUrl}/api/v1/videos/${encodeURIComponent(video.videoId)}`
          const response = await invidiousFetch(url, options.signal)
          if (!response.ok) return
          update = getInvidiousSubscriptionPremiereUpdate(await response.json(), video.videoId)
        } else {
          const response = await localApiFetch(`https://www.youtube.com/watch?v=${encodeURIComponent(video.videoId)}`, {
            ...options,
            headers: { 'Accept-Language': 'en-US' },
            nativeTimeoutMs: RSS_ENRICHMENT_TIMEOUT_MS
          })
          if (!response.ok) return
          update = getLocalSubscriptionPremiereUpdate(await response.text(), video.videoId)
        }
        if (update !== null) updates.set(video.videoId, update)
      } catch {
        // Keep the last known state and retry on the next poll.
      }
    })
    if (!isActive() || store.getters.getActiveProfile._id !== profile._id) return
    if (updates.size === 0 || store.getters.getVideoCache[channel.id]?.videos !== entries ||
      store.getters.getSubscriptionFeedRefreshInProgress) continue
    await store.dispatch('updateSubscriptionVideosCacheByChannel', {
      channelId: channel.id,
      videos: entries.map(video => updates.has(video.videoId) ? { ...video, ...updates.get(video.videoId) } : video),
      timestamp: cache.timestamp
    })
    notifySubscriptionChannelRefreshed('videos')
  }
}

/**
 * Stops the refresh running in this renderer after the channels that are
 * currently being fetched. Already fetched channels stay cached.
 */
export function cancelSubscriptionRefresh() {
  cancelCount++
  markActiveSubscriptionRefreshCancelled()
  collaborationChecks?.abort()
  // Native notifications also use this path, without requesting cancellation
  // again. A reopened renderer still needs to postpone its automatic refresh.
  if (process.env.IS_CAPACITOR && !activeRefresh && store.getters.getSubscriptionFeedRefreshInProgress) {
    window.dispatchEvent(new CustomEvent(SUBSCRIPTION_REFRESH_CANCELLED_EVENT, {
      detail: { tab: store.getters.getSubscriptionFeedRefreshTab, profileId: store.getters.getActiveProfile._id }
    }))
  }
}

function markActiveSubscriptionRefreshCancelled() {
  if (activeRefresh !== null && !activeRefresh.cancelled) {
    activeRefresh.cancelled = true
    activeRefresh.controller.abort()
    activeRefresh.networkRecovery?.cancel()
    window.dispatchEvent(new CustomEvent(SUBSCRIPTION_REFRESH_CANCELLED_EVENT, {
      detail: {
        tab: activeRefresh.tab,
        profileId: activeRefresh.profileId
      }
    }))
  }
}

/**
 * Cancels the refresh wherever it is running, as another window may own it.
 */
export function requestSubscriptionRefreshCancellation() {
  cancelSubscriptionRefresh()

  if (process.env.IS_CAPACITOR) {
    cancelAndroidSubscriptionRefresh()
  }

  if (process.env.IS_ELECTRON) {
    window.ftElectron.subscriptionAutoRefresh.cancel()
    return
  }

  try {
    localStorage.setItem(SUBSCRIPTION_REFRESH_CANCEL_STORAGE_KEY, `${Date.now()}-${cancelCount}`)
  } catch {
    // Only the refresh of this browser tab can be cancelled then.
  }
}

/**
 * Lets callers that refresh several feeds in a row notice a cancellation that
 * happened between two feeds, when no refresh was running.
 */
export function getSubscriptionRefreshCancelCount() {
  return cancelCount
}

function isRefreshCancelled() {
  return activeRefresh?.cancelled === true
}

/**
 * @template T
 * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
 * @param {string} profileId
 * @param {() => Promise<T>} refresh
 * @param {{ t: (key: string, named?: Record<string, unknown>, plural?: number) => string, channelIds?: string[] | null }} options
 * @returns {Promise<T | null>}
 */
async function withSubscriptionRefreshLock(tab, profileId, refresh, options) {
  // The store only mirrors the shared refresh state, and a progress update of
  // the feed that just finished can still arrive after it. Refresh all would
  // then skip its remaining feeds, so only the actual locks decide.
  if (rendererRefreshReserved) {
    return null
  }

  setRendererRefreshReserved(true)
  try {
    // Startup shows a trimmed feed cache and part of the history until it
    // reads the rest after the first paint. New entries are recognized against both.
    const cancelCountBeforeLoad = cancelCount
    await Promise.all([
      store.dispatch('ensureFullSubscriptionCacheLoaded'),
      store.dispatch('ensureHistoryLoaded'),
      store.dispatch('ensureSubscriptionSeenMarksLoaded'),
    ])
    // A cancel while the reads ran has no refresh to stop yet.
    if (cancelCount !== cancelCountBeforeLoad) return null
    return await runWithSubscriptionRefreshLock(tab, profileId, refresh, options)
  } finally {
    setRendererRefreshReserved(false)
  }
}

async function runWithSubscriptionRefreshLock(tab, profileId, refresh, { t, channelIds = null }) {
  if (process.env.IS_CAPACITOR && await isAndroidSubscriptionRefreshActive()) {
    return null
  }

  const cancelCountAtStart = cancelCount
  const refreshId = ++nextRefreshId
  const runRefresh = async () => {
    const controller = new AbortController()
    activeRefresh = {
      cancelled: false,
      errors: new Map(),
      unavailableChannelIds: new Set(),
      removedChannelIds: new Set(),
      rateLimitedChannelIds: new Set(),
      newErrorChannelIds: new Set(),
      partial: channelIds !== null,
      controller,
      slots: createSlots(SUBSCRIPTION_FETCH_CONCURRENCY),
      pageOnlyChannels: new Map(),
      lostConnection: null,
      tab,
      profileId,
      refreshId,
      networkRecovery: createSubscriptionNetworkRecovery({
        signal: controller.signal,
        allowFallback: process.env.SUPPORTS_LOCAL_API && store.getters.getBackendFallback
      })
    }
    window.dispatchEvent(new CustomEvent(SUBSCRIPTION_REFRESH_STARTED_EVENT, {
      detail: { tab, profileId, refreshId }
    }))

    if (cancelCount !== cancelCountAtStart) {
      markActiveSubscriptionRefreshCancelled()
    }

    try {
      return await refresh()
    } finally {
      activeRefresh.networkRecovery?.cancel()
      if (!activeRefresh.cancelled) {
        notifyNewSubscriptionChannelErrors(
          [...activeRefresh.newErrorChannelIds].map(channelId => ({ feed: tab, channelId })),
          t
        )
      }
      activeRefresh = null
      window.dispatchEvent(new CustomEvent(SUBSCRIPTION_REFRESH_FINISHED_EVENT, {
        detail: { tab, profileId, refreshId }
      }))
      if (process.env.IS_CAPACITOR) {
        // Finish native ownership before the next feed checks whether work is busy.
        await finishAndroidSubscriptionRefresh(refreshId)
      }
    }
  }

  if (process.env.IS_ELECTRON) {
    const ownerTabId = store.getters.getActiveTabId
    const acquired = await window.ftElectron.subscriptionAutoRefresh.acquire(ownerTabId, tab)
    if (!acquired) {
      return null
    }

    electronRefreshOwnerTabId = ownerTabId
    refreshLockHeld = true
    try {
      return await runRefresh()
    } finally {
      electronRefreshOwnerTabId = null
      try {
        await window.ftElectron.subscriptionAutoRefresh.release(ownerTabId)
      } finally {
        refreshLockHeld = false
      }
    }
  }

  if (navigator.locks) {
    let acquired = false
    try {
      return await navigator.locks.request(
        SUBSCRIPTION_REFRESH_LOCK_NAME,
        { ifAvailable: true },
        lock => {
          if (!lock) return null
          acquired = true
          refreshLockHeld = true
          return runRefresh()
        }
      )
    } finally {
      // The lock is released once the request settles
      if (acquired) refreshLockHeld = false
    }
  }

  // Without Web Locks, the synchronized state is the only sign of a refresh
  // in another browser tab
  return store.getters.getSubscriptionFeedRefreshInProgress ? null : runRefresh()
}

/**
 * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
 * @param {string} profileId
 */
function completeSubscriptionRefresh(tab, profileId) {
  if (activeRefresh?.partial) return
  dispatchSubscriptionRefreshCompleted(tab, profileId)
}

/**
 * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
 * @param {string} profileId
 */
function dispatchSubscriptionRefreshCompleted(tab, profileId) {
  const timestamp = Date.now()
  window.dispatchEvent(new CustomEvent(SUBSCRIPTION_REFRESH_COMPLETED_EVENT, {
    detail: { tab, profileId, timestamp }
  }))
}

/**
 * @param {number} percentage
 */
function setSubscriptionRefreshProgress(percentage) {
  window.dispatchEvent(new CustomEvent(SUBSCRIPTION_REFRESH_PROGRESS_EVENT, {
    detail: {
      percentage,
      ownerTabId: electronRefreshOwnerTabId,
      refreshId: activeRefresh?.refreshId
    }
  }))
}

/**
 * The channels that a feed refresh fetches: the feed's subscriptions, and the
 * channels whose uploads notify or download automatically.
 * @param {{ subscriptions: { id: string }[] }} profile
 * @param {'videos' | 'shorts' | 'live' | 'posts'} feed
 * @param {string[] | null} channelIds only these channels, or all when null
 */
function getRefreshedSubscriptionChannels(profile, feed, channelIds) {
  const subscriptions = getSubscriptionsForFeed(profile.subscriptions, feed)
  // Posts are never downloaded
  const channels = feed === 'posts' ? subscriptions : includeAutomaticDownloadChannels(subscriptions, feed)
  return onlyRequestedChannels(includeNotificationChannels(channels, feed), channelIds)
}

/**
 * Refreshes a feed of the profile active now. Without channels to fetch, such
 * as without subscriptions, the refresh only completes instead of starting,
 * which would show its progress and, on Android, its notification for nothing.
 * @template T
 * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
 * @param {{ t: (key: string, named?: Record<string, unknown>, plural?: number) => string, channelIds?: string[] | null, automatic?: boolean }} options
 * @param {(activeProfile: any, channels: { id: string }[]) => Promise<T>} refresh
 * @returns {Promise<T | [] | null>}
 */
function refreshSubscriptionFeedChannels(tab, options, refresh) {
  return withYouTubeSubscriptionChanges(options, async activeProfile => {
    const channels = getRefreshedSubscriptionChannels(activeProfile, tab, options.channelIds ?? null)
    if (channels.length === 0) {
      if (options.channelIds == null) dispatchSubscriptionRefreshCompleted(tab, activeProfile._id)
      return []
    }
    return withSubscriptionRefreshLock(tab, activeProfile._id, () => refresh(activeProfile, channels), options)
  })
}

/**
 * Refreshes the profile active now. With YouTube subscription sync on, the
 * changes on YouTube come in first, so the refresh includes added channels.
 * @template T
 * @param {{ channelIds?: string[] | null, automatic?: boolean }} options
 * @param {(activeProfile: any) => Promise<T>} refresh
 * @returns {Promise<T | null>}
 */
function withYouTubeSubscriptionChanges(options, refresh) {
  const activeProfile = store.getters.getActiveProfile
  const sync = options.channelIds == null ? syncYouTubeSubscriptionsBeforeRefresh(options.automatic === true) : null
  if (!sync) return refresh(activeProfile)
  // A refresh cancelled while the sync ran does not start.
  const cancelCountAtSync = cancelCount
  return sync.catch(error => console.error(error)).then(() => cancelCount !== cancelCountAtSync
    ? null
    : refresh(store.getters.profileById(activeProfile._id) ?? activeProfile))
}

/**
 * Lets the feed views render the channels that have been fetched so far,
 * instead of waiting for the whole refresh to finish.
 * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
 */
export function notifySubscriptionChannelRefreshed(tab) {
  window.dispatchEvent(new CustomEvent(SUBSCRIPTION_REFRESH_CHANNEL_EVENT, {
    detail: { tab }
  }))
}

/**
 * Keeps the channel's errors from this refresh for the error boxes above the feeds,
 * or clears its earlier ones when it loaded.
 * @param {NonNullable<typeof activeRefresh>} refresh
 * @param {{ id: string }} channel
 */
function recordSubscriptionChannelResult(refresh, channel) {
  const messages = refresh.errors.get(channel.id)
  if (!messages?.size) {
    clearSubscriptionChannelErrors(channel.id, [refresh.tab])
    return
  }

  if (refresh.removedChannelIds.has(channel.id)) sharedRemovedChannels?.set(channel.id, messages)
  const isNew = setSubscriptionChannelError(channel.id, refresh.tab, {
    reasons: [...new Set(messages.values())],
    trace: [...messages.keys()].join('\n'),
    unavailable: refresh.unavailableChannelIds.has(channel.id)
  })
  if (isNew) refresh.newErrorChannelIds.add(channel.id)
}

/**
 * Points to the error box when channels failed for the first time and the
 * user can't see the box already.
 * @param {{ feed: import('./subscriptionRefreshErrors').SubscriptionFeed, channelId: string }[]} errors
 * @param {(key: string, named?: Record<string, unknown>, plural?: number) => string} t
 */
export function notifyNewSubscriptionChannelErrors(errors, t) {
  // The box only lists the active profile's channels. Upload notifications,
  // automatic downloads, and background refreshes also fetch other profiles'
  // channels, and the user can switch profiles while a refresh runs.
  const profileChannels = new Map(store.getters.getActiveProfile.subscriptions.map(channel => [channel.id, channel]))
  const hiddenErrors = errors.filter(({ feed, channelId }) => {
    const channel = profileChannels.get(channelId)
    // The box leaves out feeds the user turned off for the channel while it was fetched,
    // and channels whose errors the user hid
    return channel !== undefined && listsSubscriptionChannelError(channel, feed) &&
      // A later refresh in the same import can load the channel again
      subscriptionChannelErrors.get(channelId)?.[feed] !== undefined &&
      !isSubscriptionChannelErrorShown(feed, channelId)
  })
  if (hiddenErrors.length === 0) return

  showToast({
    message: t('Subscriptions.Channel Errors.Toast'),
    icon: ['fas', 'circle-exclamation'],
    action: () => {
      // The toast can be clicked after switching profiles, so only consider
      // errors belonging to channels in the current profile.
      const activeSubscriptions = store.getters.getActiveProfile.subscriptions
      const activeChannelIds = new Set(activeSubscriptions.map(channel => channel.id))
      const relevantErrors = hiddenErrors.filter(({ channelId }) => activeChannelIds.has(channelId))
      if (relevantErrors.length > 0) {
        // The box only lists the channels shown by the active feed view
        const shownChannelIds = new Set(store.getters.getActiveFeedSubscriptions.map(channel => channel.id))
        if (!relevantErrors.every(({ channelId }) => shownChannelIds.has(channelId))) {
          const groups = store.getters.getSubscriptionGroupList ?? []
          const allChannelIds = new Set(
            filterSubscriptionsForFeed(activeSubscriptions, null, groups).map(channel => channel.id)
          )
          if (relevantErrors.every(({ channelId }) => allChannelIds.has(channelId))) {
            store.dispatch('selectSubscriptionGroup', null)
          } else {
            const groupsWithSets = groups.map(group => ({ group, ids: new Set(group.channelIds) }))
            const matchingGroup = groupsWithSets.find(({ ids }) => relevantErrors.every(({ channelId }) => ids.has(channelId)))?.group ??
              groupsWithSets.find(({ ids }) => ids.has(relevantErrors[0].channelId))?.group
            store.dispatch('selectSubscriptionGroup', matchingGroup?.id ?? null)
          }
        }
      }
      const { feed } = relevantErrors[0] ?? hiddenErrors[0]
      openInternalPath({
        path: '/subscriptions',
        query: { tab: feed === 'posts' ? 'community' : feed }
      })
    }
  })
}

/**
 * mapConcurrently waits for the channels in flight before it rejects, so the
 * refresh, and with it activeRefresh, outlives every worker.
 * @param {{ id: string }[]} channels
 * @param {(channel: any, backend?: string) => Promise<unknown>} fetchChannel
 * @param {Map<string, { channel: { id: string }, messages: Map<string, string>, unavailable: boolean }>} deferred
 *  the channels that failed in the first pass, with their errors, which are only listed when their retry fails or doesn't run
 * @param {boolean} retrying whether this is the retry pass
 * @param {() => void} onSettled called for each channel that loaded or whose errors were listed
 */
async function fetchSubscriptionsConcurrently(channels, fetchChannel, deferred, retrying, onSettled) {
  const refresh = activeRefresh
  const { signal } = refresh.controller
  await mapConcurrently(
    channels,
    CHANNEL_PAGE_FETCH_CONCURRENCY,
    async channel => {
      if (signal.aborted) return

      // An earlier feed of the same refresh-all found the channel removed
      const removedErrors = sharedRemovedChannels?.get(channel.id)
      if (removedErrors) {
        refresh.errors.set(channel.id, new Map(removedErrors))
        refresh.unavailableChannelIds.add(channel.id)
        refresh.removedChannelIds.add(channel.id)
        recordSubscriptionChannelResult(refresh, channel)
        onSettled()
        return
      }

      // Network recovery returns without fetching when the refresh is cancelled
      let fetched = false
      let skipped = false
      let attempted = false
      let preferredBackend
      // Holds a slot only during the attempt. Channels that wait for the network
      // would otherwise keep the one that probes it from finishing.
      const attempt = (useFallback = false) => refresh.slots.run(async () => {
        await waitForPlaybackStartup(signal)
        await waitForPageGestures(signal)
        // A failed or cancelled refresh stops waiting, while the recovery
        // script keeps running for playback.
        if (process.env.IS_ELECTRON && !signal.aborted) {
          await waitUnlessAborted(window.ftElectron.waitForIpBlockRecoveryScript(), signal)
        }

        // After a cancellation or failure, channels that haven't started yet are
        // skipped. After a cancellation, the ones in flight still finish and are cached.
        skipped = signal.aborted
        if (skipped) return

        // The user can switch the backend while the channel waits for its slot
        preferredBackend ??= store.getters.getBackendPreference
        const firstAttempt = !attempted
        attempted = true
        // The connection broke meanwhile, so wait for it with the other channels
        if (firstAttempt && refresh.lostConnection) throw refresh.lostConnection

        if (useFallback && usesInvidiousApi(preferredBackend)) showInvidiousFallbackToast(preferredBackend)
        try {
          await fetchChannel(channel, useFallback ? (preferredBackend === 'local' ? 'invidious' : 'local') : preferredBackend)
        } catch (error) {
          if (error instanceof SubscriptionNetworkError) refresh.lostConnection = error
          throw error
        }
        refresh.lostConnection = null
        fetched = true
      })
      try {
        if (refresh.networkRecovery) {
          await refresh.networkRecovery.run(attempt)
        } else {
          await attempt()
        }
      } catch (error) {
        if (refresh.cancelled) return
        // Stop the other channels in flight, so the failure is reported
        // without waiting for them to retry or recover.
        refresh.controller.abort()
        refresh.networkRecovery?.cancel()
        throw error
      }
      if (skipped) return

      const messages = refresh.errors.get(channel.id)
      // A retry that loaded replaces the first errors, also after a cancellation
      if (retrying && fetched && (!refresh.cancelled || !messages?.size)) deferred.delete(channel.id)
      if (!refresh.cancelled) {
        if (!retrying && messages?.size && !refresh.removedChannelIds.has(channel.id) &&
          !refresh.rateLimitedChannelIds.has(channel.id)) {
          // Errors such as HTTP 404 or 500 often go away on their own, so the
          // channel only gets listed when it fails again after the others.
          // A channel that YouTube reports as removed is listed right away,
          // and so is one that hit a rate limit, which a retry would extend.
          deferred.set(channel.id, { channel, messages, unavailable: refresh.unavailableChannelIds.has(channel.id) })
          refresh.errors.delete(channel.id)
          refresh.unavailableChannelIds.delete(channel.id)
        } else {
          recordSubscriptionChannelResult(refresh, channel)
          onSettled()
        }
      }

      // Let input and navigation tasks run between parsing/cache updates.
      await new Promise(resolve => setTimeout(resolve, 0))
    }
  )
}

/**
 * Lets the feed refreshes run by `refresh` share each channel's upload feed,
 * and which channels are removed.
 * @template T
 * @param {() => Promise<T>} refresh
 * @returns {Promise<T>}
 */
export async function withSharedChannelRequests(refresh) {
  // Another refresh can start before one ends, and shares its requests.
  if (sharedChannelRequestDepth++ === 0) {
    sharedChannelUploads = new Map()
    sharedRemovedChannels = new Map()
  }
  try {
    return await refresh()
  } finally {
    if (--sharedChannelRequestDepth === 0) {
      sharedChannelUploads = null
      sharedRemovedChannels = null
    }
  }
}

/**
 * Loads the newest uploads of all types from the channel's RSS feed.
 * Resolves to null when the feed is unavailable.
 * @param {string} channelId
 * @param {boolean} [invidious] whether to load Invidious' copy of the feed, which doesn't tell Shorts apart
 */
function getChannelUploads(channelId, invidious = false) {
  const shared = sharedChannelUploads
  const key = invidious ? `invidious:${channelId}` : channelId
  const existing = shared?.get(key)
  if (existing) return existing

  activeRefresh?.pageOnlyChannels.set(channelId, false)
  const promise = (async () => {
    if (invidious && !hasInvidiousRssFeeds()) return null
    const signal = AbortSignal.any([
      AbortSignal.timeout(RSS_ENRICHMENT_TIMEOUT_MS),
      ...(activeRefresh ? [activeRefresh.controller.signal] : [])
    ])
    const response = invidious
      ? await invidiousFetch(`${store.getters.getCurrentInvidiousInstanceUrl}/feed/channel/${channelId}`, signal)
      : await fetchYouTubeFeed(`channel_id=${channelId}`, { signal, nativeTimeoutMs: RSS_ENRICHMENT_TIMEOUT_MS })
    if (!response?.ok) return null
    const text = await response.text()
    const parsed = await parseRssFeedOffThread(text, channelId)
    return parsed.videos
  })().catch(() => null)

  if (shared) {
    shared.set(key, promise)
    // Let the next feed retry a failed check
    promise.then(uploads => {
      if (uploads === null && shared.get(key) === promise) shared.delete(key)
    })
  }
  return promise
}

/**
 * With Faster Subscription Refresh, returns the cache entry and the channel's
 * uploads when the entry can be kept because its upload feed lists nothing new
 * for it, otherwise null. A failed check
 * falls through to the full fetch, which handles the errors.
 * @param {'videos' | 'shorts' | 'live'} feed
 * @param {string} channelId
 * @param {string} backend
 */
async function getUnchangedSubscriptionFeed(feed, channelId, backend) {
  if (!store.getters.getFastSubscriptionRefresh || !process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backend)) return null
  // Without the setting, the full fetch drops the cached collaborations and
  // their schedule
  const cachedVideos = store.getters.getVideoCache[channelId]
  if (feed === 'videos' && store.getters.getIncludeSubscriptionCollaborations !== true &&
    (cachedVideos?.collaborationsCheckedAt != null || cachedVideos?.videos?.some(video => video.isCollaboration === true))) return null

  const getCaches = () => ({
    videos: store.getters.getVideoCache,
    shorts: store.getters.getShortsCache,
    live: store.getters.getLiveCache
  })
  if (!canKeepSubscriptionFeedWithoutNewUploads(getCaches()[feed][channelId], Date.now())) return null

  const uploads = await getChannelUploads(channelId)
  if (uploads === null) return null

  const caches = getCaches()
  const cacheEntry = caches[feed][channelId]
  const knownVideoIds = new Set(Object.values(caches)
    .flatMap(cache => cache[channelId]?.videos ?? [])
    .map(video => video.videoId))
  return canKeepSubscriptionFeedWithoutNewUploads(cacheEntry, Date.now()) &&
    hasNoNewSubscriptionUploads(feed, cacheEntry, uploads, knownVideoIds)
    ? { cacheEntry, uploads }
    : null
}

/**
 * Whether video refreshes also load the collaborations that other channels
 * uploaded, which needs an extra request for each channel's Home tab.
 */
function includesSubscriptionCollaborations() {
  return store.getters.getIncludeSubscriptionCollaborations === true &&
    !!process.env.SUPPORTS_LOCAL_API && !usesInvidiousApi(store.getters.getBackendPreference)
}

/**
 * After a video refresh, loads the Home tabs of a few channels that are due
 * for a collaboration check, see `selectSubscriptionCollaborationChecks`. The
 * refresh does not wait for this, and cancelling a refresh stops it. A failed
 * check is retried after the next refresh. Automatic downloads need the
 * refresh lock on desktop, so the found collaborations are downloaded by the
 * channel's next refresh, which passes them on with its cached entries.
 * @param {{ id: string }[]} channels
 */
async function checkSubscriptionCollaborations(channels) {
  if (collaborationChecks !== null || !includesSubscriptionCollaborations()) return
  const due = selectSubscriptionCollaborationChecks(channels, store.getters.getVideoCache, Date.now(), failedCollaborationChecks)
  if (due.length === 0) return

  const controller = new AbortController()
  collaborationChecks = controller
  const { signal } = controller
  try {
    await mapConcurrently(due, COLLABORATION_CHECK_CONCURRENCY, async channel => {
      await waitForPlaybackStartup(signal)
      if (signal.aborted || !includesSubscriptionCollaborations()) return

      let collaborations
      try {
        collaborations = await getLocalChannelCollaborations(
          channel.id,
          AbortSignal.any([signal, AbortSignal.timeout(COLLABORATION_CHECK_TIMEOUT_MS)])
        )
      } catch (error) {
        if (!signal.aborted) {
          failedCollaborationChecks.set(channel.id, Date.now())
          console.warn(`Failed to load the collaborations of ${channel.id}:`, error)
        }
        return
      }
      if (signal.aborted) return
      failedCollaborationChecks.delete(channel.id)

      const videos = await store.dispatch('updateSubscriptionCollaborationsByChannel', {
        channelId: channel.id,
        collaborations
      })
      if (videos == null) return
      reportSubscriptionUploads(channel.id, 'videos', videos)
      notifySubscriptionChannelRefreshed('videos')
    })
  } finally {
    collaborationChecks = null
  }
}

/**
 * Starts `checkSubscriptionCollaborations` without waiting for it, so the
 * refresh finishes without it.
 * @param {{ id: string }[]} channels
 */
function startSubscriptionCollaborationChecks(channels) {
  checkSubscriptionCollaborations(channels).catch(error => console.error(error))
}

/**
 * Keeps the cached feed of a channel without new uploads. Automatic downloads
 * and upload notifications still see it, so failed downloads are retried and
 * newly enabled notifications get their baseline as after a full fetch.
 * @param {'videos' | 'shorts' | 'live'} feed
 * @param {{ id: string }} channel
 * @param {string} backend
 * @param {(key: string, named?: Record<string, unknown>) => string} t
 * @returns {Promise<boolean>} Whether the cached feed was kept
 */
async function keepUnchangedSubscriptionFeed(feed, channel, backend, t) {
  const unchanged = await getUnchangedSubscriptionFeed(feed, channel.id, backend)
  if (unchanged === null) return false
  let { videos } = unchanged.cacheEntry
  if (store.getters.getShowExactPublishDates) {
    // Entries cached before the setting was on lack exact dates
    const dated = mergeExactPublicationDates(videos, unchanged.uploads)
    if (dated.some((video, index) => video !== videos[index])) {
      videos = dated
      await store.dispatch(UPLOAD_CACHE_ACTIONS[feed], { channelId: channel.id, videos, timestamp: unchanged.cacheEntry.timestamp })
      notifySubscriptionChannelRefreshed(feed)
    }
  }
  await startAutomaticDownloadsForChannel(channel, videos, feed, t, electronRefreshOwnerTabId)
  reportSubscriptionUploads(channel.id, feed, videos)
  return true
}

/**
 * @template {{ id: string }} T
 * @param {T[]} channels
 * @param {string[] | null} channelIds only these channels, or all when null
 * @returns {T[]}
 */
function onlyRequestedChannels(channels, channelIds) {
  if (channelIds === null) return channels
  const idSet = new Set(channelIds)
  return channels.filter(channel => idSet.has(channel.id))
}

/**
 * With Faster Subscription Refresh, automatic local API refreshes leave out
 * channels fetched moments ago, for example by another window or right before
 * a restart. Automatic downloads and upload notifications still see their
 * cached entries.
 * @template {{ id: string }} T
 * @param {T[]} channels
 * @param {'videos' | 'shorts' | 'live' | 'posts'} feed
 * @param {boolean} automatic
 * @param {(key: string, named?: Record<string, unknown>) => string} t
 * @returns {Promise<T[]>}
 */
async function omitRecentlyFetchedChannels(channels, feed, automatic, t) {
  if (
    !automatic ||
    !store.getters.getFastSubscriptionRefresh ||
    !process.env.SUPPORTS_LOCAL_API ||
    usesInvidiousApi(store.getters.getBackendPreference)
  ) {
    return channels
  }

  const cache = {
    videos: store.getters.getVideoCache,
    shorts: store.getters.getShortsCache,
    live: store.getters.getLiveCache,
    posts: store.getters.getPostsCache
  }[feed]
  const now = Date.now()
  const remaining = []
  for (const channel of channels) {
    const cacheEntry = cache[channel.id]
    if (!isSubscriptionFeedRecentlyFetched(cacheEntry, now)) {
      remaining.push(channel)
      continue
    }
    if (feed === 'posts') {
      reportSubscriptionUploads(channel.id, feed, cacheEntry.posts)
    } else {
      await startAutomaticDownloadsForChannel(channel, cacheEntry.videos, feed, t, electronRefreshOwnerTabId)
      reportSubscriptionUploads(channel.id, feed, cacheEntry.videos)
    }
  }
  return remaining
}

/**
 * Pauses between batches in proportion to the channels that needed more than
 * their channel page, as YouTube answers bursts of RSS feed and watch page
 * requests with HTTP 429. Channels kept unchanged after their upload check add
 * no delay either.
 * Channels that failed are fetched once more after all the others, and only
 * listed when that fails too, or doesn't happen because the refresh was
 * cancelled or failed. Every fetched channel of the last batch counts towards
 * the pause before that, which gives short outages time to pass.
 * @param {{ id: string }[]} channels
 * @param {(channel: any, backend?: string) => Promise<unknown>} fetchChannel Resolves to false when it kept the cached feed
 */
async function fetchSubscriptionsInBatches(channels, fetchChannel) {
  const refresh = activeRefresh
  let fetchedInBatch = 0
  let limitedInBatch = 0
  const countFetch = async (channel, backend) => {
    const result = await fetchChannel(channel, backend)
    if (result !== false) {
      fetchedInBatch++
      if (!refresh.pageOnlyChannels.get(channel.id)) limitedInBatch++
    }
    return result
  }
  let settled = 0
  const reportProgress = () => {
    settled++
    setSubscriptionRefreshProgress((settled / channels.length) * 100)
  }

  const fetchBatches = async (list, retrying) => {
    for (let index = 0; index < list.length; index += SUBSCRIPTION_FETCH_BATCH_SIZE) {
      if (isRefreshCancelled()) {
        break
      }

      const counted = retrying ? fetchedInBatch : limitedInBatch
      if (counted > 0) {
        const delay = SUBSCRIPTION_FETCH_BATCH_DELAY_MS * Math.min(counted / SUBSCRIPTION_FETCH_BATCH_SIZE, 1)
        await new Promise(resolve => setTimeout(resolve, delay))
      }

      fetchedInBatch = 0
      limitedInBatch = 0
      const batch = list.slice(index, index + SUBSCRIPTION_FETCH_BATCH_SIZE)
      await fetchSubscriptionsConcurrently(batch, countFetch, deferred, retrying, reportProgress)
    }
  }

  const deferred = new Map()
  try {
    await fetchBatches(channels, false)
    await fetchBatches([...deferred.values()].map(({ channel }) => channel), true)
  } finally {
    // Channels whose retry didn't run or finish keep their first errors
    for (const { channel, messages, unavailable } of deferred.values()) {
      refresh.errors.set(channel.id, messages)
      if (unavailable) refresh.unavailableChannelIds.add(channel.id)
      recordSubscriptionChannelResult(refresh, channel)
    }
  }
}

// Routine fallback notices stay quiet during bulk refreshes. Direct retries use
// showInvidiousFallbackToast so privacy warnings remain visible.
function showSubscriptionFallbackToast(options) {
  if (!activeRefresh) showToast(options)
}

/**
 * @param {{ id: string, name?: string }} channel
 * @param {unknown} error
 * @param {string} title
 * @param {{ category: string, backend: string }} context
 * @param {boolean | 'removed'} [unavailable] the channel seems to be deleted or terminated,
 * or `'removed'` when YouTube's or Invidious's API says so. Feeds also answer
 * 404 during outages, so only an API's answer skips the retry.
 */
function handleSubscriptionFetchError(channel, error, title, context, unavailable = isMissingChannelError(error) && 'removed') {
  if (activeRefresh?.controller.signal.aborted) throw error
  if (activeRefresh?.networkRecovery && isRecoverableNetworkError(error)) {
    // Let the shared queue probe both enabled backends after backoff without
    // cache writes, completion timestamps, or one toast per subscribed channel.
    throw new SubscriptionNetworkError(error)
  }

  const channelLabel = channel.name ? `${channel.name} (${channel.id})` : channel.id
  const details = buildRequestDiagnostic(error, context)
  const diagnostic = formatRequestDiagnostic(details)
  const message = `${channelLabel}: ${diagnostic}`

  console.error(`Failed to fetch subscription channel ${channelLabel}: ${diagnostic}`)
  if (activeRefresh) {
    if (!activeRefresh.errors.has(channel.id)) activeRefresh.errors.set(channel.id, new Map())
    activeRefresh.errors.get(channel.id).set(message, details.message)
    if (unavailable) activeRefresh.unavailableChannelIds.add(channel.id)
    if (unavailable === 'removed') activeRefresh.removedChannelIds.add(channel.id)
    if (error?.status === 429) activeRefresh.rateLimitedChannelIds.add(channel.id)
  } else {
    showApiErrorToast(title, message)
  }
}

export {
  isRssUpcomingPremiere,
  isUpcomingPremiere,
  isVideoHiddenByPreferences,
  updateVideoListAfterProcessing
}

/**
 * Video ids already known not to be premieres. Each lookup downloads a full
 * watch page and every refresh re-parses the same RSS entries, so without this
 * the same new uploads would be fetched again on every refresh. Only negative
 * results are cached: a video that isn't a premiere never becomes one, whereas
 * an upcoming premiere does eventually go live.
 * @type {Set<string>}
 */
const rssNonPremiereVideoIds = new Set()
// Far more than the entries every subscribed RSS feed lists at once, which are
// the only ones looked up again.
const MAX_RSS_NON_PREMIERE_VIDEO_IDS = 50_000

/** @param {string} videoId */
function rememberRssNonPremiere(videoId) {
  rssNonPremiereVideoIds.add(videoId)
  if (rssNonPremiereVideoIds.size > MAX_RSS_NON_PREMIERE_VIDEO_IDS) {
    rssNonPremiereVideoIds.delete(rssNonPremiereVideoIds.values().next().value)
  }
}
/** @type {Map<string, Promise<{ isUpcoming: boolean, failed?: boolean, isPremiere?: boolean, premiereDate?: Date }>>} */
const rssUpcomingInfoRequests = new Map()

let rssNonPremiereVideoIdsSeeded = false

/**
 * The set above only lives as long as the window, so every start used to
 * re-download a watch page for each recent upload that still reads as
 * 0 views - hundreds of them across a large subscription list. Enrichment
 * already writes its verdict into the entries the subscription cache
 * persists, so recover it from there instead of asking YouTube again.
 *
 * Runs once, on the first enrichment after the cache has loaded.
 */
function seedRssNonPremiereVideoIds() {
  if (rssNonPremiereVideoIdsSeeded || !store.getters.getSubscriptionCacheReady) {
    return
  }

  rssNonPremiereVideoIdsSeeded = true

  const resolved = collectResolvedNonPremiereVideoIds([
    toRaw(store.state.subscriptionCache.videoCache),
    toRaw(store.state.subscriptionCache.shortsCache),
    toRaw(store.state.subscriptionCache.liveCache)
  ])

  for (const videoId of resolved) {
    rememberRssNonPremiere(videoId)
  }
}

/**
 * @param {string} videoId
 */
function fetchRssVideoUpcomingInfo(videoId) {
  seedRssNonPremiereVideoIds()

  if (rssNonPremiereVideoIds.has(videoId)) {
    return Promise.resolve({ isUpcoming: false })
  }

  const inFlight = rssUpcomingInfoRequests.get(videoId)
  if (inFlight !== undefined) {
    return inFlight
  }

  const request = fetchRssVideoUpcomingInfoUncached(videoId).then((info) => {
    // A failed lookup says nothing about the video, so let the next refresh retry.
    if (!info.isUpcoming && !info.failed) {
      rememberRssNonPremiere(videoId)
    }
    return info
  }).finally(() => {
    rssUpcomingInfoRequests.delete(videoId)
  })

  rssUpcomingInfoRequests.set(videoId, request)
  return request
}

/**
 * @param {string} videoId
 */
async function fetchRssVideoUpcomingInfoUncached(videoId) {
  try {
    // Bounded because the enrichment workers await these one at a time: a
    // request that never settles would hold its worker forever, leaving the
    // channel's feed permanently unresolved. A timeout counts as a failed
    // lookup, so it is not cached and the next refresh tries again.
    const signal = AbortSignal.timeout(RSS_ENRICHMENT_TIMEOUT_MS)

    // Like the premiere poller, only contact YouTube directly with the local API
    if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(store.getters.getBackendPreference)) {
      const response = await invidiousFetch(`${store.getters.getApiServerUrl}/api/v1/videos/${encodeURIComponent(videoId)}`, signal)
      const video = response.ok ? await response.json() : null
      if (video?.videoId !== videoId) {
        return { isUpcoming: false, failed: true }
      }
      if (video.isUpcoming !== true) {
        return { isUpcoming: false }
      }
      return {
        isUpcoming: true,
        premiereDate: video.premiereTimestamp > 0 ? new Date(video.premiereTimestamp * 1000) : undefined
      }
    }

    const response = await localApiFetch(
      `https://www.youtube.com/watch?v=${videoId}`,
      {
        signal,
        nativeTimeoutMs: RSS_ENRICHMENT_TIMEOUT_MS,
      }
    )

    if (!response.ok) {
      return { isUpcoming: false, failed: true }
    }

    return parseRssUpcomingInfo(await response.text())
  } catch {
    return { isUpcoming: false, failed: true }
  }
}

/**
 * @param {any} video
 */
async function enrichRssVideoIfNeeded(video) {
  if (!isRssUpcomingPremiereCandidate(video.viewCount)) {
    return video
  }

  return applyRssPremiereVerdict(video, await fetchRssVideoUpcomingInfo(video.videoId))
}

/**
 * Restore missing Local Shorts dates before importing native background
 * results. `newOnly` applies to the playlist, like in foreground refreshes.
 * @param {any[]} entries
 * @param {string} channelId
 * @param {boolean} [newOnly]
 */
export function enrichSubscriptionShortDates(entries, channelId, newOnly = false) {
  // Not part of a refresh, so cancelling one doesn't stop the import
  return fillLocalShortDates(entries, channelId, newOnly, null)
}

/** Enrich imported RSS entries using the same cache and limits as foreground refreshes. */
export function enrichSubscriptionRssEntries(entries) {
  return mapConcurrently(entries, RSS_ENRICHMENT_CONCURRENCY, entry =>
    entry.isRSS && entry.isUpcoming == null ? enrichRssVideoIfNeeded(entry) : entry)
}

async function parseRssFeedOffThread(rssString, channelId) {
  if (process.env.IS_ELECTRON) {
    return await window.ftElectron.subscriptionAutoRefresh.processFeed({ format: 'rss', text: rssString, channelId })
      .catch(() => parseSubscriptionRss(rssString, channelId))
  }
  if (process.env.IS_CAPACITOR) {
    return await runBackgroundJob('processSubscriptionFeed', { format: 'rss', text: rssString, channelId })
      .catch(() => parseSubscriptionRss(rssString, channelId))
  }
  return parseSubscriptionRss(rssString, channelId)
}

/**
 * @param {string} rssString
 * @param {string} channelId
 */
export async function parseYouTubeRSSFeed(rssString, channelId) {
  // A body that is not a feed (consent page, bot challenge, truncated response)
  // must surface as an error so the caller keeps the cached entries and falls
  // back, instead of treating it as a channel without videos.
  const { name: channelName, videos } = process.env.IS_ELECTRON
    ? await window.ftElectron.subscriptionAutoRefresh.processFeed({ format: 'rss', text: rssString, channelId })
        .catch(() => parseSubscriptionRss(rssString, channelId))
    : process.env.IS_CAPACITOR
      ? await runBackgroundJob('processSubscriptionFeed', { format: 'rss', text: rssString, channelId })
          .catch(() => parseSubscriptionRss(rssString, channelId))
      : parseSubscriptionRss(rssString, channelId)

  return {
    name: channelName,
    // Enrichment downloads a watch page per candidate, so cap how many of them
    // a single channel can have in flight at once.
    videos: await enrichSubscriptionRssEntries(videos)
  }
}

/**
 * YouTube's pages and Invidious only tell how long ago a video came out, so
 * exact dates come from the channel's upload feed. They are looked up when the
 * cards show them, or when scheduled entries stay at their announcement position.
 * @param {'videos' | 'live'} feed
 * @param {string} channelId
 * @param {object[]} videos
 * @param {boolean} [invidious] whether to ask Invidious instead of YouTube
 */
export async function enrichScrapedPublicationDates(
  feed,
  channelId,
  videos,
  invidious = !process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(store.getters.getBackendPreference)
) {
  const { getShowExactPublishDates, getShowScheduledLiveStreamsFirst, getLiveCache, getVideoCache } = store.getters
  const needsAnnouncements = !invidious && !getShowScheduledLiveStreamsFirst &&
    videos.some(video => video.isUpcoming === true || video.premiere === true)
  const needsExactDates = getShowExactPublishDates &&
    lacksExactPublicationDates(videos, (feed === 'live' ? getLiveCache : getVideoCache)[channelId]?.videos)
  if (!needsAnnouncements && !needsExactDates) return videos

  const lookup = getChannelUploads(channelId, invidious)
  // Cancelling the refresh must not wait for this optional lookup, not even for its parsing.
  const uploads = activeRefresh ? await waitUnlessAborted(lookup, activeRefresh.controller.signal) : await lookup
  if (uploads == null) return videos

  const positioned = needsAnnouncements ? mergeUpcomingSubscriptionFeedPublished(videos, uploads) : videos
  return getShowExactPublishDates ? mergeExactPublicationDates(positioned, uploads) : positioned
}

/**
 * @param {{
 *  t: (key: string, named?: Record<string, unknown>) => string,
 *  showStartToast?: boolean,
 *  automatic?: boolean,
 *  channelIds?: string[] | null
 * }} options
 */
export function refreshSubscriptionVideosFromRemote(options) {
  return refreshSubscriptionFeedChannels('videos', options, (activeProfile, channels) =>
    refreshSubscriptionVideosFromRemoteUnlocked(options, activeProfile, channels))
}

async function refreshSubscriptionVideosFromRemoteUnlocked({
  t,
  showStartToast = false,
  automatic = false
}, activeProfile, requestedChannels) {
  const subscriptionList = await omitRecentlyFetchedChannels(
    requestedChannels,
    'videos',
    automatic,
    t
  )
  if (subscriptionList.length === 0) {
    // Cancelled while handing on the cached feeds of the omitted channels
    if (isRefreshCancelled()) return null
    completeSubscriptionRefresh('videos', activeProfile._id)
    // Channels whose uploads were fetched recently can still be due
    startSubscriptionCollaborationChecks(requestedChannels)
    return []
  }

  store.commit('setSubscriptionFeedRefreshInProgress', true)
  setSubscriptionRefreshProgress(0)

  if (showStartToast && shouldShowProgressStartToast(store.getters.getEffectiveShowProgressBarToast)) {
    showToastOnAllTabs(t('Subscriptions.Refreshing Subscription Videos'), AUTO_REFRESH_TOAST_DURATION, ['fas', 'arrows-rotate'])
  }

  const subscriptionUpdates = []
  const useRss = store.getters.getUseRssFeeds

  try {
    const fetchChannel = async (channel, backend = store.getters.getBackendPreference) => {
      if (await keepUnchangedSubscriptionFeed('videos', channel, backend, t)) {
        return false
      }

      let videos, name, thumbnailUrl, handle

      if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backend)) {
        if (useRss && hasInvidiousRssFeeds()) {
          ({ videos, name, thumbnailUrl, handle } = await getChannelVideosInvidiousRSS(channel, t))
        } else {
          ({ videos, name, thumbnailUrl, handle } = await getChannelVideosInvidiousScraper(channel, t))
        }
      } else {
        if (useRss) {
          ({ videos, name, thumbnailUrl, handle } = await getChannelVideosLocalRSS(channel, t))
        } else {
          ({ videos, name, thumbnailUrl, handle } = await getChannelVideosLocalScraper(channel, t))
        }
      }

      if (videos != null) {
        activeRefresh.errors.delete(channel.id)
        await waitForPageGestures(activeRefresh.controller.signal)
        const previousCache = store.getters.getVideoCache[channel.id]
        // New entries are recognized by their position before cached ones,
        // so the collaborations that follow the uploads are left out
        videos = reconcileFetchedSubscriptionEntries(
          videos,
          previousCache?.videos?.filter(video => video.isCollaboration !== true),
          'videoId',
          previousCache?.timestamp,
          store.getters.getHistoryCacheById
        )
        await store.dispatch('updateSubscriptionVideosCacheByChannel', {
          channelId: channel.id,
          videos
        })
        // With the collaborations that the write kept
        videos = store.getters.getVideoCache[channel.id]?.videos ?? videos
        await startAutomaticDownloadsForChannel(channel, videos, 'videos', t, electronRefreshOwnerTabId)
        reportSubscriptionUploads(channel.id, 'videos', videos)
        notifySubscriptionChannelRefreshed('videos')
      }

      if (name || thumbnailUrl || handle) {
        subscriptionUpdates.push({
          channelId: channel.id,
          channelName: name,
          channelThumbnailUrl: thumbnailUrl,
          channelHandle: handle
        })
      }
    }

    await fetchSubscriptionsInBatches(subscriptionList, fetchChannel)

    store.dispatch('batchUpdateSubscriptionDetails', subscriptionUpdates)

    if (isRefreshCancelled()) {
      return null
    }

    completeSubscriptionRefresh('videos', activeProfile._id)
    startSubscriptionCollaborationChecks(requestedChannels)

    return []
  } finally {
    store.commit('setSubscriptionFeedRefreshInProgress', false)
  }
}

/**
 * @param {{
 *  t: (key: string, named?: Record<string, unknown>) => string,
 *  showStartToast?: boolean,
 *  automatic?: boolean,
 *  channelIds?: string[] | null
 * }} options
 */
export function refreshSubscriptionShortsFromRemote(options) {
  return refreshSubscriptionFeedChannels('shorts', options, (activeProfile, channels) =>
    refreshSubscriptionShortsFromRemoteUnlocked(options, activeProfile, channels))
}

async function refreshSubscriptionShortsFromRemoteUnlocked({
  t,
  showStartToast = false,
  automatic = false
}, activeProfile, requestedChannels) {
  const subscriptionList = await omitRecentlyFetchedChannels(
    requestedChannels,
    'shorts',
    automatic,
    t
  )
  if (subscriptionList.length === 0) {
    if (isRefreshCancelled()) return null
    completeSubscriptionRefresh('shorts', activeProfile._id)
    return []
  }

  store.commit('setSubscriptionFeedRefreshInProgress', true)
  setSubscriptionRefreshProgress(0)

  if (showStartToast && shouldShowProgressStartToast(store.getters.getEffectiveShowProgressBarToast)) {
    showToastOnAllTabs(t('Subscriptions.Refreshing Subscription Shorts'), AUTO_REFRESH_TOAST_DURATION, ['fas', 'arrows-rotate'])
  }

  const subscriptionUpdates = []

  try {
    await fetchSubscriptionsInBatches(subscriptionList, async (channel, backend = store.getters.getBackendPreference) => {
      if (await keepUnchangedSubscriptionFeed('shorts', channel, backend, t)) {
        return false
      }

      let videos, name

      if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backend)) {
        ({ videos, name } = hasInvidiousRssFeeds()
          ? await getChannelShortsInvidious(channel, t)
          : await getChannelShortsYattee(channel, t))
      } else {
        ({ videos, name } = await getChannelShortsLocal(channel, t))
      }

      if (videos != null) {
        activeRefresh.errors.delete(channel.id)
        await waitForPageGestures(activeRefresh.controller.signal)
        const previousCache = store.getters.getShortsCache[channel.id]
        videos = reconcileFetchedSubscriptionEntries(
          videos,
          previousCache?.videos,
          'videoId',
          previousCache?.timestamp,
          store.getters.getHistoryCacheById
        )
        await store.dispatch('updateSubscriptionShortsCacheByChannel', {
          channelId: channel.id,
          videos
        })
        await startAutomaticDownloadsForChannel(channel, videos, 'shorts', t, electronRefreshOwnerTabId)
        reportSubscriptionUploads(channel.id, 'shorts', videos)
        notifySubscriptionChannelRefreshed('shorts')
      }

      if (name) {
        subscriptionUpdates.push({
          channelId: channel.id,
          channelName: name
        })
      }
    })

    store.dispatch('batchUpdateSubscriptionDetails', subscriptionUpdates)

    if (isRefreshCancelled()) {
      return null
    }

    completeSubscriptionRefresh('shorts', activeProfile._id)

    return []
  } finally {
    store.commit('setSubscriptionFeedRefreshInProgress', false)
  }
}

/**
 * @param {{
 *  t: (key: string, named?: Record<string, unknown>) => string,
 *  showStartToast?: boolean,
 *  automatic?: boolean,
 *  channelIds?: string[] | null
 * }} options
 */
export function refreshSubscriptionLiveFromRemote(options) {
  return refreshSubscriptionFeedChannels('live', options, (activeProfile, channels) =>
    refreshSubscriptionLiveFromRemoteUnlocked(options, activeProfile, channels))
}

async function refreshSubscriptionLiveFromRemoteUnlocked({
  t,
  showStartToast = false,
  automatic = false
}, activeProfile, requestedChannels) {
  const subscriptionList = await omitRecentlyFetchedChannels(
    requestedChannels,
    'live',
    automatic,
    t
  )
  if (subscriptionList.length === 0) {
    if (isRefreshCancelled()) return null
    completeSubscriptionRefresh('live', activeProfile._id)
    return []
  }

  store.commit('setSubscriptionFeedRefreshInProgress', true)
  setSubscriptionRefreshProgress(0)

  if (showStartToast && shouldShowProgressStartToast(store.getters.getEffectiveShowProgressBarToast)) {
    showToastOnAllTabs(t('Subscriptions.Refreshing Subscription Live Streams'), AUTO_REFRESH_TOAST_DURATION, ['fas', 'arrows-rotate'])
  }

  const subscriptionUpdates = []
  const useRss = store.getters.getUseRssFeeds

  try {
    const fetchChannel = async (channel, backend = store.getters.getBackendPreference) => {
      if (await keepUnchangedSubscriptionFeed('live', channel, backend, t)) {
        return false
      }

      let videos, name, thumbnailUrl, handle

      if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backend)) {
        if (useRss && hasInvidiousRssFeeds()) {
          ({ videos, name, thumbnailUrl, handle } = await getChannelLiveInvidiousRSS(channel, t))
        } else {
          ({ videos, name, thumbnailUrl, handle } = await getChannelLiveInvidious(channel, t))
        }
      } else {
        if (useRss) {
          ({ videos, name, thumbnailUrl, handle } = await getChannelLiveLocalRSS(channel, t))
        } else {
          ({ videos, name, thumbnailUrl, handle } = await getChannelLiveLocal(channel, t))
        }
      }

      if (videos != null) {
        activeRefresh.errors.delete(channel.id)
        await waitForPageGestures(activeRefresh.controller.signal)
        const previousCache = store.getters.getLiveCache[channel.id]
        videos = reconcileFetchedSubscriptionEntries(
          videos,
          previousCache?.videos,
          'videoId',
          previousCache?.timestamp,
          store.getters.getHistoryCacheById
        )
        await store.dispatch('updateSubscriptionLiveCacheByChannel', {
          channelId: channel.id,
          videos
        })
        await startAutomaticDownloadsForChannel(channel, videos, 'live', t, electronRefreshOwnerTabId)
        reportSubscriptionUploads(channel.id, 'live', videos)
        notifySubscriptionChannelRefreshed('live')
      }

      if (name || thumbnailUrl || handle) {
        subscriptionUpdates.push({
          channelId: channel.id,
          channelName: name,
          channelThumbnailUrl: thumbnailUrl,
          channelHandle: handle
        })
      }
    }

    await fetchSubscriptionsInBatches(subscriptionList, fetchChannel)

    store.dispatch('batchUpdateSubscriptionDetails', subscriptionUpdates)

    if (isRefreshCancelled()) {
      return null
    }

    completeSubscriptionRefresh('live', activeProfile._id)

    return []
  } finally {
    store.commit('setSubscriptionFeedRefreshInProgress', false)
  }
}

/**
 * @param {{
 *  t: (key: string, named?: Record<string, unknown>) => string,
 *  showStartToast?: boolean,
 *  automatic?: boolean,
 *  channelIds?: string[] | null
 * }} options
 */
export function refreshSubscriptionPostsFromRemote(options) {
  return refreshSubscriptionFeedChannels('posts', options, (activeProfile, channels) =>
    refreshSubscriptionPostsFromRemoteUnlocked(options, activeProfile, channels))
}

async function refreshSubscriptionPostsFromRemoteUnlocked({
  t,
  showStartToast = false,
  automatic = false
}, activeProfile, requestedChannels) {
  const subscriptionList = await omitRecentlyFetchedChannels(
    requestedChannels,
    'posts',
    automatic,
    t
  )
  if (subscriptionList.length === 0) {
    if (isRefreshCancelled()) return null
    completeSubscriptionRefresh('posts', activeProfile._id)
    return []
  }

  // Yattee servers have no posts, so only the local API fallback can load them
  if (store.getters.getBackendPreference === 'yattee') {
    if (!process.env.SUPPORTS_LOCAL_API || !store.getters.getBackendFallback) {
      completeSubscriptionRefresh('posts', activeProfile._id)
      return []
    }
    showInvidiousFallbackToast('yattee')
  }

  store.commit('setSubscriptionFeedRefreshInProgress', true)
  setSubscriptionRefreshProgress(0)

  if (showStartToast && shouldShowProgressStartToast(store.getters.getEffectiveShowProgressBarToast)) {
    showToastOnAllTabs(t('Subscriptions.Refreshing Subscription Posts'), AUTO_REFRESH_TOAST_DURATION, ['fas', 'arrows-rotate'])
  }

  const subscriptionUpdates = []

  try {
    const processChannel = async (channel, backend = store.getters.getBackendPreference) => {
      let posts

      if (backend === 'yattee') {
        // Yattee servers have no posts, so only the fallback can load them
        posts = await getChannelPostsLocal(channel, t)
      } else if (!process.env.SUPPORTS_LOCAL_API || backend === 'invidious') {
        posts = await getChannelPostsInvidious(channel, t)
      } else {
        posts = await getChannelPostsLocal(channel, t)
      }

      if (posts === null) return
      activeRefresh.errors.delete(channel.id)
      await waitForPageGestures(activeRefresh.controller.signal)
      const previousCache = store.getters.getPostsCache[channel.id]
      posts = reconcileFetchedSubscriptionEntries(
        posts,
        previousCache?.posts,
        'postId',
        previousCache?.timestamp
      )
      await store.dispatch('updateSubscriptionPostsCacheByChannel', {
        channelId: channel.id,
        posts
      })
      reportSubscriptionUploads(channel.id, 'posts', posts)
      notifySubscriptionChannelRefreshed('posts')

      const channelPost = posts.find(post => post.authorId === channel.id)
      if (channelPost) {
        let thumbnailUrl = channelPost.authorThumbnails?.[0]?.url

        if (thumbnailUrl?.startsWith('//')) {
          thumbnailUrl = 'https:' + thumbnailUrl
        }

        if (channelPost.author || thumbnailUrl) {
          subscriptionUpdates.push({
            channelId: channel.id,
            channelName: channelPost.author,
            channelThumbnailUrl: thumbnailUrl
          })
        }
      }
    }

    await fetchSubscriptionsInBatches(subscriptionList, processChannel)

    store.dispatch('batchUpdateSubscriptionDetails', subscriptionUpdates)

    if (isRefreshCancelled()) {
      return null
    }

    completeSubscriptionRefresh('posts', activeProfile._id)

    return []
  } finally {
    store.commit('setSubscriptionFeedRefreshInProgress', false)
  }
}

/**
 * Fetches the given feeds of the given channels again, one refresh per feed.
 * @param {{ id: string, feeds: ('videos' | 'shorts' | 'live' | 'posts')[] }[]} channels
 * @param {(key: string, named?: Record<string, unknown>) => string} t
 */
export async function retrySubscriptionChannels(channels, t) {
  const refreshers = {
    videos: refreshSubscriptionVideosFromRemote,
    shorts: refreshSubscriptionShortsFromRemote,
    live: refreshSubscriptionLiveFromRemote,
    posts: refreshSubscriptionPostsFromRemote
  }
  const cancelCountAtStart = cancelCount
  for (const [feed, refresh] of Object.entries(refreshers)) {
    const channelIds = channels.filter(channel => channel.feeds.includes(feed)).map(channel => channel.id)
    if (channelIds.length === 0) continue
    // Cancelled, also between two feeds, or another refresh is running
    if (cancelCount !== cancelCountAtStart || await refresh({ t, channelIds }) === null) return
  }
}

/**
 * Requests a channel page for a refresh, and the further pages of the same API
 * that a few channels need. The channel gives up its slot until they arrive, so
 * a whole batch can wait for its pages together.
 * @template T
 * @param {{ id: string }} channel
 * @param {number} failedAttempts how many other sources were asked before
 * @param {() => Promise<T>} request
 * @returns {Promise<T>}
 */
async function requestChannelPage(channel, failedAttempts, request) {
  const refresh = activeRefresh
  if (!refresh) return request()
  const page = await refresh.slots.runWithoutSlot(request)
  if (failedAttempts === 0 && !refresh.pageOnlyChannels.has(channel.id)) refresh.pageOnlyChannels.set(channel.id, true)
  return page
}

async function getChannelPostsLocal(channel, t, failedAttempts = 0) {
  try {
    return await requestChannelPage(channel, failedAttempts, () => getLocalChannelCommunity(channel.id, activeRefresh?.controller.signal))
  } catch (err) {
    // Other backends can't load a removed channel either
    const removed = isLocalChannelRemovedError(err)
    handleSubscriptionFetchError(channel, err, t('Local API Error (Click to copy)'), {
      category: 'subscription posts',
      backend: 'local API'
    }, removed ? 'removed' : undefined)

    if (!removed && store.getters.getBackendPreference === 'local' && store.getters.getBackendFallback) {
      showSubscriptionFallbackToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      return await getChannelPostsInvidious(channel, t)
    }

    return null
  }
}

async function getChannelPostsInvidious(channel, t) {
  try {
    const result = await invidiousGetCommunityPosts(channel.id, null, activeRefresh?.controller.signal)

    return result.posts
  } catch (err) {
    handleSubscriptionFetchError(channel, err, t('Invidious API Error (Click to copy)'), {
      category: 'subscription posts',
      backend: 'Invidious API'
    })

    if (
      process.env.SUPPORTS_LOCAL_API &&
      store.getters.getBackendPreference === 'invidious' &&
      store.getters.getBackendFallback
    ) {
      showInvidiousFallbackToast('invidious')
      return await getChannelPostsLocal(channel, t, 1)
    }

    return null
  }
}

async function getChannelVideosLocalScraper(channel, t, failedAttempts = 0) {
  try {
    const result = await requestChannelPage(channel, failedAttempts, () => getLocalChannelVideos(channel.id, false, activeRefresh?.controller.signal))

    return {
      ...result,
      videos: await enrichScrapedPublicationDates('videos', channel.id, result.videos, false)
    }
  } catch (err) {
    // Other backends can't load a removed channel either
    const removed = isLocalChannelRemovedError(err)
    handleSubscriptionFetchError(channel, err, t('Local API Error (Click to copy)'), {
      category: 'subscription videos',
      backend: 'local API'
    }, removed ? 'removed' : undefined)
    if (removed) return { videos: null }

    switch (failedAttempts) {
      case 0:
        return await getChannelVideosLocalRSS(channel, t, failedAttempts + 1)
      case 1:
        if (store.getters.getBackendFallback) {
          showSubscriptionFallbackToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
          return await getChannelVideosInvidiousScraper(channel, t, failedAttempts + 1)
        }
        return { videos: null }
      case 2:
        return await getChannelVideosLocalRSS(channel, t, failedAttempts + 1)
      default:
        return { videos: null }
    }
  }
}

/**
 * Reject HTTP failures before trying to parse an error page as RSS.
 * @param {Response} response
 * @param {string} [source] what was requested, for the error message
 */
function checkSubscriptionFeedResponse(response, source = 'Subscription feed') {
  if (response.status >= 400) {
    const error = new Error(`${source} returned HTTP ${response.status}`)
    error.status = response.status
    throw error
  }
}

async function getChannelVideosLocalRSS(channel, t, failedAttempts = 0) {
  const playlistId = getChannelPlaylistId(channel.id, 'videos', 'newest')

  try {
    const response = await fetchYouTubeFeed(`playlist_id=${playlistId}`)
    if (response === null) throw youTubeFeedsPausedError

    if (response.status === 404) {
      // RSS can return 404 for channels that still exist. Verify through
      // the API instead of treating a second RSS response as channel removal.
      return await getChannelVideosLocalScraper(channel, t, 3)
    }

    checkSubscriptionFeedResponse(response)
    return await parseYouTubeRSSFeed(await response.text(), channel.id)
  } catch (error) {
    if (error !== youTubeFeedsPausedError) {
      handleSubscriptionFetchError(channel, error, t('Local API Error (Click to copy)'), {
        category: 'subscription videos',
        backend: 'YouTube RSS'
      })
    }

    switch (failedAttempts) {
      case 0:
        return await getChannelVideosLocalScraper(channel, t, failedAttempts + 1)
      case 1:
        if (store.getters.getBackendFallback) {
          showSubscriptionFallbackToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
          return await getChannelVideosInvidiousRSS(channel, t, failedAttempts + 1)
        }
        return { videos: null }
      case 2:
        return await getChannelVideosLocalScraper(channel, t, failedAttempts + 1)
      default:
        return { videos: null }
    }
  }
}

async function getChannelVideosInvidiousScraper(channel, t, failedAttempts = 0) {
  try {
    const result = await getInvidiousChannelVideos(channel.id, undefined, undefined, { signal: activeRefresh?.controller.signal })
    let name

    if (result.videos.length > 0) {
      name = result.videos.find(video => video.type === 'video' && video.author)?.author
    }

    return {
      name,
      videos: await enrichScrapedPublicationDates('videos', channel.id, result.videos, true)
    }
  } catch (err) {
    handleSubscriptionFetchError(channel, err, getInvidiousApiErrorMessage(store.getters.getBackendPreference), {
      category: 'subscription videos',
      backend: 'Invidious API'
    })

    if (!hasInvidiousRssFeeds()) {
      if (process.env.SUPPORTS_LOCAL_API && store.getters.getBackendFallback) {
        showInvidiousFallbackToast('yattee')
        // Skips the local API's own fallback to Invidious
        return await getChannelVideosLocalScraper(channel, t, 2)
      }
      return { videos: null }
    }

    switch (failedAttempts) {
      case 0:
        return await getChannelVideosInvidiousRSS(channel, t, failedAttempts + 1)
      case 1:
        if (process.env.SUPPORTS_LOCAL_API && store.getters.getBackendFallback) {
          showInvidiousFallbackToast('invidious')
          return await getChannelVideosLocalScraper(channel, t, failedAttempts + 1)
        }
        return { videos: null }
      case 2:
        return await getChannelVideosInvidiousRSS(channel, t, failedAttempts + 1)
      default:
        return { videos: null }
    }
  }
}

async function getChannelVideosInvidiousRSS(channel, t, failedAttempts = 0) {
  const playlistId = getChannelPlaylistId(channel.id, 'videos', 'newest')
  const feedUrl = `${store.getters.getCurrentInvidiousInstanceUrl}/feed/playlist/${playlistId}`

  try {
    const response = await invidiousFetch(feedUrl, activeRefresh?.controller.signal)

    if (response.status === 404) {
      const response2 = await invidiousFetch(`${store.getters.getCurrentInvidiousInstanceUrl}/feed/channel/${channel.id}`, activeRefresh?.controller.signal)

      if (response2.status === 404) {
        handleSubscriptionFetchError(channel, Object.assign(new Error('Subscription feed returned HTTP 404'), { status: 404 }), t('Invidious API Error (Click to copy)'), {
          category: 'subscription videos',
          backend: 'Invidious RSS'
        }, true)
        return { videos: null }
      }

      checkSubscriptionFeedResponse(response2)
      // Only a channel feed shows that the tab is empty, not a page that a redirect ended on
      parseSubscriptionRss(await response2.text(), channel.id)
      return { videos: [] }
    }

    checkSubscriptionFeedResponse(response)
    return await parseYouTubeRSSFeed(await response.text(), channel.id)
  } catch (error) {
    handleSubscriptionFetchError(channel, error, t('Invidious API Error (Click to copy)'), {
      category: 'subscription videos',
      backend: 'Invidious RSS'
    })

    switch (failedAttempts) {
      case 0:
        return await getChannelVideosInvidiousScraper(channel, t, failedAttempts + 1)
      case 1:
        if (process.env.SUPPORTS_LOCAL_API && store.getters.getBackendFallback) {
          showInvidiousFallbackToast('invidious')
          return await getChannelVideosLocalRSS(channel, t, failedAttempts + 1)
        }
        return { videos: null }
      case 2:
        return await getChannelVideosInvidiousScraper(channel, t, failedAttempts + 1)
      default:
        return { videos: null }
    }
  }
}

async function getChannelShortsLocal(channel, t, failedAttempts = 0) {
  const playlistId = getChannelPlaylistId(channel.id, 'shorts', 'newest')
  let backend = 'YouTube RSS'

  try {
    // The feed is missing for channels without Shorts, and also unavailable
    // during YouTube outages and rate limits, so its 404 alone can't clear the
    // cache. The channel page tells them apart. Channels known to have no
    // Shorts are looked up there first.
    const knownWithoutShorts = store.getters.getShortsCache[channel.id]?.videos?.length === 0
    let response = knownWithoutShorts ? null : await fetchYouTubeFeed(`playlist_id=${playlistId}`)

    if (!response?.ok) {
      backend = 'local API'
      try {
        const channelPage = await getLocalChannel(channel.id, activeRefresh?.controller.signal)
        if (channelPage.alert) {
          handleSubscriptionFetchError(channel, new Error(String(channelPage.alert)), t('Local API Error (Click to copy)'), {
            category: 'subscription Shorts',
            backend: 'local API'
          }, 'removed')
          return { videos: null }
        }
        if (!channelPage.has_shorts) return { videos: [] }
        try {
          const videos = await getLocalSubscriptionPlaylistVideos(playlistId, channel.id, activeRefresh?.controller.signal)
          videos.forEach(video => {
            video.isShort = true
            // Shorts playlist entries can omit the channel byline.
            video.author ??= channel.name
          })
          // A playlist lists up to 100 Shorts, so only date those that can be new.
          return { videos: await fillLocalShortDates(videos, channel.id, true) }
        } catch (error) {
          if (!isLocalPlaylistAlertError(error)) throw error
          // Some channels have Shorts even though their automatic playlist is missing.
          const shortsTab = await channelPage.getShorts()
          const videos = parseInRequestLanguage(shortsTab, () => parseLocalChannelShorts(shortsTab.videos, channel.id, channel.name))
          return { videos: await fillLocalShortDates(videos, channel.id) }
        }
      } catch (error) {
        // A channel without Shorts may have just posted its first one, which
        // its feed can still load when the channel page fails.
        if (!knownWithoutShorts) throw error
        response = await fetchYouTubeFeed(`playlist_id=${playlistId}`)
        if (!response?.ok) throw error
        backend = 'YouTube RSS'
      }
    }

    const [result, thumbnailEntries] = await Promise.all([
      parseYouTubeRSSFeed(await response.text(), channel.id),
      getLocalShortThumbnailEntries(playlistId)
    ])
    result.videos = mergeSubscriptionShortThumbnails(result.videos, thumbnailEntries)
    result.videos.forEach(video => { video.isShort = true })
    return result
  } catch (error) {
    handleSubscriptionFetchError(channel, error, t('Local API Error (Click to copy)'), {
      category: 'subscription Shorts',
      backend
    })

    if (failedAttempts === 0 && store.getters.getBackendFallback) {
      showSubscriptionFallbackToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      return await getChannelShortsInvidious(channel, t, failedAttempts + 1)
    }

    return { videos: null }
  }
}

/**
 * Dates Shorts from playlists and tabs, which omit them, like
 * enrichShortPublicationDates describes.
 * @param {any[]} videos
 * @param {string} channelId
 * @param {boolean} [newOnly]
 * @param {AbortSignal} [refreshSignal]
 * @returns {Promise<any[]>} The dated entries
 */
function fillLocalShortDates(videos, channelId, newOnly = false, refreshSignal = activeRefresh?.controller.signal) {
  return enrichShortPublicationDates(videos, async (videoId, signal) => {
    const response = await localApiFetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
      signal: AbortSignal.any([refreshSignal, signal, AbortSignal.timeout(RSS_ENRICHMENT_TIMEOUT_MS)].filter(Boolean)),
      nativeTimeoutMs: RSS_ENRICHMENT_TIMEOUT_MS
    })
    checkSubscriptionFeedResponse(response, 'Watch page')
    return response.text()
  }, store.getters.getShortsCache[channelId]?.videos ?? [], { newOnly })
}

async function getLocalShortThumbnailEntries(playlistId) {
  try {
    return await getLocalSubscriptionPlaylistVideos(playlistId, undefined, activeRefresh?.controller.signal)
  } catch (error) {
    console.warn(`Failed to load selected Shorts thumbnails for ${playlistId}`, error)
    return []
  }
}

/** Yattee servers have no RSS feeds, so their API is used instead. */
function hasInvidiousRssFeeds() {
  return store.getters.getBackendPreference !== 'yattee'
}

async function getChannelShortsYattee(channel, t) {
  try {
    const result = await getInvidiousChannelShorts(channel.id)
    return { videos: await fillYatteeShortDates(result.videos, store.getters.getShortsCache[channel.id]?.videos, invidiousGetVideoInformation) }
  } catch (err) {
    handleSubscriptionFetchError(channel, err, getInvidiousApiErrorMessage('yattee'), {
      category: 'subscription Shorts',
      backend: 'Yattee API'
    })

    if (process.env.SUPPORTS_LOCAL_API && store.getters.getBackendFallback) {
      showInvidiousFallbackToast('yattee')
      // Skips the local API's own fallback to Invidious
      return await getChannelShortsLocal(channel, t, 1)
    }

    return { videos: null }
  }
}

async function getChannelShortsInvidious(channel, t, failedAttempts = 0) {
  const playlistId = getChannelPlaylistId(channel.id, 'shorts', 'newest')
  const feedUrl = `${store.getters.getCurrentInvidiousInstanceUrl}/feed/playlist/${playlistId}`

  try {
    const response = await invidiousFetch(feedUrl, activeRefresh?.controller.signal)

    if (response.status === 404) {
      // As the local API's fallback, a missing playlist means the fallback
      // failed too, not that the channel has no Shorts. Keep the cached ones.
      if (failedAttempts > 0) return { videos: null }
      const response2 = await invidiousFetch(`${store.getters.getCurrentInvidiousInstanceUrl}/feed/channel/${channel.id}`, activeRefresh?.controller.signal)

      if (response2.status === 404) {
        handleSubscriptionFetchError(channel, Object.assign(new Error('Subscription feed returned HTTP 404'), { status: 404 }), t('Invidious API Error (Click to copy)'), {
          category: 'subscription Shorts',
          backend: 'Invidious RSS'
        }, true)
        return { videos: null }
      }

      checkSubscriptionFeedResponse(response2)
      // Only a channel feed shows that the tab is empty, not a page that a redirect ended on
      parseSubscriptionRss(await response2.text(), channel.id)
      return { videos: [] }
    }

    checkSubscriptionFeedResponse(response)
    const result = await parseYouTubeRSSFeed(await response.text(), channel.id)
    result.videos.forEach(video => { video.isShort = true })
    return result
  } catch (error) {
    handleSubscriptionFetchError(channel, error, t('Invidious API Error (Click to copy)'), {
      category: 'subscription Shorts',
      backend: 'Invidious RSS'
    })

    if (failedAttempts === 0 && process.env.SUPPORTS_LOCAL_API && store.getters.getBackendFallback) {
      showInvidiousFallbackToast('invidious')
      return await getChannelShortsLocal(channel, t, failedAttempts + 1)
    }

    return { videos: null }
  }
}

async function getChannelLiveLocal(channel, t, failedAttempts = 0) {
  try {
    const result = await requestChannelPage(channel, failedAttempts, () => getLocalChannelLiveStreams(channel.id, activeRefresh?.controller.signal))

    return {
      ...result,
      videos: await enrichScrapedPublicationDates('live', channel.id, result.videos, false)
    }
  } catch (err) {
    // Other backends can't load a removed channel either
    const removed = isLocalChannelRemovedError(err)
    handleSubscriptionFetchError(channel, err, t('Local API Error (Click to copy)'), {
      category: 'subscription live streams',
      backend: 'local API'
    }, removed ? 'removed' : undefined)
    if (removed) return { videos: null }

    switch (failedAttempts) {
      case 0:
        return await getChannelLiveLocalRSS(channel, t, failedAttempts + 1)
      case 1:
        if (store.getters.getBackendFallback) {
          showSubscriptionFallbackToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
          return await getChannelLiveInvidious(channel, t, failedAttempts + 1)
        }
        return { videos: null }
      case 2:
        return await getChannelLiveLocalRSS(channel, t, failedAttempts + 1)
      default:
        return { videos: null }
    }
  }
}

async function getChannelLiveLocalRSS(channel, t, failedAttempts = 0) {
  const playlistId = getChannelPlaylistId(channel.id, 'live', 'newest')

  try {
    const response = await fetchYouTubeFeed(`playlist_id=${playlistId}`)
    if (response === null) throw youTubeFeedsPausedError

    if (response.status === 404) {
      return await getChannelLiveLocal(channel, t, 3)
    }

    checkSubscriptionFeedResponse(response)
    return await parseYouTubeRSSFeed(await response.text(), channel.id)
  } catch (error) {
    if (error !== youTubeFeedsPausedError) {
      handleSubscriptionFetchError(channel, error, t('Local API Error (Click to copy)'), {
        category: 'subscription live streams',
        backend: 'YouTube RSS'
      })
    }

    switch (failedAttempts) {
      case 0:
        return await getChannelLiveLocal(channel, t, failedAttempts + 1)
      case 1:
        if (store.getters.getBackendFallback) {
          showSubscriptionFallbackToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
          return await getChannelLiveInvidiousRSS(channel, t, failedAttempts + 1)
        }
        return { videos: null }
      case 2:
        return await getChannelLiveLocal(channel, t, failedAttempts + 1)
      default:
        return { videos: null }
    }
  }
}

async function getChannelLiveInvidious(channel, t, failedAttempts = 0) {
  try {
    const result = await getInvidiousChannelLive(channel.id, undefined, undefined, activeRefresh?.controller.signal)
    let name

    if (result.videos.length > 0) {
      name = result.videos.find(video => video.type === 'video' && video.author)?.author
    }

    return {
      name,
      videos: await enrichScrapedPublicationDates('live', channel.id, result.videos, true)
    }
  } catch (err) {
    handleSubscriptionFetchError(channel, err, getInvidiousApiErrorMessage(store.getters.getBackendPreference), {
      category: 'subscription live streams',
      backend: 'Invidious API'
    })

    if (!hasInvidiousRssFeeds()) {
      if (process.env.SUPPORTS_LOCAL_API && store.getters.getBackendFallback) {
        showInvidiousFallbackToast('yattee')
        // Skips the local API's own fallback to Invidious
        return await getChannelLiveLocal(channel, t, 2)
      }
      return { videos: null }
    }

    switch (failedAttempts) {
      case 0:
        return await getChannelLiveInvidiousRSS(channel, t, failedAttempts + 1)
      case 1:
        if (process.env.SUPPORTS_LOCAL_API && store.getters.getBackendFallback) {
          showInvidiousFallbackToast('invidious')
          return await getChannelLiveLocal(channel, t, failedAttempts + 1)
        }
        return { videos: null }
      case 2:
        return await getChannelLiveInvidiousRSS(channel, t, failedAttempts + 1)
      default:
        return { videos: null }
    }
  }
}

async function getChannelLiveInvidiousRSS(channel, t, failedAttempts = 0) {
  const playlistId = getChannelPlaylistId(channel.id, 'live', 'newest')
  const feedUrl = `${store.getters.getCurrentInvidiousInstanceUrl}/feed/playlist/${playlistId}`

  try {
    const response = await invidiousFetch(feedUrl, activeRefresh?.controller.signal)

    if (response.status === 404) {
      const response2 = await invidiousFetch(`${store.getters.getCurrentInvidiousInstanceUrl}/feed/channel/${channel.id}`, activeRefresh?.controller.signal)

      if (response2.status === 404) {
        handleSubscriptionFetchError(channel, Object.assign(new Error('Subscription feed returned HTTP 404'), { status: 404 }), t('Invidious API Error (Click to copy)'), {
          category: 'subscription live streams',
          backend: 'Invidious RSS'
        }, true)
        return { videos: null }
      }

      checkSubscriptionFeedResponse(response2)
      // Only a channel feed shows that the tab is empty, not a page that a redirect ended on
      parseSubscriptionRss(await response2.text(), channel.id)
      return { videos: [] }
    }

    checkSubscriptionFeedResponse(response)
    return await parseYouTubeRSSFeed(await response.text(), channel.id)
  } catch (error) {
    handleSubscriptionFetchError(channel, error, t('Invidious API Error (Click to copy)'), {
      category: 'subscription live streams',
      backend: 'Invidious RSS'
    })

    switch (failedAttempts) {
      case 0:
        return await getChannelLiveInvidious(channel, t, failedAttempts + 1)
      case 1:
        if (process.env.SUPPORTS_LOCAL_API && store.getters.getBackendFallback) {
          showInvidiousFallbackToast('invidious')
          return await getChannelLiveLocalRSS(channel, t, failedAttempts + 1)
        }
        return { videos: null }
      case 2:
        return await getChannelLiveInvidious(channel, t, failedAttempts + 1)
      default:
        return { videos: null }
    }
  }
}
