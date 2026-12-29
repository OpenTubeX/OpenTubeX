<template>
  <SubscriptionsTabUi
    ref="tabUi"
    :is-loading="isLoading"
    :video-list="videoList"
    :data-overrides="shortsDataOverrides"
    :attempted-fetch="attemptedFetch"
    :youtube-style-shorts="useCustomShortsPlayer"
    refresh-tab="shorts"
    @refresh="exposed.refresh"
  />
</template>

<script setup>
import { computed, toRaw, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import SubscriptionsTabUi from './SubscriptionsTabUi/SubscriptionsTabUi.vue'

import store from '../store/index'

import { useSubscriptionFeedTab } from '../composables/useSubscriptionFeedTab'
import { updateVideoListAfterProcessing } from '../helpers/subscriptionFilters'

const { t } = useI18n()

const shortsDataOverrides = { isShort: true }
const useCustomShortsPlayer = computed(() => store.getters.getUseCustomShortsPlayer)

const { isLoading, items: videoList, attemptedFetch, loadFromCache, subscriptionCacheReady, exposed } = useSubscriptionFeedTab({
  feed: 'shorts',
  refreshTitle: computed(() => t('Global.Shorts')),
  buildList: cacheEntries => updateVideoListAfterProcessing(cacheEntries.flatMap(entry => toRaw(entry.videos ?? [])))
})

watch(() => [store.getters.getShowScheduledLiveStreamsFirst, store.getters.getHideLiveStreams, store.getters.getHideUpcomingPremieres], () => {
  if (subscriptionCacheReady.value) loadFromCache()
})

defineExpose(exposed)
</script>
