<template>
  <SubscriptionsTabUi
    ref="tabUi"
    :is-loading="isLoading"
    :video-list="videoList"
    :attempted-fetch="attemptedFetch"
    refresh-tab="live"
    @refresh="loadVideosForSubscriptionsFromRemote"
  />
</template>

<script setup>
import {
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  shallowRef,
  toRaw,
  useTemplateRef,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'

import SubscriptionsTabUi from './SubscriptionsTabUi/SubscriptionsTabUi.vue'

import store from '../store/index'

import { useKeepAliveEffectScope } from '../composables/useKeepAliveEffectScope'
import { useSubscriptionChannelUpdates } from '../composables/useSubscriptionChannelUpdates'
import { useSubscriptionFeedStatus } from '../composables/useSubscriptionFeedStatus'
import { getUpcomingPremiereTimestamp } from '../helpers/subscription-entries'
import { updateVideoListAfterProcessing } from '../helpers/subscriptionFilters'
import { getSubscriptionsForFeed } from '../helpers/subscription-channels'
import { afterPageGestures } from '../helpers/pageGestures'
import { useTabContext } from '../tabs/TabContext'

const { t } = useI18n()
const { isTabPresented } = useTabContext()
const tabUi = useTemplateRef('tabUi')
useKeepAliveEffectScope()

const isLoading = ref(true)
const videoList = shallowRef([])
const attemptedFetch = ref(false)
/** @type {import('vue').Ref<number | null>} */
const lastRemoteRefreshSuccessTimestamp = ref(null)

let alreadyLoadedRemotely = false
let remoteRefreshRunning = false

const MAX_TIMEOUT_MS = 2 ** 31 - 1
/** @type {number | null} */
let nextScheduledStartTimestamp = null
/** @type {ReturnType<typeof setTimeout> | null} */
let scheduledStartTimer = null
let isActive = true

/** @type {import('vue').ComputedRef<boolean>} */
const subscriptionCacheReady = computed(() => store.getters.getSubscriptionCacheReady)

/** @type {import('vue').ComputedRef<boolean>} */
const fetchSubscriptionsAutomatically = computed(() => store.getters.getFetchSubscriptionsAutomatically)

const activeSubscriptionList = computed(() => (
  getSubscriptionsForFeed(store.getters.getActiveFeedSubscriptions, 'live')
))

const cacheEntriesForAllActiveProfileChannels = computed(() => {
  const liveCache = store.state.subscriptionCache.liveCache
  const entries = []

  activeSubscriptionList.value.forEach((channel) => {
    const cacheEntry = liveCache[channel.id]

    if (cacheEntry != null) {
      entries.push(cacheEntry)
    }
  })

  return entries
})

const {
  cacheForAllActiveProfileChannelsPresent: videoCacheForAllActiveProfileChannelsPresent,
  lastRefreshTimestamp,
  nextAutoRefreshTimestamp
} = useSubscriptionFeedStatus({
  feed: 'live',
  activeSubscriptionList,
  cacheEntries: cacheEntriesForAllActiveProfileChannels,
  lastRemoteRefreshSuccessTimestamp
})

const refreshTitle = computed(() => {
  return t('Global.Live')
})

const hasNewContent = computed(() => tabUi.value?.hasNewContent === true)

// Watching the channel ids instead of deep watching the subscription list,
// avoids traversing every channel object on unrelated changes
// and firing on channel name/thumbnail updates
watch(() => activeSubscriptionList.value.map((channel) => channel.id).join(','), () => {
  lastRemoteRefreshSuccessTimestamp.value = null
  isLoading.value = true
  loadVideosFromCacheSometimes()
})

watch(() => store.getters.getShowScheduledLiveStreamsFirst, () => {
  if (subscriptionCacheReady.value) {
    loadVideosFromCacheForAllActiveProfileChannels()
  }
})

// Started streams move from their announcement position and show as live.
function scheduleScheduledStartUpdate() {
  clearScheduledStartTimer()
  // A refresh can finish after this tab was hidden or closed.
  if (!isActive || isTabPresented?.value === false || nextScheduledStartTimestamp === null) return

  scheduledStartTimer = setTimeout(() => {
    scheduledStartTimer = null
    afterPageGestures(() => {
      // A gesture that hid this tab leaves the update for when it shows again
      if (isActive && isTabPresented?.value !== false) loadVideosFromCacheForAllActiveProfileChannels()
    })
  }, Math.min(Math.max(nextScheduledStartTimestamp - Date.now(), 0), MAX_TIMEOUT_MS))
}

function clearScheduledStartTimer() {
  if (scheduledStartTimer !== null) {
    clearTimeout(scheduledStartTimer)
    scheduledStartTimer = null
  }
}

function stopScheduledStartUpdates() {
  isActive = false
  clearScheduledStartTimer()
}

// Clears the timer while the tab is hidden, and catches up once it shows
watch(() => isTabPresented?.value, scheduleScheduledStartUpdate)

onActivated(() => {
  isActive = true
  scheduleScheduledStartUpdate()
})
onDeactivated(stopScheduledStartUpdates)
onBeforeUnmount(stopScheduledStartUpdates)

if (!subscriptionCacheReady.value) {
  watch(subscriptionCacheReady, () => {
    if (!alreadyLoadedRemotely) {
      loadVideosFromCacheSometimes()
    } else if (!remoteRefreshRunning) {
      // The automatic refresh ended before the cache loaded, for example
      // when the startup load failed and was retried
      loadVideosFromCacheForAllActiveProfileChannels()
    }
  })
}

// Startup shows a trimmed cache first. Show the whole cache once it replaces that.
watch(() => store.getters.getSubscriptionCachePartial, (partial, wasPartial) => {
  if (partial || !wasPartial || remoteRefreshRunning || !subscriptionCacheReady.value) return
  loadVideosFromCacheForAllActiveProfileChannels()
})

onMounted(() => {
  loadVideosFromRemoteFirstPerWindowSometimes()
})

function loadVideosFromRemoteFirstPerWindowSometimes() {
  if (
    !fetchSubscriptionsAutomatically.value ||
    // Only auto fetch once per window
    store.getters.getSubscriptionForLiveStreamsFirstAutoFetchRun
  ) {
    loadVideosFromCacheSometimes()
    return
  }

  alreadyLoadedRemotely = true
  loadVideosForSubscriptionsFromRemote(true)
  store.commit('setSubscriptionForLiveStreamsFirstAutoFetchRun')
}

function loadVideosFromCacheSometimes() {
  // Can only load reliably when cache ready
  if (!subscriptionCacheReady.value) { return }

  // This method is called on view visible
  if (videoCacheForAllActiveProfileChannelsPresent.value) {
    attemptedFetch.value = true
    loadVideosFromCacheForAllActiveProfileChannels()
    return
  }

  if (fetchSubscriptionsAutomatically.value) {
    // `isLoading.value = false` is called inside `loadVideosForSubscriptionsFromRemote` when needed
    loadVideosForSubscriptionsFromRemote(true)
    return
  }

  // Auto fetch disabled, show the cache that is available for the profile
  attemptedFetch.value = false
  loadVideosFromCacheForAllActiveProfileChannels()
}

function loadVideosFromCacheForAllActiveProfileChannels() {
  const videoList_ = cacheEntriesForAllActiveProfileChannels.value.flatMap((cacheEntry) => {
    return toRaw(cacheEntry.videos ?? [])
  })

  const currentTime = Date.now()
  nextScheduledStartTimestamp = null
  for (const video of videoList_) {
    const timestamp = getUpcomingPremiereTimestamp(video)
    if (timestamp > currentTime && (nextScheduledStartTimestamp === null || timestamp < nextScheduledStartTimestamp)) {
      nextScheduledStartTimestamp = timestamp
    }
  }

  videoList.value = updateVideoListAfterProcessing(videoList_, currentTime)
  isLoading.value = false
  scheduleScheduledStartUpdate()
}

// Show the channels that have been fetched so far, instead of waiting for the
// whole refresh to finish
const publishRefresh = useSubscriptionChannelUpdates('live', (refreshSucceeded) => {
  // A finished refresh fills the feed even when the saved cache failed to load
  if (refreshSucceeded || subscriptionCacheReady.value) {
    loadVideosFromCacheForAllActiveProfileChannels()
  }
})

/**
 * @param {boolean} [automatic] Leaves out channels fetched moments ago
 */
async function loadVideosForSubscriptionsFromRemote(automatic = false) {
  remoteRefreshRunning = true
  isLoading.value = true
  attemptedFetch.value = true

  // Whatever is cached is shown right away, the refresh then replaces it
  // channel by channel
  if (subscriptionCacheReady.value && cacheEntriesForAllActiveProfileChannels.value.length > 0) {
    loadVideosFromCacheForAllActiveProfileChannels()
  }

  let refreshedVideos = null
  try {
    const { refreshSubscriptionFeedTogether } = await import('../helpers/feedsRefreshedTogether')
    refreshedVideos = await refreshSubscriptionFeedTogether('live', {
      t,
      automatic
    })
    if (refreshedVideos !== null) {
      lastRemoteRefreshSuccessTimestamp.value = store.getters.getSubscriptionRefreshTimestamps.live.last
    }
  } finally {
    remoteRefreshRunning = false
    // Publishes canceled and failed refreshes too, as a retried cache load waited
    // for them. A hidden feed keeps loading until it shows the result.
    const succeeded = refreshedVideos !== null
    isLoading.value = (succeeded || subscriptionCacheReady.value) && !publishRefresh(succeeded)
  }
}

defineExpose({
  refresh: loadVideosForSubscriptionsFromRemote,
  isLoading,
  lastRefreshTimestamp,
  nextAutoRefreshTimestamp,
  refreshTitle,
  hasNewContent
})
</script>
