<template>
  <SubscriptionsTabUi
    ref="tabUi"
    :is-loading="isLoading"
    :video-list="videoList"
    :attempted-fetch="attemptedFetch"
    refresh-tab="videos"
    @refresh="exposed.refresh"
  />
</template>

<script setup>
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import SubscriptionsTabUi from './SubscriptionsTabUi/SubscriptionsTabUi.vue'

import store from '../store/index'

import { useScheduledStartTimer } from '../composables/useScheduledStartTimer'
import { useSubscriptionFeedTab } from '../composables/useSubscriptionFeedTab'
import { MAX_INCREMENTAL_SUBSCRIPTION_FEED_ENTRIES } from '../helpers/subscription-channels'

const { t } = useI18n()

const { isLoading, items: videoList, attemptedFetch, loadFromCache, subscriptionCacheReady, exposed } = useSubscriptionFeedTab({
  feed: 'videos',
  refreshTitle: computed(() => t('Global.Videos')),
  buildList() {
    const cachedFeed = store.getters.getSubscriptionVideosFeed
    const now = Date.now()
    const nextPremiere = cachedFeed.nextPremiereTimestamp
    if (cachedFeed.processedAt > now || (nextPremiere !== null && nextPremiere <= now)) {
      store.commit('invalidateSubscriptionVideosFeed')
    }
    const feed = store.getters.getSubscriptionVideosFeed
    setNextScheduledStart(feed.nextPremiereTimestamp)
    return feed.videos
  },
  // Large cached feeds publish refreshed channels in batches because each
  // update rebuilds and sorts every cached entry.
  isLargeFeed(cacheEntries) {
    let count = 0
    for (const entry of cacheEntries) {
      count += entry.videos?.length ?? 0
      if (count > MAX_INCREMENTAL_SUBSCRIPTION_FEED_ENTRIES) return true
    }
    return false
  }
})
const setNextScheduledStart = useScheduledStartTimer(loadFromCache)

watch(() => [
  store.getters.getShowScheduledLiveStreamsFirst,
  store.getters.getHideLiveStreams,
  store.getters.getHideUpcomingPremieres,
  store.getters.getIncludeSubscriptionCollaborations
], () => {
  if (subscriptionCacheReady.value) loadFromCache()
})

defineExpose(exposed)
</script>
