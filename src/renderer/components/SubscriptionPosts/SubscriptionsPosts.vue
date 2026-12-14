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
import { computed, onMounted, ref, shallowRef, toRaw, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'
import SubscriptionsTabUi from '../SubscriptionsTabUi/SubscriptionsTabUi.vue'

import store from '../../store/index'

import { useKeepAliveEffectScope } from '../../composables/useKeepAliveEffectScope'
import { useSubscriptionChannelUpdates } from '../../composables/useSubscriptionChannelUpdates'
import { useSubscriptionFeedStatus } from '../../composables/useSubscriptionFeedStatus'
import { afterPageGestures } from '../../helpers/pageGestures'
import { refreshSubscriptionFeedTogether } from '../../helpers/feedsRefreshedTogether'
import { getSubscriptionsForFeed } from '../../helpers/subscription-channels'

const { t } = useI18n()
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
  const postsCache = store.state.subscriptionCache.postsCache
  const entries = []

  activeSubscriptionList.value.forEach((channel) => {
    const cacheEntry = postsCache[channel.id]

    if (cacheEntry != null) {
      entries.push(cacheEntry)
    }
  })

  return entries
})

const {
  cacheForAllActiveProfileChannelsPresent: postCacheForAllActiveProfileChannelsPresent,
  lastRefreshTimestamp,
  nextAutoRefreshTimestamp,
  nextAutoRefreshTooltip
} = useSubscriptionFeedStatus({
  feed: 'posts',
  activeSubscriptionList,
  cacheEntries: cacheEntriesForAllActiveProfileChannels,
  lastRemoteRefreshSuccessTimestamp
})

const refreshTitle = computed(() => {
  return t('Global.Posts')
})

const hasNewContent = computed(() => tabUi.value?.hasNewContent === true)

// Watching the channel ids instead of deep watching the subscription list,
// avoids traversing every channel object on unrelated changes
// and firing on channel name/thumbnail updates
watch(() => activeSubscriptionList.value.map((channel) => channel.id).join(','), () => {
  lastRemoteRefreshSuccessTimestamp.value = null
  isLoading.value = true
  loadPostsFromCacheSometimes()
})

watch(
  () => store.getters.getSubscriptionPostsLastRefreshTimestamp,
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
    .flatMap(cacheEntry => toRaw(cacheEntry.posts ?? []))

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
    refreshedPosts = await refreshSubscriptionFeedTogether('posts', {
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
  lastRefreshTimestamp,
  nextAutoRefreshTimestamp,
  nextAutoRefreshTooltip,
  refreshTitle,
  hasNewContent
})
</script>
