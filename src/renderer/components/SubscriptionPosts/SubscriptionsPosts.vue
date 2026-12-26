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
      @refresh="exposed.refresh"
    />
  </div>
</template>

<script setup>
import { computed, toRaw } from 'vue'
import { useI18n } from 'vue-i18n'

import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'
import SubscriptionsTabUi from '../SubscriptionsTabUi/SubscriptionsTabUi.vue'

import store from '../../store/index'

import { useSubscriptionFeedTab } from '../../composables/useSubscriptionFeedTab'

const { t } = useI18n()

/** @type {import('vue').ComputedRef<boolean>} */
const useRssFeeds = computed(() => store.getters.getUseRssFeeds)

// Yattee servers have no posts, only the local API fallback can load them
const postsUnavailable = computed(() => store.getters.getBackendPreference === 'yattee' &&
  !(process.env.SUPPORTS_LOCAL_API && store.getters.getBackendFallback))

const { isLoading, items: allPosts, attemptedFetch, exposed } = useSubscriptionFeedTab({
  feed: 'posts',
  refreshTitle: computed(() => t('Global.Posts')),
  buildList: cacheEntries => cacheEntries
    .flatMap(entry => toRaw(entry.posts ?? []))
    .sort((a, b) => b.publishedTime - a.publishedTime),
  loadsWhenMounted: !useRssFeeds.value
})

const postList = computed(() => {
  const forbiddenTitles = store.getters.getForbiddenTitlesToRemove
  return allPosts.value.filter(post => !forbiddenTitles.some(text => post.author.toLowerCase().includes(text)))
})

defineExpose(exposed)
</script>
