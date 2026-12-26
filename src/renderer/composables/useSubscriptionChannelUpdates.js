import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, reactive, watch } from 'vue'

import { isPageGestureActive } from '../helpers/pageGestures'
import { SUBSCRIPTION_REFRESH_CHANNEL_EVENT } from '../helpers/subscriptionRefreshEvents'
import { useTabContext } from '../tabs/TabContext'
import store from '../store/index'
import { FEED_STATUS_SOURCES } from './useSubscriptionFeedStatus'
import { getSubscriptionsForFeed } from '../helpers/subscription-channels'

// Rebuilding and sorting the whole feed for every channel would be wasteful
// with hundreds of subscriptions, so updates are coalesced.
const FEED_UPDATE_INTERVAL_MS = 100
// Large refreshes publish in batches. Rebuilding and animating a large list
// after every response can dominate the refresh's CPU cost, so batches wait
// long enough to keep publishing to a small share of the refresh time.
const LARGE_REFRESH_UPDATE_INTERVAL_MS = 2000
const LARGE_REFRESH_IDLE_RATIO = 10
const MAX_INCREMENTAL_CHANNELS = 20
// Publishing blocks the page for a moment, so it waits until tab swipes and
// the tab organizer have settled, also between swipes through several tabs.
const PAGE_GESTURE_GRACE_MS = 500
const updateVersions = reactive({
  videos: 0,
  shorts: 0,
  live: 0,
  posts: 0
})

window.addEventListener(SUBSCRIPTION_REFRESH_CHANNEL_EVENT, (event) => {
  if (event.detail.tab in updateVersions) {
    updateVersions[event.detail.tab]++
  }
})

/**
 * Publishes cached channel updates as they arrive, batched for large refreshes,
 * and refreshes that finished, also in other windows.
 * @param {'videos' | 'shorts' | 'live' | 'posts'} tab
 * @param {(refreshSucceeded: boolean) => void} onChannelsRefreshed
 * @param {() => boolean} [isLargeFeed] whether the cached feed is too large to rebuild often
 * @returns {(refreshSucceeded: boolean) => boolean} publishes a refresh that ended, and returns
 *   false if it waits for the feed to show or for a page gesture to end
 */
export function useSubscriptionChannelUpdates(tab, onChannelsRefreshed, isLargeFeed = () => false) {
  const { isTabPresented } = useTabContext()
  const isRefreshing = computed(() => (
    (store.getters.getSubscriptionFeedRefreshInProgress && store.getters.getSubscriptionFeedRefreshTab === tab) ||
    store.getters.getSubscriptionFeedImportTab === tab
  ))
  let timeout = null
  let lastRun = 0
  let lastPublishDuration = 0
  let publishing = false
  let updatePending = false
  let refreshSucceeded = false
  let isActive = true
  let pageGestureEndedAt = 0

  function isPresented() {
    return isTabPresented?.value !== false
  }

  function updateInterval() {
    if (isRefreshing.value && (isLargeFeed() ||
      getSubscriptionsForFeed(store.getters.getActiveProfile.subscriptions, tab).length > MAX_INCREMENTAL_CHANNELS)) {
      return Math.max(LARGE_REFRESH_UPDATE_INTERVAL_MS, lastPublishDuration * LARGE_REFRESH_IDLE_RATIO)
    }
    return FEED_UPDATE_INTERVAL_MS
  }

  async function run() {
    timeout = null

    if (!isActive || !isPresented() || isPageGestureActive.value) {
      return
    }

    const succeeded = refreshSucceeded
    updatePending = refreshSucceeded = false
    publishing = true
    const startedAt = Date.now()
    try {
      onChannelsRefreshed(succeeded)
      // Include rendering the rebuilt list
      await nextTick()
    } finally {
      publishing = false
      lastRun = Date.now()
      lastPublishDuration = lastRun - startedAt
    }

    if (updatePending) {
      schedule()
    }
  }

  function schedule() {
    if (!isActive || !isPresented() || isPageGestureActive.value || publishing || timeout !== null) {
      return
    }

    const now = Date.now()
    const remaining = Math.max(updateInterval() - (now - lastRun), PAGE_GESTURE_GRACE_MS - (now - pageGestureEndedAt))
    timeout = setTimeout(run, Math.max(remaining, 0))
  }

  watch([() => updateVersions[tab], () => store.getters[FEED_STATUS_SOURCES[tab].lastRefresh]], () => {
    updatePending = true
    schedule()
  })

  watch(isRefreshing, (refreshing) => {
    // Show the first channel of a new refresh without waiting for a batch
    if (refreshing) {
      lastRun = 0
      return
    }
    // Publish a finished or cancelled refresh without waiting for the batch
    if (!updatePending) return
    clearTimeout(timeout)
    timeout = null
    schedule()
  })

  watch(isPageGestureActive, (active) => {
    if (active) {
      clearTimeout(timeout)
      timeout = null
      return
    }
    pageGestureEndedAt = Date.now()
    if (updatePending) schedule()
  })

  if (isTabPresented !== null) {
    watch(isTabPresented, (presented) => {
      if (!presented) {
        if (timeout !== null) {
          clearTimeout(timeout)
          timeout = null
        }
        return
      }

      if (updatePending) {
        schedule()
      }
    })
  }

  onActivated(() => {
    isActive = true

    if (updatePending) {
      schedule()
    }
  })

  onDeactivated(() => {
    isActive = false

    if (timeout !== null) {
      clearTimeout(timeout)
      timeout = null
    }
  })

  onBeforeUnmount(() => {
    clearTimeout(timeout)
  })

  return (succeeded) => {
    updatePending = true
    refreshSucceeded ||= succeeded
    clearTimeout(timeout)
    run()
    return !updatePending
  }
}
