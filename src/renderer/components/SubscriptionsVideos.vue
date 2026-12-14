<template>
  <SubscriptionsTabUi
    ref="tabUi"
    :is-loading="isLoading"
    :video-list="videoList"
    :attempted-fetch="attemptedFetch"
    refresh-tab="videos"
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
import { afterPageGestures } from '../helpers/pageGestures'
import { getUpcomingPremiereTimestamp } from '../helpers/subscription-entries'
import {
  getSubscriptionsForFeed,
  MAX_INCREMENTAL_SUBSCRIPTION_FEED_ENTRIES
} from '../helpers/subscription-channels'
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
const premiereUpdateNow = ref(Date.now())
const MAX_TIMEOUT_MS = 2 ** 31 - 1
/** @type {ReturnType<typeof setTimeout> | null} */
let premiereUpdateTimer = null

let alreadyLoadedRemotely = false
let remoteRefreshRunning = false

/** @type {import('vue').ComputedRef<boolean>} */
const subscriptionCacheReady = computed(() => store.getters.getSubscriptionCacheReady)

/** @type {import('vue').ComputedRef<boolean>} */
const fetchSubscriptionsAutomatically = computed(() => store.getters.getFetchSubscriptionsAutomatically)

const showScheduledLiveStreamsFirst = computed(() => store.getters.getShowScheduledLiveStreamsFirst)

const activeSubscriptionList = computed(() => (
  getSubscriptionsForFeed(store.getters.getActiveFeedSubscriptions, 'videos')
))

const cacheEntriesForAllActiveProfileChannels = computed(() => {
  const videoCache = store.state.subscriptionCache.videoCache
  const entries = []

  activeSubscriptionList.value.forEach((channel) => {
    const cacheEntry = videoCache[channel.id]

    if (cacheEntry != null) {
      entries.push(cacheEntry)
    }
  })

  return entries
})

const {
  isRefreshOrImportActive: isVideosRefreshOrImportActive,
  cacheForAllActiveProfileChannelsPresent: videoCacheForAllActiveProfileChannelsPresent,
  lastRefreshTimestamp,
  nextAutoRefreshTimestamp,
  nextAutoRefreshTooltip
} = useSubscriptionFeedStatus({
  feed: 'videos',
  activeSubscriptionList,
  cacheEntries: cacheEntriesForAllActiveProfileChannels,
  lastRemoteRefreshSuccessTimestamp
})

const isLargeCachedFeed = computed(() => {
  let count = 0
  for (const entry of cacheEntriesForAllActiveProfileChannels.value) {
    count += entry.videos?.length ?? 0
    if (count > MAX_INCREMENTAL_SUBSCRIPTION_FEED_ENTRIES) return true
  }
  return false
})

const nextUpcomingPremiereTimestamp = computed(() => {
  if (isTabPresented?.value === false || isVideosRefreshOrImportActive.value) return null
  // Cache refreshes can introduce a new upcoming premiere while this component
  // remains mounted. Read the timestamp so this scan reruns after each refresh.
  const refreshTimestamp = store.getters.getSubscriptionFeedLastRefreshTimestamp
  const cacheEntries = cacheEntriesForAllActiveProfileChannels.value
  if (!refreshTimestamp && cacheEntries.length === 0) {
    return null
  }

  let nextTimestamp = null

  for (const cacheEntry of cacheEntries) {
    for (const video of toRaw(cacheEntry).videos ?? []) {
      const timestamp = getUpcomingPremiereTimestamp(video)

      if (
        timestamp != null &&
        timestamp > premiereUpdateNow.value &&
        (nextTimestamp == null || timestamp < nextTimestamp)
      ) {
        nextTimestamp = timestamp
      }
    }
  }

  return nextTimestamp
})

watch(nextUpcomingPremiereTimestamp, scheduleNextPremiereUpdate, { immediate: true })

watch(showScheduledLiveStreamsFirst, () => {
  if (subscriptionCacheReady.value) {
    loadVideosFromCacheForAllActiveProfileChannels()
  }
})

