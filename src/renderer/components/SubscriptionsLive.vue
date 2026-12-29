<template>
  <SubscriptionsTabUi
    ref="tabUi"
    :is-loading="isLoading"
    :video-list="videoList"
    :attempted-fetch="attemptedFetch"
    refresh-tab="live"
    @refresh="exposed.refresh"
  />
</template>

<script setup>
import { computed, toRaw, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import SubscriptionsTabUi from './SubscriptionsTabUi/SubscriptionsTabUi.vue'

import store from '../store/index'

import { useScheduledStartTimer } from '../composables/useScheduledStartTimer'
import { useSubscriptionFeedTab } from '../composables/useSubscriptionFeedTab'
import { getUpcomingPremiereTimestamp } from '../helpers/subscription-entries'
import { updateVideoListAfterProcessing } from '../helpers/subscriptionFilters'

const { t } = useI18n()

const { isLoading, items: videoList, attemptedFetch, loadFromCache, subscriptionCacheReady, exposed } = useSubscriptionFeedTab({
  feed: 'live',
  refreshTitle: computed(() => t('Global.Live')),
  buildList(cacheEntries) {
    const videos = cacheEntries.flatMap(entry => toRaw(entry.videos ?? []))
    const currentTime = Date.now()
    let nextStart = null
    for (const video of videos) {
      const timestamp = getUpcomingPremiereTimestamp(video)
      if (timestamp > currentTime && (nextStart === null || timestamp < nextStart)) nextStart = timestamp
    }
    setNextScheduledStart(nextStart)
    return updateVideoListAfterProcessing(videos, currentTime)
  }
})
const setNextScheduledStart = useScheduledStartTimer(loadFromCache)

watch(() => [store.getters.getShowScheduledLiveStreamsFirst, store.getters.getHideLiveStreams, store.getters.getHideUpcomingPremieres], () => {
  if (subscriptionCacheReady.value) loadFromCache()
})

defineExpose(exposed)
</script>
