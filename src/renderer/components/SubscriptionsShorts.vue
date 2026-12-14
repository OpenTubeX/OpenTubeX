<template>
  <SubscriptionsTabUi
    ref="tabUi"
    :is-loading="isLoading"
    :video-list="videoList"
    :data-overrides="shortsDataOverrides"
    :attempted-fetch="attemptedFetch"
    :youtube-style-shorts="useCustomShortsPlayer"
    refresh-tab="shorts"
    @refresh="loadVideosForSubscriptionsFromRemote"
  />
</template>

<script setup>
import { computed, shallowRef, ref, toRaw, watch, onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import SubscriptionsTabUi from './SubscriptionsTabUi/SubscriptionsTabUi.vue'

import store from '../store/index'

import { useKeepAliveEffectScope } from '../composables/useKeepAliveEffectScope'
import { useSubscriptionChannelUpdates } from '../composables/useSubscriptionChannelUpdates'
import { useSubscriptionFeedStatus } from '../composables/useSubscriptionFeedStatus'
import { afterPageGestures } from '../helpers/pageGestures'
import { updateVideoListAfterProcessing } from '../helpers/subscriptionFilters'
import { getSubscriptionsForFeed } from '../helpers/subscription-channels'

const { t } = useI18n()
const tabUi = useTemplateRef('tabUi')
useKeepAliveEffectScope()

const isLoading = ref(true)
const videoList = shallowRef([])
const shortsDataOverrides = { isShort: true }
const attemptedFetch = ref(false)
const useCustomShortsPlayer = computed(() => store.getters.getUseCustomShortsPlayer)
/** @type {import('vue').Ref<number | null>} */
const lastRemoteRefreshSuccessTimestamp = ref(null)

let alreadyLoadedRemotely = false
let remoteRefreshRunning = false

/** @type {import('vue').ComputedRef<boolean>} */
const subscriptionCacheReady = computed(() => store.getters.getSubscriptionCacheReady)

/** @type {import('vue').ComputedRef<boolean>} */
const fetchSubscriptionsAutomatically = computed(() => store.getters.getFetchSubscriptionsAutomatically)

const activeSubscriptionList = computed(() => (
  getSubscriptionsForFeed(store.getters.getActiveFeedSubscriptions, 'shorts')
))

const cacheEntriesForAllActiveProfileChannels = computed(() => {
  const shortsCache = store.state.subscriptionCache.shortsCache
  const entries = []

  activeSubscriptionList.value.forEach((channel) => {
    const cacheEntry = shortsCache[channel.id]

    if (cacheEntry != null) {
      entries.push(cacheEntry)
    }
  })

  return entries
})

const {
  cacheForAllActiveProfileChannelsPresent: videoCacheForAllActiveProfileChannelsPresent,
  lastRefreshTimestamp,
  nextAutoRefreshTimestamp,
  nextAutoRefreshTooltip
} = useSubscriptionFeedStatus({
  feed: 'shorts',
  activeSubscriptionList,
  cacheEntries: cacheEntriesForAllActiveProfileChannels,
  lastRemoteRefreshSuccessTimestamp
})

const refreshTitle = computed(() => {
  return t('Global.Shorts')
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
  () => store.getters.getSubscriptionShortsLastRefreshTimestamp,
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
    store.getters.getSubscriptionForShortsFirstAutoFetchRun
  ) {
    loadVideosFromCacheSometimes()
    return
  }

  alreadyLoadedRemotely = true
  loadVideosForSubscriptionsFromRemote(true)
  store.commit('setSubscriptionForShortsFirstAutoFetchRun')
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

  videoList.value = updateVideoListAfterProcessing(videoList_)
  isLoading.value = false
}

// Show the channels that have been fetched so far, instead of waiting for the
// whole refresh to finish
useSubscriptionChannelUpdates('shorts', () => {
  if (subscriptionCacheReady.value) {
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
    refreshedVideos = await refreshSubscriptionFeedTogether('shorts', {
      t,
      automatic
    })
    if (refreshedVideos !== null) {
      afterPageGestures(loadVideosFromCacheForAllActiveProfileChannels)
      lastRemoteRefreshSuccessTimestamp.value = store.getters.getSubscriptionShortsLastRefreshTimestamp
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
