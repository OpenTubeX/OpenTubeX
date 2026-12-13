<template>
  <!-- One root takes the panel attributes that the page passes -->
  <div>
    <FtStatusMessage
      v-if="useRssFeeds"
      tone="neutral"
      :icon="['fas', 'rss']"
      :message="t('Subscriptions.Posts.RSS Message', {
        rssSetting: t('Settings.Subscription Settings.Fetch Feeds from RSS'),
        hideSetting: t('Settings.Distraction Free Settings.Hide Subscriptions Posts')
      })"
    />
    <FtStatusMessage
      v-if="postsUnavailable"
      tone="neutral"
      :icon="['fas', 'server']"
      :message="t('Yattee Server.Posts unavailable', { fallbackSetting: t('Settings.General Settings.Fallback to Non-Preferred Backend on Failure') })"
    />
    <SubscriptionsTabUi
      ref="tabUi"
      :is-loading="isLoading"
      :video-list="postList"
      :attempted-fetch="attemptedFetch"
      refresh-tab="posts"
      :is-community="true"
      :initial-data-limit="20"
      @refresh="loadPostsForSubscriptionsFromRemote"
    />
  </div>
</template>

<script setup>
import { computed, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'
import SubscriptionsTabUi from '../SubscriptionsTabUi/SubscriptionsTabUi.vue'

import store from '../../store/index'

import { useKeepAliveEffectScope } from '../../composables/useKeepAliveEffectScope'
import { useRelativeTimeClock } from '../../composables/useRelativeTimeClock'
import { useSubscriptionChannelUpdates } from '../../composables/useSubscriptionChannelUpdates'
import { afterPageGestures } from '../../helpers/pageGestures'
import { getCachedRelativeTimeFormat, getRelativeTimeFromDate } from '../../helpers/utils'
import { formatShortDateTime } from '../../helpers/dateFormat'
import { refreshSubscriptionFeed } from '../../helpers/subscriptionFeedRefresh'
import { getSubscriptionsForFeed } from '../../helpers/subscription-channels'

const { locale, t } = useI18n()
const tabUi = useTemplateRef('tabUi')
useKeepAliveEffectScope()

const isLoading = ref(true)
const allPosts = shallowRef([])
const postList = computed(() => {
  const forbiddenTitles = store.getters.getForbiddenTitlesToRemove
  return allPosts.value.filter(post => !forbiddenTitles.some(text => post.author.toLowerCase().includes(text)))
})
const attemptedFetch = ref(false)
/** @type {import('vue').Ref<number | null>} */
const lastRemoteRefreshSuccessTimestamp = ref(null)
const dateFormat = computed(() => store.getters.getDateFormat)
const timeFormat = computed(() => store.getters.getTimeFormat)

const now = useRelativeTimeClock()

let alreadyLoadedRemotely = false
let remoteRefreshRunning = false

/** @type {import('vue').ComputedRef<boolean>} */
const subscriptionCacheReady = computed(() => store.getters.getSubscriptionCacheReady)

/** @type {import('vue').ComputedRef<boolean>} */
const fetchSubscriptionsAutomatically = computed(() => store.getters.getFetchSubscriptionsAutomatically)

/** @type {import('vue').ComputedRef<boolean>} */
const useRssFeeds = computed(() => store.getters.getUseRssFeeds)

// Yattee servers have no posts, only the local API fallback can load them
const postsUnavailable = computed(() => store.getters.getBackendPreference === 'yattee' &&
  !(process.env.SUPPORTS_LOCAL_API && store.getters.getBackendFallback))

const activeSubscriptionList = computed(() => (
  getSubscriptionsForFeed(store.getters.getActiveFeedSubscriptions, 'posts')
))

const cacheEntriesForAllActiveProfileChannels = computed(() => {
  const postsCache = store.getters.getPostsCache
  const entries = []

  activeSubscriptionList.value.forEach((channel) => {
    const cacheEntry = postsCache[channel.id]

    if (cacheEntry != null) {
      entries.push(cacheEntry)
    }
  })

  return entries
})

const postCacheForAllActiveProfileChannelsPresent = computed(() => {
  // A group can leave no channels for this feed, which has nothing to fetch
  if (activeSubscriptionList.value.length === 0) {
    return true
  }

  if (cacheEntriesForAllActiveProfileChannels.value.length < activeSubscriptionList.value.length) {
    return false
  }

  return cacheEntriesForAllActiveProfileChannels.value.every((cacheEntry) => {
    return cacheEntry.posts != null
  })
})

const isPostsRefreshOrImportActive = computed(() => (
  (store.getters.getSubscriptionFeedRefreshInProgress && store.getters.getSubscriptionFeedRefreshTab === 'posts') ||
  store.getters.getSubscriptionFeedImportTab === 'posts'
))

// The channels the last update label was computed for
let lastPostsRefreshTimestampList = null
const lastPostsRefreshTimestamp = computed((previous) => {
  const channels = activeSubscriptionList.value
  const sameChannels = channels === lastPostsRefreshTimestampList
  lastPostsRefreshTimestampList = channels
  // A feed without channels has nothing that could be updated, even though
  // refreshing it completes
  if (channels.length === 0) {
    return ''
  }

  // Cache is not ready when data is just loaded from remote
  if (lastRemoteRefreshSuccessTimestamp.value) {
    // A later refresh elsewhere, such as an imported closed-app one, completes the feed too
    const timestamp = Math.max(lastRemoteRefreshSuccessTimestamp.value, store.getters.getSubscriptionPostsLastRefreshTimestamp ?? 0)
    return getRelativeTimeFromDate(timestamp, true, true, now.value)
  }

  // Avoid scanning every channel's cache entry on every channel update during
  // a refresh, unless another profile or group shows other channels.
  if (isPostsRefreshOrImportActive.value && previous !== undefined && sameChannels) {
    return previous
  }

  if (
    !postCacheForAllActiveProfileChannelsPresent.value ||
    cacheEntriesForAllActiveProfileChannels.value.length === 0
  ) {
    return ''
  }

  // Closed-app refreshes skip unchanged channels, so their cache entries keep
  // the previous fetch time while the completed refresh is newer.
  let latestTimestamp = store.getters.getSubscriptionPostsLastRefreshTimestamp ?? 0
  cacheEntriesForAllActiveProfileChannels.value.forEach((cacheEntry) => {
    const timestamp = cacheEntry.timestamp.getTime()
    // An invalid persisted date compares false instead of hiding valid ones.
    if (timestamp > latestTimestamp) latestTimestamp = timestamp
  })
  if (latestTimestamp === 0) return ''

  return getRelativeTimeFromDate(latestTimestamp, true, true, now.value)
})

const refreshTitle = computed(() => {
  return t('Global.Posts')
})

const hasNewContent = computed(() => tabUi.value?.hasNewContent === true)

const nextAutoRefreshTimestamp = computed(() => {
  const timestamp = store.getters.getSubscriptionPostsNextAutoRefreshTimestamp
  const interval = parseInt(store.getters.getSubscriptionPostsAutoRefreshInterval, 10)

  if (!timestamp || Number.isNaN(interval) || interval <= 0) {
    return ''
  }

  return formatShortDateTime(timestamp, locale.value, dateFormat.value, timeFormat.value)
})

const nextAutoRefreshTooltip = computed(() => {
  const timestamp = store.getters.getSubscriptionPostsNextAutoRefreshTimestamp
  const interval = parseInt(store.getters.getSubscriptionPostsAutoRefreshInterval, 10)

  if (!timestamp || Number.isNaN(interval) || interval <= 0) {
    return ''
  }

  const relativeTime = getRelativeTimeValue(timestamp - now.value)

  return getCachedRelativeTimeFormat(locale.value, 'auto').format(relativeTime.value, relativeTime.unit)
})

/**
 * @param {number} remainingMs
 */
function getRelativeTimeValue(remainingMs) {
  const direction = remainingMs < 0 ? -1 : 1
  const absRemainingSeconds = Math.max(Math.round(Math.abs(remainingMs) / 1000), 0)

  if (absRemainingSeconds < 60) {
    return { value: direction * absRemainingSeconds, unit: 'second' }
  }

  const absRemainingMinutes = Math.round(absRemainingSeconds / 60)
  if (absRemainingMinutes < 60) {
    return { value: direction * absRemainingMinutes, unit: 'minute' }
  }

  return { value: direction * Math.round(absRemainingMinutes / 60), unit: 'hour' }
}

// Watching the channel ids instead of deep watching the subscription list,
// avoids traversing every channel object on unrelated changes
// and firing on channel name/thumbnail updates
watch(() => activeSubscriptionList.value.map((channel) => channel.id).join(','), () => {
  lastRemoteRefreshSuccessTimestamp.value = null
  isLoading.value = true
  loadPostsFromCacheSometimes()
})

watch(
  [
    () => store.getters.getSubscriptionPostsLastRefreshTimestamp,
    () => store.getters.getSubscriptionSeenPosts
  ],
  () => {
    // A refresh that ends during a tab swipe must not stall it
    afterPageGestures(() => {
      if (subscriptionCacheReady.value) {
        loadPostsFromCacheForAllActiveProfileChannels()
      }
    })
  }
)

if (!subscriptionCacheReady.value) {
  watch(subscriptionCacheReady, () => {
    if (!alreadyLoadedRemotely) {
      loadPostsFromCacheSometimes()
    } else if (!remoteRefreshRunning) {
      // The automatic refresh ended before the cache loaded, for example
      // when the startup load failed and was retried
      loadPostsFromCacheForAllActiveProfileChannels()
    }
  })
}

// Startup shows a trimmed cache first. Show the whole cache once it replaces that.
watch(() => store.getters.getSubscriptionCachePartial, (partial, wasPartial) => {
  if (partial || !wasPartial || remoteRefreshRunning || !subscriptionCacheReady.value) return
  loadPostsFromCacheForAllActiveProfileChannels()
})

if (!useRssFeeds.value) {
  onMounted(() => {
    loadPostsFromRemoteFirstPerWindowSometimes()
  })
}

function loadPostsFromRemoteFirstPerWindowSometimes() {
  if (
    !fetchSubscriptionsAutomatically.value ||
    // Only auto fetch once per window
    store.getters.getSubscriptionForPostsFirstAutoFetchRun
  ) {
    loadPostsFromCacheSometimes()
    return
  }

  alreadyLoadedRemotely = true
  loadPostsForSubscriptionsFromRemote(true)
  store.commit('setSubscriptionForPostsFirstAutoFetchRun')
}

function loadPostsFromCacheSometimes() {
  // Can only load reliably when cache ready
  if (!subscriptionCacheReady.value) { return }

  // This method is called on view visible
  if (postCacheForAllActiveProfileChannelsPresent.value) {
    attemptedFetch.value = true
    loadPostsFromCacheForAllActiveProfileChannels()
    return
  }

  if (fetchSubscriptionsAutomatically.value) {
    // `isLoading.value = false` is called inside `loadPostsForSubscriptionsFromRemote` when needed
    loadPostsForSubscriptionsFromRemote(true)
    return
  }

  // Auto fetch disabled, show the cache that is available for the profile
  attemptedFetch.value = false
  loadPostsFromCacheForAllActiveProfileChannels()
}

function loadPostsFromCacheForAllActiveProfileChannels() {
  const postList_ = cacheEntriesForAllActiveProfileChannels.value
    .flatMap(cacheEntry => cacheEntry.posts ?? [])

  postList_.sort((a, b) => {
    return b.publishedTime - a.publishedTime
  })

  allPosts.value = postList_
  isLoading.value = false
}

// Show the channels that have been fetched so far, instead of waiting for the
// whole refresh to finish
useSubscriptionChannelUpdates('posts', () => {
  if (subscriptionCacheReady.value) {
    loadPostsFromCacheForAllActiveProfileChannels()
  }
})

/**
 * @param {boolean} [automatic] Leaves out channels fetched moments ago
 */
async function loadPostsForSubscriptionsFromRemote(automatic = false) {
  remoteRefreshRunning = true
  isLoading.value = true
  attemptedFetch.value = true

  // Whatever is cached is shown right away, the refresh then replaces it
  // channel by channel
  if (subscriptionCacheReady.value && cacheEntriesForAllActiveProfileChannels.value.length > 0) {
    loadPostsFromCacheForAllActiveProfileChannels()
  }

  let refreshedPosts = null
  try {
    refreshedPosts = await refreshSubscriptionFeed('posts', {
      t,
      automatic
    })
    if (refreshedPosts !== null) {
      afterPageGestures(loadPostsFromCacheForAllActiveProfileChannels)
      lastRemoteRefreshSuccessTimestamp.value = store.getters.getSubscriptionPostsLastRefreshTimestamp
    }
  } finally {
    // A refresh that was cancelled, never ran, or failed loads nothing, but a
    // retried cache load waited for it
    if (refreshedPosts === null && subscriptionCacheReady.value) {
      loadPostsFromCacheForAllActiveProfileChannels()
    }
    remoteRefreshRunning = false
    isLoading.value = false
  }
}

defineExpose({
  refresh: loadPostsForSubscriptionsFromRemote,
  isLoading,
  lastRefreshTimestamp: lastPostsRefreshTimestamp,
  nextAutoRefreshTimestamp,
  nextAutoRefreshTooltip,
  refreshTitle,
  hasNewContent
})
</script>