function scheduleNextPremiereUpdate(timestamp) {
  if (premiereUpdateTimer !== null) {
    clearTimeout(premiereUpdateTimer)
    premiereUpdateTimer = null
  }

  if (timestamp == null) {
    return
  }

  premiereUpdateTimer = setTimeout(() => {
    premiereUpdateTimer = null
    premiereUpdateNow.value = Date.now()
    loadVideosFromCacheForAllActiveProfileChannels()
    scheduleNextPremiereUpdate(nextUpcomingPremiereTimestamp.value)
  }, Math.min(Math.max(timestamp - Date.now(), 0), MAX_TIMEOUT_MS))
}

function clearPremiereUpdateTimer() {
  if (premiereUpdateTimer !== null) {
    clearTimeout(premiereUpdateTimer)
    premiereUpdateTimer = null
  }
}

onActivated(() => scheduleNextPremiereUpdate(nextUpcomingPremiereTimestamp.value))
onDeactivated(clearPremiereUpdateTimer)
onBeforeUnmount(clearPremiereUpdateTimer)

const refreshTitle = computed(() => {
  return t('Global.Videos')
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

watch(
  () => store.getters.getSubscriptionFeedLastRefreshTimestamp,
  () => {
    // A refresh that ends during a tab swipe must not stall it
    afterPageGestures(() => {
      if (subscriptionCacheReady.value) {
        loadVideosFromCacheForAllActiveProfileChannels()
      }
    })
  }
)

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
    store.getters.getSubscriptionForVideosFirstAutoFetchRun
  ) {
    loadVideosFromCacheSometimes()
    return
  }

  alreadyLoadedRemotely = true
  loadVideosForSubscriptionsFromRemote(true)
  store.commit('setSubscriptionForVideosFirstAutoFetchRun')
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
  const feed = store.getters.getSubscriptionVideosFeed
  const now = Date.now()
  const nextPremiere = feed.nextPremiereTimestamp
  if (feed.processedAt > now || (nextPremiere !== null && nextPremiere <= now)) {
    store.commit('invalidateSubscriptionVideosFeed')
  }
  videoList.value = store.getters.getSubscriptionVideosFeed.videos
  isLoading.value = false
}

// Large cached feeds publish refreshed channels in batches because each
// update rebuilds and sorts every cached entry.
useSubscriptionChannelUpdates('videos', () => {
  if (subscriptionCacheReady.value) {
    loadVideosFromCacheForAllActiveProfileChannels()
  }
}, () => isLargeCachedFeed.value)

/**
 * @param {boolean} [automatic] Leaves out channels fetched moments ago
 */
async function loadVideosForSubscriptionsFromRemote(automatic = false) {
  remoteRefreshRunning = true
  const wasShowingCache = !isLoading.value && videoList.value.length > 0
  isLoading.value = true
  attemptedFetch.value = true

  // Show cached entries before fetching if the list is not already rendered.
  if (!wasShowingCache && subscriptionCacheReady.value && cacheEntriesForAllActiveProfileChannels.value.length > 0) {
    loadVideosFromCacheForAllActiveProfileChannels()
  }

  let refreshedVideos = null
  try {
    const { refreshSubscriptionFeedTogether } = await import('../helpers/feedsRefreshedTogether')
    refreshedVideos = await refreshSubscriptionFeedTogether('videos', {
      t,
      automatic
    })
    if (refreshedVideos !== null) {
      afterPageGestures(() => {
        if (isTabPresented?.value !== false) {
          loadVideosFromCacheForAllActiveProfileChannels()
        }
      })
      lastRemoteRefreshSuccessTimestamp.value = store.getters.getSubscriptionFeedLastRefreshTimestamp
    }
  } finally {
    // A refresh that was cancelled, never ran, or failed loads nothing, but a
    // retried cache load waited for it
    if (refreshedVideos === null && subscriptionCacheReady.value) {
      loadVideosFromCacheForAllActiveProfileChannels()
    }
    remoteRefreshRunning = false
    isLoading.value = false
  }
}

defineExpose({
  refresh: loadVideosForSubscriptionsFromRemote,
  isLoading,
  lastRefreshTimestamp,
  nextAutoRefreshTimestamp,
  nextAutoRefreshTooltip,
  refreshTitle,
  hasNewContent
})
</script>
